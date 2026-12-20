import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres"
import { withPgConnection } from "../pg"

export type PlatformDatabase = NodePgDatabase<Record<string, never>>

export const PLATFORM_DATABASE_TIMEOUT_MS = 2000

export async function withPlatformDatabase<T>(
    databaseUrl: string | undefined,
    fn: (db: PlatformDatabase) => Promise<T>,
): Promise<T> {
    if (!databaseUrl) {
        throw new Error("DATABASE_URL is not configured")
    }
    return await withPgConnection(
        {
            connectionString: databaseUrl,
            connectionTimeoutMillis: PLATFORM_DATABASE_TIMEOUT_MS,
            query_timeout: PLATFORM_DATABASE_TIMEOUT_MS,
        },
        async (client) => {
            const db = drizzle(client)
            return await fn(db)
        },
    )
}
