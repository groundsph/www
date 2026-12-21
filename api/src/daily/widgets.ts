import { materialiseWidgetSnapshots } from "../widgets/materialise"
import type { DailyContext, DailyJobResult } from "./types"

export interface SnapshotWidgetsData {
    usersProcessed: number
    snapshotsWritten: number
    computedAt: string
    validUntil: string
    kinds: string[]
}

/**
 * Refresh the per-person widget snapshots. The materialiser keeps its own
 * bounded pool (`withWidgetClient`) and is already idempotent: rows are
 * upserted per (user, kind) with a fresh etag and TTL.
 */
export async function snapshotWidgets(
    context: DailyContext,
): Promise<DailyJobResult<SnapshotWidgetsData>> {
    const result = await materialiseWidgetSnapshots({ now: context.now })

    return {
        ok: true,
        summary: `${result.snapshotsWritten} snapshot row(s) for ${result.usersProcessed} user(s), valid until ${result.validUntil}`,
        data: {
            usersProcessed: result.usersProcessed,
            snapshotsWritten: result.snapshotsWritten,
            computedAt: result.computedAt,
            validUntil: result.validUntil,
            kinds: result.kinds,
        },
    }
}
