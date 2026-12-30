import type { Client } from "pg"
import { closePgPools, getPgPool, resolvePgConnectionString } from "../pg"

export const WIDGET_DATABASE_TIMEOUT_MS = 10_000
const WIDGET_QUERY_TIMEOUT_MS = 5_000

export function resolveDatabaseUrl(databaseUrl?: string): string {
    return resolvePgConnectionString(databaseUrl)
}

function widgetPool(databaseUrl: string | undefined) {
    return getPgPool({
        connectionString: resolveDatabaseUrl(databaseUrl),
        max: 4,
        connectionTimeoutMillis: WIDGET_DATABASE_TIMEOUT_MS,
        query_timeout: WIDGET_QUERY_TIMEOUT_MS,
        statement_timeout: WIDGET_QUERY_TIMEOUT_MS,
    })
}

export async function withWidgetClient<T>(
    databaseUrl: string | undefined,
    fn: (client: Client) => Promise<T>,
): Promise<T> {
    const client = await widgetPool(databaseUrl).connect()
    try {
        return await fn(client as unknown as Client)
    } finally {
        client.release()
    }
}

export async function closeWidgetPools(): Promise<void> {
    await closePgPools()
}

export function isUndefinedTableError(error: unknown): boolean {
    return (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        (error as { code?: unknown }).code === "42P01"
    )
}
