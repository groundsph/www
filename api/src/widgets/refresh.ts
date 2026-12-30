import type { Client } from "pg"
import {
    WIDGET_SNAPSHOT_KINDS,
    type WidgetSnapshotKind,
} from "./limits"
import {
    buildActivityPayload,
    buildHomePayload,
    buildJourneyPayload,
} from "./builders"
import { isUndefinedTableError, withWidgetClient } from "./database"
import { activityGuard } from "./guard"
import {
    loadDailyRecommendations,
    loadJourney,
    loadLeaderboard,
    loadRecentActivity,
    loadSizedCafeImages,
    type ActivityItem,
    type DailyItem,
} from "./queries"
import { saveSnapshot } from "./snapshots"

export async function computeHomeWidgetPayload(
    client: Client,
    input: {
        now: Date
        activity: ActivityItem[]
        daily?: DailyItem | null
        leaderboard?: Awaited<ReturnType<typeof loadLeaderboard>>
    },
): Promise<Record<string, unknown>> {
    const daily =
        input.daily !== undefined
            ? input.daily
            : (await loadDailyRecommendations(client, input.now, 1))[0] ?? null
    const leaderboard = input.leaderboard ?? (await loadLeaderboard(client, input.now))
    const cafeImages = await loadSizedCafeImages(
        client,
        daily?.cafe ? [daily.cafe.slug] : [],
    )
    return buildHomePayload({
        kind: "home",
        now: input.now,
        daily,
        leaderboard,
        activity: input.activity,
        cafeImages,
    })
}

export interface RefreshWidgetSnapshotsOptions {
    userId: string
    kinds?: readonly WidgetSnapshotKind[]
    databaseUrl?: string
    now?: Date
}

/**
 * Recompute and store this person's widget snapshots right away so both the
 * stored row (payload and ETag) and the next widget read reflect the write.
 * Only the acting person's rows are touched; viewer-specific privacy and
 * moderation are checked when a cached activity snapshot is served. Never
 * throws for missing tables, write failures or a stalled refresh: callers
 * invoke it after their own transaction has committed.
 */
export async function refreshUserWidgetSnapshots(
    options: RefreshWidgetSnapshotsOptions,
): Promise<void> {
    const kinds = options.kinds ?? WIDGET_SNAPSHOT_KINDS
    const now = options.now ?? new Date()
    try {
        await withWidgetClient(options.databaseUrl, async (client: Client) => {
            if (kinds.includes("journey")) {
                const summary = await loadJourney(client, options.userId, now)
                await saveSnapshot(client, {
                    userId: options.userId,
                    kind: "journey",
                    payload: buildJourneyPayload({ now, summary }),
                    now,
                })
            }

            if (kinds.includes("activity") || kinds.includes("home")) {
                const activity = await loadRecentActivity(client, options.userId, now)
                const guard = activityGuard(activity)
                if (kinds.includes("activity")) {
                    await saveSnapshot(client, {
                        userId: options.userId,
                        kind: "activity",
                        payload: buildActivityPayload({ now, activity }),
                        guard,
                        now,
                    })
                }
                if (kinds.includes("home")) {
                    await saveSnapshot(client, {
                        userId: options.userId,
                        kind: "home",
                        payload: await computeHomeWidgetPayload(client, {
                            now,
                            activity,
                        }),
                        guard,
                        now,
                    })
                }
            }
        })
    } catch (error) {
        if (isUndefinedTableError(error)) return
        console.error("[api] widget snapshot refresh failed", error)
    }
}

const EXPIRED_VALID_UNTIL = "TIMESTAMPTZ '1970-01-01 00:00:00+00'"

export interface ExpireWidgetSnapshotsOptions {
    userIds: readonly string[]
    kinds?: readonly WidgetSnapshotKind[]
    databaseUrl?: string
}

/**
 * Expire stored snapshots for a set of affected people without recomputing
 * them. Used by bulk admin operations where recomputing each row would turn
 * one write into N expensive refreshes; the next widget read recomputes and
 * saves the canonical payload. Best effort: failures are logged, never thrown.
 */
export async function expireUserWidgetSnapshots(
    options: ExpireWidgetSnapshotsOptions,
): Promise<void> {
    const userIds = [...new Set(options.userIds.filter((id) => id.length > 0))]
    if (userIds.length === 0) return
    const kinds = options.kinds ?? WIDGET_SNAPSHOT_KINDS
    try {
        await withWidgetClient(options.databaseUrl, async (client: Client) => {
            await client.query(
                `UPDATE widget_snapshots
                 SET valid_until = ${EXPIRED_VALID_UNTIL}
                 WHERE user_id = ANY($1::uuid[])
                   AND kind = ANY($2::text[])
                   AND valid_until > ${EXPIRED_VALID_UNTIL}`,
                [userIds, [...kinds]],
            )
        })
    } catch (error) {
        if (isUndefinedTableError(error)) return
        console.error("[api] widget snapshot expiry failed", error)
    }
}
