import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres"
import { Client } from "pg"
import * as schema from "../../../db/schema"

export type EntitlementsDatabase = NodePgDatabase<typeof schema>

/**
 * Run one entitlement operation against the configured database. The API
 * service options pass an explicit URL; local scripts and tests fall back to
 * DATABASE_URL.
 */
export async function withEntitlementsDatabase<T>(
    databaseUrl: string | undefined,
    action: (db: EntitlementsDatabase) => Promise<T>,
): Promise<T> {
    const url = databaseUrl ?? process.env.DATABASE_URL
    if (!url) throw new Error("DATABASE_URL is not configured")
    const client = new Client({ connectionString: url })
    await client.connect()
    try {
        const db = drizzle(client, { schema })
        return await action(db)
    } finally {
        await client.end().catch(() => {})
    }
}
