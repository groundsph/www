import type { PlatformConfig } from "./config"
import { withPgConnection } from "../pg"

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
    try {
        await withPgConnection(
            {
                connectionString: databaseUrl,
                connectionTimeoutMillis: STATUS_DATABASE_TIMEOUT_MS,
                query_timeout: STATUS_DATABASE_TIMEOUT_MS,
            },
            async (client) => {
                await client.query("SELECT 1")
            },
        )
        return {
            status: "ok",
            latency_ms: Math.max(0, Math.round(performance.now() - started)),
        }
    } catch {
        return { status: "unavailable", latency_ms: null }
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
