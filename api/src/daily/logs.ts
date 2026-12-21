import { db, eq, lt } from "@/db"
import { siteSettings, systemLogs } from "@/db/schema"
import { subtractManilaDays } from "../manila"
import type { DailyContext, DailyJobResult } from "./types"

const DEFAULT_RETENTION_DAYS = 180
const RETENTION_KEY = "log_retention_days"

export interface CleanupSystemLogsData {
    retentionDays: number
    deletedCount: number
    cutoff: string
}

async function retentionDays(): Promise<number> {
    const rows = await db
        .select({ value: siteSettings.value })
        .from(siteSettings)
        .where(eq(siteSettings.key, RETENTION_KEY))
        .limit(1)

    if (rows.length === 0) return DEFAULT_RETENTION_DAYS

    const days = Number.parseInt(rows[0].value, 10)
    return Number.isFinite(days) && days >= 1 ? days : DEFAULT_RETENTION_DAYS
}

/**
 * Delete `system_logs` rows older than the configured retention period
 * (`site_settings.log_retention_days`, default 180 days).
 *
 * The cutoff is a whole number of Manila calendar days before `now`. Manila
 * has no DST, so the arithmetic is exact millisecond subtraction and never
 * consults the host timezone.
 */
export async function cleanupSystemLogs(
    context: DailyContext,
): Promise<DailyJobResult<CleanupSystemLogsData>> {
    const days = await retentionDays()
    const cutoff = subtractManilaDays(context.now, days)

    const removed = await db
        .delete(systemLogs)
        .where(lt(systemLogs.createdAt, cutoff))
        .returning({ id: systemLogs.id })

    return {
        ok: true,
        summary: `deleted ${removed.length} log row(s) older than ${cutoff.toISOString()} (retention ${days}d)`,
        data: {
            retentionDays: days,
            deletedCount: removed.length,
            cutoff: cutoff.toISOString(),
        },
    }
}
