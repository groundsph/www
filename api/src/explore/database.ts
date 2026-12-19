import { Pool, type QueryResultRow } from "pg"

let pool: Pool | null = null

function getPool(): Pool {
    if (pool) return pool
    const connectionString = process.env.DATABASE_URL
    if (!connectionString) {
        throw new Error("DATABASE_URL is required for explore queries")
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
