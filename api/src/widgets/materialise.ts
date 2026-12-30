import type { Client } from "pg"
import {
    WIDGET_ACTIVITY_LIMIT,
    WIDGET_SNAPSHOT_KINDS,
    WIDGET_SNAPSHOT_TTL_MS,
    type WidgetSnapshotKind,
} from "./limits"
import { buildActivityPayload, buildHomePayload, buildJourneyPayload } from "./builders"
import { withWidgetClient } from "./database"
import {
    activityGuard,
    splitWidgetGuard,
    withWidgetGuard,
    type WidgetSnapshotGuard,
} from "./guard"
import {
    copyActivityItem,
    loadDailyRecommendations,
    loadJourneySummaries,
    loadLeaderboard,
    loadRecentActivityPool,
    loadSizedCafeImages,
    type ActivityItem,
} from "./queries"
import type { ActivityPoolItem } from "./queries"
import { strongEtagFor } from "./validator"

export interface MaterialiseOptions {
    databaseUrl?: string
    now?: Date
    kinds?: readonly WidgetSnapshotKind[]
    /** Restrict materialisation to specific users (defaults to every active user). */
    userIds?: readonly string[]
}

export interface MaterialiseResult {
    usersProcessed: number
    snapshotsWritten: number
    computedAt: string
    validUntil: string
    kinds: string[]
}

interface PendingSnapshot {
    userId: string
    kind: WidgetSnapshotKind
    payload: Record<string, unknown>
    guard?: WidgetSnapshotGuard
}

function activityForUser(
    pool: readonly ActivityPoolItem[],
    userId: string,
    following: ReadonlySet<string>,
): { activity: ActivityItem[]; guard?: WidgetSnapshotGuard } {
    const activity: ActivityItem[] = []
    const picked: { id?: string }[] = []
    for (const item of pool) {
        if (
            item.isPrivate &&
            item.actorId !== userId &&
            !following.has(item.actorId)
        ) {
            continue
        }
        activity.push(copyActivityItem(item))
        picked.push({ id: item.id })
        if (activity.length >= WIDGET_ACTIVITY_LIMIT) break
    }
    return { activity, guard: activityGuard(picked) }
}

interface SavedSnapshotRow {
    user_id: string
    kind: string
    payload: Record<string, unknown>
}

const INSERT_SNAPSHOTS_SQL = `
    INSERT INTO widget_snapshots
        (user_id, kind, payload, etag, computed_at, valid_until)
     SELECT v.user_id, v.kind, v.payload::jsonb, '', $4, $5
     FROM unnest($1::uuid[], $2::text[], $3::text[]) AS v(user_id, kind, payload)
     JOIN "user" u ON u.id = v.user_id AND u.deleted_at IS NULL
     ON CONFLICT (user_id, kind) DO UPDATE
     SET payload = EXCLUDED.payload,
         computed_at = EXCLUDED.computed_at,
         valid_until = EXCLUDED.valid_until
     RETURNING user_id, kind, payload`

function isForeignKeyViolation(error: unknown): boolean {
    return (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        (error as { code?: unknown }).code === "23503"
    )
}

async function updateSnapshotEtags(
    client: Client,
    rows: readonly SavedSnapshotRow[],
): Promise<void> {
    if (rows.length === 0) return
    await client.query(
        `UPDATE widget_snapshots ws
         SET etag = v.etag
         FROM unnest($1::uuid[], $2::text[], $3::text[]) AS v(user_id, kind, etag)
         WHERE ws.user_id = v.user_id AND ws.kind = v.kind`,
        [
            rows.map((row) => row.user_id),
            rows.map((row) => row.kind),
            rows.map((row) =>
                strongEtagFor(JSON.stringify(splitWidgetGuard(row.payload).payload)),
            ),
        ],
    )
}

async function saveSnapshotsBatch(
    client: Client,
    snapshots: readonly PendingSnapshot[],
    now: Date,
    validUntil: Date,
): Promise<number> {
    if (snapshots.length === 0) return 0
    const userIds = snapshots.map((snapshot) => snapshot.userId)
    const kinds = snapshots.map((snapshot) => snapshot.kind)
    const payloads = snapshots.map((snapshot) =>
        JSON.stringify(withWidgetGuard(snapshot.payload, snapshot.guard)),
    )
    let insertedRows: SavedSnapshotRow[]
    try {
        const inserted = await client.query<SavedSnapshotRow>(
            INSERT_SNAPSHOTS_SQL,
            [userIds, kinds, payloads, now, validUntil],
        )
        insertedRows = inserted.rows
    } catch (error) {
        if (!isForeignKeyViolation(error)) throw error
        // A user deleted their account while this run was computing. Retry in
        // smaller batches and drop only accounts that no longer exist.
        insertedRows = []
        for (const snapshot of snapshots) {
            try {
                const one = await client.query<SavedSnapshotRow>(
                    INSERT_SNAPSHOTS_SQL,
                    [
                        [snapshot.userId],
                        [snapshot.kind],
                        [
                            JSON.stringify(
                                withWidgetGuard(snapshot.payload, snapshot.guard),
                            ),
                        ],
                        now,
                        validUntil,
                    ],
                )
                insertedRows.push(...one.rows)
            } catch (rowError) {
                if (!isForeignKeyViolation(rowError)) throw rowError
            }
        }
    }
    await updateSnapshotEtags(client, insertedRows)
    return insertedRows.length
}

/**
 * The scheduled snapshot materialiser. Runs as the `widget-snapshots` step of
 * the unified `daily` Dokploy schedule job (`0 4 * * *`, `bun run --cwd api
 * daily`, see `api/src/daily/run.ts`) and writes one fresh row per active
 * person for home, journey and activity. The shared daily/leaderboard slice is
 * computed once per run. `bun run --cwd api widgets:materialise` runs this job
 * alone for a manual refresh.
 */
export async function materialiseWidgetSnapshots(
    options: MaterialiseOptions = {},
): Promise<MaterialiseResult> {
    const now = options.now ?? new Date()
    const kinds = options.kinds ?? [...WIDGET_SNAPSHOT_KINDS]
    const validUntil = new Date(now.getTime() + WIDGET_SNAPSHOT_TTL_MS)

    return withWidgetClient(options.databaseUrl, async (client) => {
        const requestedIds = options.userIds ? [...new Set(options.userIds)] : null
        const users = await client.query<{ id: string }>(
            requestedIds !== null
                ? `SELECT id FROM "user" WHERE deleted_at IS NULL AND id = ANY($1::uuid[]) ORDER BY id ASC`
                : `SELECT id FROM "user" WHERE deleted_at IS NULL ORDER BY id ASC`,
            requestedIds !== null ? [requestedIds] : [],
        )
        const userIds = users.rows.map((row) => row.id)
        const daily = (await loadDailyRecommendations(client, now, 1))[0] ?? null
        const dailyCafeImages = await loadSizedCafeImages(
            client,
            daily?.cafe ? [daily.cafe.slug] : [],
        )
        const leaderboard = await loadLeaderboard(client, now)
        const activities =
            kinds.includes("activity") || kinds.includes("home")
                ? await loadRecentActivityPool(client, now)
                : []

        const follows = await client.query<{
            follower_id: string
            following_id: string
        }>(`SELECT follower_id, following_id FROM user_follows`)
        const followingByUser = new Map<string, Set<string>>()
        for (const row of follows.rows) {
            let set = followingByUser.get(row.follower_id)
            if (!set) {
                set = new Set()
                followingByUser.set(row.follower_id, set)
            }
            set.add(row.following_id)
        }

        const journeys =
            kinds.includes("journey")
                ? await loadJourneySummaries(client, userIds, now)
                : new Map()

        const pending: PendingSnapshot[] = []
        for (const userId of userIds) {
            const { activity, guard } = activityForUser(
                activities,
                userId,
                followingByUser.get(userId) ?? new Set(),
            )
            if (kinds.includes("home")) {
                pending.push({
                    userId,
                    kind: "home",
                    payload: buildHomePayload({
                        kind: "home",
                        now,
                        daily,
                        leaderboard,
                        activity,
                        cafeImages: dailyCafeImages,
                    }),
                    guard,
                })
            }
            if (kinds.includes("journey")) {
                const summary = journeys.get(userId)
                if (summary) {
                    pending.push({
                        userId,
                        kind: "journey",
                        payload: buildJourneyPayload({ now, summary }),
                    })
                }
            }
            if (kinds.includes("activity")) {
                pending.push({
                    userId,
                    kind: "activity",
                    payload: buildActivityPayload({ now, activity }),
                    guard,
                })
            }
        }

        const snapshotsWritten = await saveSnapshotsBatch(
            client,
            pending,
            now,
            validUntil,
        )

        return {
            usersProcessed: users.rows.length,
            snapshotsWritten,
            computedAt: now.toISOString(),
            validUntil: validUntil.toISOString(),
            kinds: [...kinds],
        }
    })
}
