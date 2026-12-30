import { Pool } from "pg"
import { drizzle, NodePgDatabase } from "drizzle-orm/node-postgres"
import * as schema from "@/db/schema"

const DB_CONNECTION_TIMEOUT_MS = 10_000
const DB_QUERY_TIMEOUT_MS = 5_000

// Lazy initialization to prevent connection at build time
let _db: NodePgDatabase<typeof schema> | null = null
let _pool: Pool | null = null

function getDb(): NodePgDatabase<typeof schema> {
    if (!_db) {
        _pool = new Pool({
            connectionString: process.env.DATABASE_URL!,
            connectionTimeoutMillis: DB_CONNECTION_TIMEOUT_MS,
            query_timeout: DB_QUERY_TIMEOUT_MS,
            statement_timeout: DB_QUERY_TIMEOUT_MS,
        })
        _db = drizzle(_pool, { schema })
    }
    return _db
}

// Proxy to make db access lazy - only connects when first queried at runtime
export const db = new Proxy({} as NodePgDatabase<typeof schema>, {
    get(_, prop) {
        return (getDb() as unknown as Record<string, unknown>)[prop as string]
    }
})

export type Database = typeof db

// Query helpers re-exported for consumers of the shared database instance so
// they share this Drizzle instance rather than a second copy from another
// node_modules tree.
export {
    and,
    asc,
    count,
    desc,
    eq,
    gte,
    ilike,
    inArray,
    isNull,
    lt,
    lte,
    ne,
    or,
    sql,
    type SQL,
    type SQLWrapper,
} from "drizzle-orm"
