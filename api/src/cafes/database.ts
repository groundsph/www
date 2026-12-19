import { Pool, type PoolClient, type QueryResultRow } from "pg"

let pool: Pool | null = null

function getPool(): Pool {
    if (pool) return pool
    const connectionString = process.env.DATABASE_URL
    if (!connectionString) {
        throw new Error("DATABASE_URL is required for cafe queries")
    }
    pool = new Pool({
        connectionString,
        allowExitOnIdle: true,
        idleTimeoutMillis: 10_000,
    })
    return pool
}

export async function queryRows<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params: unknown[] = [],
): Promise<T[]> {
    const result = await getPool().query<T>(text, params)
    return result.rows
}

export async function withTransaction<T>(
    run: (client: PoolClient) => Promise<T>,
): Promise<T> {
    const client = await getPool().connect()
    try {
        await client.query("BEGIN")
        const result = await run(client)
        await client.query("COMMIT")
        return result
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {})
        throw error
    } finally {
        client.release()
    }
}
