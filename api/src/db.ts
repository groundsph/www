import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres"
import { Pool } from "pg"
import * as schema from "../../db/schema"

let pool: Pool | null = null
let database: NodePgDatabase<typeof schema> | null = null

export function getDatabase(): NodePgDatabase<typeof schema> {
    if (!database) {
        const connectionString = process.env.DATABASE_URL
        if (!connectionString) {
            throw new Error("DATABASE_URL is not configured")
        }
        pool = new Pool({ connectionString })
        database = drizzle(pool, { schema })
    }
    return database
}

export async function closeDatabase(): Promise<void> {
    const current = pool
    pool = null
    database = null
    if (current) {
        await current.end().catch(() => {})
    }
}
