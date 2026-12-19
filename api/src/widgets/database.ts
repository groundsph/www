import { Client, Pool } from "pg"

export const WIDGET_DATABASE_TIMEOUT_MS = 10_000

export function resolveDatabaseUrl(databaseUrl?: string): string {
    const value = databaseUrl ?? process.env.DATABASE_URL
    if (!value) {
        throw new Error("DATABASE_URL is not configured")
    }
    return value
}

const pools = new Map<string, Pool>()

function getPool(connectionString: string): Pool {
    let pool = pools.get(connectionString)
    if (!pool) {
        pool = new Pool({
            connectionString,
            max: 4,
            idleTimeoutMillis: 10_000,
            connectionTimeoutMillis: WIDGET_DATABASE_TIMEOUT_MS,
            allowExitOnIdle: true,
        })
        pools.set(connectionString, pool)
    }
    return pool
}

export async function withWidgetClient<T>(
    databaseUrl: string | undefined,
    fn: (client: Client) => Promise<T>,
): Promise<T> {
    const pool = getPool(resolveDatabaseUrl(databaseUrl))
    const client = await pool.connect()
    try {
        return await fn(client as unknown as Client)
    } finally {
        client.release()
    }
}

export async function closeWidgetPools(): Promise<void> {
    const current = [...pools.values()]
    pools.clear()
    await Promise.all(current.map((pool) => pool.end().catch(() => {})))
}

export function isUndefinedTableError(error: unknown): boolean {
    return (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        (error as { code?: unknown }).code === "42P01"
    )
}
