import { randomUUID } from "node:crypto"
import { sql } from "drizzle-orm"
import type { PlatformConfig } from "./config"
import { withPlatformDatabase } from "./database"

export interface ClientErrorInput {
    kind?: "crash" | "non_fatal"
    message: string
    stack?: string
    platform?: string
    app_version?: string
    os_version?: string
    device_id?: string
    occurred_at?: string
    context?: Record<string, unknown>
}

export interface ClientErrorRate {
    limit: number
    remaining: number
    resetSeconds: number
    exceeded: boolean
}

export interface RecordedClientError {
    reportId: string
    rate: ClientErrorRate
}

interface RateLimitRow {
    used_count: number | string
    window_started_at: string | Date
}

function clientIp(headers: Headers): string {
    return headers.get("cf-connecting-ip")?.trim() || "unknown"
}

export async function recordClientError(
    databaseUrl: string | undefined,
    config: PlatformConfig,
    input: ClientErrorInput,
    request: Request,
): Promise<RecordedClientError> {
    const reportId = randomUUID()
    const bucketKey = `client-errors:${clientIp(request.headers)}`
    const { max: limit, windowSeconds } = config.clientErrorsRateLimit
    let rate: ClientErrorRate = {
        limit,
        remaining: Math.max(0, limit - 1),
        resetSeconds: windowSeconds,
        exceeded: false,
    }

    try {
        await withPlatformDatabase(databaseUrl, async (db) => {
            const result = await db.execute(sql`
                INSERT INTO client_error_rate_limits (bucket_key, window_started_at, used_count)
                VALUES (${bucketKey}, now(), 1)
                ON CONFLICT (bucket_key) DO UPDATE SET
                    used_count = CASE
                        WHEN client_error_rate_limits.window_started_at <= now() - (${windowSeconds}::int * interval '1 second')
                            THEN 1
                        ELSE client_error_rate_limits.used_count + 1
                    END,
                    window_started_at = CASE
                        WHEN client_error_rate_limits.window_started_at <= now() - (${windowSeconds}::int * interval '1 second')
                            THEN now()
                        ELSE client_error_rate_limits.window_started_at
                    END
                RETURNING used_count, window_started_at
            `)
            const rows =
                (result as unknown as { rows?: RateLimitRow[] }).rows ?? []
            const row = rows[0]
            if (!row) throw new Error("rate limit upsert returned no row")

            const used = Number(row.used_count)
            const windowStart = new Date(row.window_started_at)
            const windowEndsAt = windowStart.getTime() + windowSeconds * 1000
            const resetSeconds = Math.max(
                0,
                Math.ceil((windowEndsAt - Date.now()) / 1000),
            )
            rate = {
                limit,
                remaining: Math.max(0, limit - used),
                resetSeconds,
                exceeded: used > limit,
            }

            if (rate.exceeded) return

            const occurredAt = input.occurred_at
                ? new Date(input.occurred_at)
                : new Date()
            await db.execute(sql`
                INSERT INTO client_error_reports (
                    id, kind, message, stack, platform, app_version, os_version,
                    device_id, occurred_at, context, request_id
                ) VALUES (
                    ${reportId}::uuid,
                    ${input.kind ?? "non_fatal"},
                    ${input.message},
                    ${input.stack ?? null},
                    ${input.platform ?? null},
                    ${input.app_version ?? null},
                    ${input.os_version ?? null},
                    ${input.device_id ?? null},
                    ${occurredAt},
                    ${input.context === undefined ? null : JSON.stringify(input.context)}::jsonb,
                    ${request.headers.get("x-request-id") ?? null}
                )
            `)
        })
    } catch (error) {
        console.error("[api] client error report could not be stored", error)
    }

    return { reportId, rate }
}
