import type { PoolClient } from "pg"
import { getPgPool } from "../pg"

export function aiConnectionString(databaseUrl?: string): string {
    const value = databaseUrl ?? process.env.DATABASE_URL
    if (!value) {
        throw new Error("DATABASE_URL is not configured")
    }
    return value
}

export function getAiPool(databaseUrl?: string) {
    return getPgPool({ connectionString: aiConnectionString(databaseUrl) })
}

export async function withAiClient<T>(
    databaseUrl: string | undefined,
    fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
    const client = await getAiPool(databaseUrl).connect()
    try {
        return await fn(client)
    } finally {
        client.release()
    }
}
