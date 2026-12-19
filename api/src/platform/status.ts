import { Client } from "pg"
import type { PlatformConfig } from "./config"

export const STATUS_DATABASE_TIMEOUT_MS = 2000

export type PlatformStatus = "operational" | "degraded" | "maintenance"

export interface DatabaseProbe {
    status: "ok" | "unavailable"
    latency_ms: number | null
}

export async function probeDatabase(
    databaseUrl: string | undefined,
): Promise<DatabaseProbe> {
    if (!databaseUrl) return { status: "unavailable", latency_ms: null }

    const started = performance.now()
    const client = new Client({
        connectionString: databaseUrl,
        connectionTimeoutMillis: STATUS_DATABASE_TIMEOUT_MS,
        query_timeout: STATUS_DATABASE_TIMEOUT_MS,
    })
    try {
        await client.connect()
        await client.query("SELECT 1")
        return {
            status: "ok",
            latency_ms: Math.max(0, Math.round(performance.now() - started)),
        }
    } catch {
        return { status: "unavailable", latency_ms: null }
    } finally {
        await client.end().catch(() => {})
    }
}

export async function buildStatusReport(
    databaseUrl: string | undefined,
    config: PlatformConfig,
) {
    const database = await probeDatabase(databaseUrl)
    const degraded = database.status !== "ok"
    const status: PlatformStatus = config.maintenance.active
        ? "maintenance"
        : degraded
          ? "degraded"
          : "operational"

    return {
        status,
        degraded,
        components: {
            database,
        },
        maintenance: config.maintenance,
        server_time: new Date().toISOString(),
    }
}
