import { Pool } from "pg"

const pools = new Map<string, Pool>()

export function aiConnectionString(databaseUrl?: string): string {
    const value = databaseUrl ?? process.env.DATABASE_URL
    if (!value) {
        throw new Error("DATABASE_URL is not configured")
    }
    return value
}

export function getAiPool(databaseUrl?: string): Pool {
    const connectionString = aiConnectionString(databaseUrl)
    let pool = pools.get(connectionString)
    if (!pool) {
        pool = new Pool({
            connectionString,
            allowExitOnIdle: true,
            idleTimeoutMillis: 10_000,
            connectionTimeoutMillis: 5_000,
        })
        pools.set(connectionString, pool)
    }
    return pool
}

export async function withAiClient<T>(
    databaseUrl: string | undefined,
    fn: (client: import("pg").PoolClient) => Promise<T>,
): Promise<T> {
    const client = await getAiPool(databaseUrl).connect()
    try {
        return await fn(client)
    } finally {
        client.release()
    }
}
