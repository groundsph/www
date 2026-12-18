import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres"
import { Client } from "pg"

export type PlatformDatabase = NodePgDatabase<Record<string, never>>

export const PLATFORM_DATABASE_TIMEOUT_MS = 2000

export async function withPlatformDatabase<T>(
    databaseUrl: string | undefined,
    fn: (db: PlatformDatabase) => Promise<T>,
): Promise<T> {
    if (!databaseUrl) {
        throw new Error("DATABASE_URL is not configured")
    }
    const client = new Client({
        connectionString: databaseUrl,
        connectionTimeoutMillis: PLATFORM_DATABASE_TIMEOUT_MS,
        query_timeout: PLATFORM_DATABASE_TIMEOUT_MS,
    })
    await client.connect()
    try {
        const db = drizzle(client)
        return await fn(db)
    } finally {
        await client.end().catch(() => {})
    }
}
