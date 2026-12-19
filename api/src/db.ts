import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres"
import { closePgPools, getPgPool } from "./pg"
import * as schema from "../../db/schema"

let database: NodePgDatabase<typeof schema> | null = null

export function getDatabase(): NodePgDatabase<typeof schema> {
    if (!database) {
        const connectionString = process.env.DATABASE_URL
        if (!connectionString) {
            throw new Error("DATABASE_URL is not configured")
        }
        database = drizzle(getPgPool({ connectionString }), { schema })
    }
    return database
}

export async function closeDatabase(): Promise<void> {
    const connectionString = process.env.DATABASE_URL
    database = null
    await closePgPools(connectionString)
}
