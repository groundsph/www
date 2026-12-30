import { db } from "@/db"
import { widgetSnapshots } from "@/db/schema"
import { and, eq, inArray } from "drizzle-orm"

const EXPIRED_VALID_UNTIL = new Date(0)
const CHUNK_SIZE = 1000

export type WidgetSnapshotKind = "home" | "journey" | "activity"

export interface RefreshWidgetSnapshotsOptions {
    kinds?: readonly WidgetSnapshotKind[]
}

/**
 * Expire the System-written actor's stored widget snapshots after their write
 * has committed. The API owns the canonical widget payload, so the next read
 * recomputes and saves fresh home, journey and activity copies under the
 * current privacy and moderation rules. Best effort: failures are logged and
 * never fail the write; only the affected people's rows are touched.
 */
export async function refreshWidgetSnapshotsForUsers(
    userIds: readonly string[],
    options: RefreshWidgetSnapshotsOptions = {}
): Promise<void> {
    const ids = [...new Set(userIds.filter((id) => id.length > 0))]
    if (ids.length === 0) return
    const kinds = options.kinds ? [...new Set(options.kinds)] : []
    try {
        for (let start = 0; start < ids.length; start += CHUNK_SIZE) {
            const chunk = ids.slice(start, start + CHUNK_SIZE)
            const userCondition =
                chunk.length === 1
                    ? eq(widgetSnapshots.userId, chunk[0]!)
                    : inArray(widgetSnapshots.userId, chunk)
            const kindCondition =
                kinds.length === 0
                    ? null
                    : kinds.length === 1
                      ? eq(widgetSnapshots.kind, kinds[0]!)
                      : inArray(widgetSnapshots.kind, kinds)
            await db
                .update(widgetSnapshots)
                .set({ validUntil: EXPIRED_VALID_UNTIL })
                .where(kindCondition ? and(userCondition, kindCondition) : userCondition)
        }
    } catch (error) {
        console.error("[website] widget snapshot refresh failed", error)
    }
}

export async function refreshWidgetSnapshotsForUser(
    userId: string,
    options: RefreshWidgetSnapshotsOptions = {}
): Promise<void> {
    return refreshWidgetSnapshotsForUsers([userId], options)
}
