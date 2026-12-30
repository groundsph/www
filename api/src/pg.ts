import { Client, Pool, type PoolClient, type QueryResultRow } from "pg"

/**
 * Shared PostgreSQL pool helpers for the API.
 *
 * Every module that talks to Postgres outside Drizzle uses this one registry
 * rather than constructing its own `Pool`/`Client`. Pools are keyed by the
 * connection string and the small set of connection settings, so callers with
 * the same settings share a pool while tests that point at a different
 * database URL get an isolated one.
 */

export const DEFAULT_PG_CONNECTION_TIMEOUT_MS = 5_000
export const DEFAULT_PG_IDLE_TIMEOUT_MS = 10_000

export interface PgPoolOptions {
    connectionString?: string
    connectionTimeoutMillis?: number
    idleTimeoutMillis?: number
    max?: number
    allowExitOnIdle?: boolean
    query_timeout?: number
    statement_timeout?: number
}

export interface PgClientOptions extends PgPoolOptions {
    connectionTimeoutMillis?: number
    query_timeout?: number
    statement_timeout?: number
}

interface RegisteredPool {
    connectionString: string
    pool: Pool
}

const pools = new Map<string, RegisteredPool>()

export function resolvePgConnectionString(
    explicit?: string,
    errorMessage = "DATABASE_URL is not configured",
): string {
    const value = explicit ?? process.env.DATABASE_URL
    if (!value) throw new Error(errorMessage)
    return value
}

function poolKey(connectionString: string, settings: Omit<PgPoolOptions, "connectionString">): string {
    return JSON.stringify({
        connectionString,
        connectionTimeoutMillis: settings.connectionTimeoutMillis ?? DEFAULT_PG_CONNECTION_TIMEOUT_MS,
        idleTimeoutMillis: settings.idleTimeoutMillis ?? DEFAULT_PG_IDLE_TIMEOUT_MS,
        max: settings.max ?? null,
        allowExitOnIdle: settings.allowExitOnIdle ?? true,
        query_timeout: settings.query_timeout ?? null,
        statement_timeout: settings.statement_timeout ?? null,
    })
}

export function getPgPool(options: PgPoolOptions = {}): Pool {
    const connectionString = resolvePgConnectionString(options.connectionString)
    const settings = {
        connectionTimeoutMillis:
            options.connectionTimeoutMillis ?? DEFAULT_PG_CONNECTION_TIMEOUT_MS,
        idleTimeoutMillis: options.idleTimeoutMillis ?? DEFAULT_PG_IDLE_TIMEOUT_MS,
        max: options.max,
        allowExitOnIdle: options.allowExitOnIdle ?? true,
        query_timeout: options.query_timeout,
        statement_timeout: options.statement_timeout,
    }
    const key = poolKey(connectionString, settings)
    const existing = pools.get(key)
    if (existing) return existing.pool

    const config: ConstructorParameters<typeof Pool>[0] = {
        connectionString,
        allowExitOnIdle: settings.allowExitOnIdle,
        idleTimeoutMillis: settings.idleTimeoutMillis,
        connectionTimeoutMillis: settings.connectionTimeoutMillis,
    }
    if (settings.max !== undefined) config.max = settings.max
    if (settings.query_timeout !== undefined) config.query_timeout = settings.query_timeout
    if (settings.statement_timeout !== undefined) {
        config.statement_timeout = settings.statement_timeout
    }

    const pool = new Pool(config)
    pools.set(key, { connectionString, pool })
    return pool
}

export async function withPgClient<T>(
    options: PgPoolOptions | undefined,
    fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
    const pool = getPgPool(options)
    const client = await pool.connect()
    try {
        return await fn(client)
    } finally {
        client.release()
    }
}

export async function queryRows<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params: unknown[] = [],
    options?: PgPoolOptions,
): Promise<T[]> {
    const result = await getPgPool(options).query<T>(text, params)
    return result.rows
}

export async function withTransaction<T>(
    fn: (client: PoolClient) => Promise<T>,
    options?: PgPoolOptions,
): Promise<T> {
    return withPgClient(options, async (client) => {
        await client.query("BEGIN")
        try {
            const result = await fn(client)
            await client.query("COMMIT")
            return result
        } catch (error) {
            await client.query("ROLLBACK").catch(() => {})
            throw error
        }
    })
}

/** Run one short-lived `Client` query (used for bounded startup and one-shot work). */
export async function withPgConnection<T>(
    options: PgClientOptions,
    fn: (client: Client) => Promise<T>,
): Promise<T> {
    const connectionString = resolvePgConnectionString(options.connectionString)
    const client = new Client({
        connectionString,
        ...(options.connectionTimeoutMillis !== undefined
            ? { connectionTimeoutMillis: options.connectionTimeoutMillis }
            : {}),
        ...(options.query_timeout !== undefined
            ? { query_timeout: options.query_timeout }
            : {}),
        ...(options.statement_timeout !== undefined
            ? { statement_timeout: options.statement_timeout }
            : {}),
    })
    await client.connect()
    try {
        return await fn(client)
    } finally {
        await client.end().catch(() => {})
    }
}

export async function closePgPools(connectionString?: string): Promise<void> {
    const entries = [...pools.entries()]
    const closing: Promise<void>[] = []
    for (const [key, entry] of entries) {
        if (connectionString !== undefined && entry.connectionString !== connectionString) {
            continue
        }
        pools.delete(key)
        closing.push(entry.pool.end().catch(() => {}))
    }
    await Promise.all(closing)
}
