import type { Client } from "pg"
import {
    WIDGET_SNAPSHOT_KINDS,
    WIDGET_SNAPSHOT_TTL_MS,
    type WidgetSnapshotKind,
} from "./limits"
import { buildActivityPayload, buildHomePayload, buildJourneyPayload } from "./builders"
import { withWidgetClient } from "./database"
import {
    loadDailyRecommendations,
    loadJourneySummaries,
    loadLeaderboard,
    loadRecentActivityPool,
    type ActivityItem,
} from "./queries"
import type { ActivityPoolItem } from "./queries"
import { strongEtagFor } from "./validator"

export interface MaterialiseOptions {
    databaseUrl?: string
    now?: Date
    kinds?: readonly WidgetSnapshotKind[]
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
}

function activityForUser(
    pool: readonly ActivityPoolItem[],
    userId: string,
    following: ReadonlySet<string>,
): ActivityItem[] {
    const result: ActivityItem[] = []
    for (const item of pool) {
        if (
            item.isPrivate &&
            item.actorId !== userId &&
            !following.has(item.actorId)
        ) {
            continue
        }
        const clean: ActivityItem = {
            type: item.type,
            action: item.action,
            user: item.user,
            cafe: item.cafe,
            at: item.at,
        }
        if (item.rating !== undefined) clean.rating = item.rating
        result.push(clean)
        if (result.length >= 3) break
    }
    return result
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
        JSON.stringify(snapshot.payload),
    )
    const inserted = await client.query<{
        user_id: string
        kind: string
        payload: Record<string, unknown>
    }>(
        `INSERT INTO widget_snapshots
            (user_id, kind, payload, etag, computed_at, valid_until)
         SELECT v.user_id, v.kind, v.payload::jsonb, '', $4, $5
         FROM unnest($1::uuid[], $2::text[], $3::text[]) AS v(user_id, kind, payload)
         JOIN "user" u ON u.id = v.user_id AND u.deleted_at IS NULL
         ON CONFLICT (user_id, kind) DO UPDATE
         SET payload = EXCLUDED.payload,
             computed_at = EXCLUDED.computed_at,
             valid_until = EXCLUDED.valid_until
         RETURNING user_id, kind, payload`,
        [userIds, kinds, payloads, now, validUntil],
    )
    if (inserted.rows.length === 0) return 0
    const etagIds = inserted.rows.map((row) => row.user_id)
    const etagKinds = inserted.rows.map((row) => row.kind)
    const etags = inserted.rows.map((row) =>
        strongEtagFor(JSON.stringify(row.payload)),
    )
    await client.query(
        `UPDATE widget_snapshots ws
         SET etag = v.etag
         FROM unnest($1::uuid[], $2::text[], $3::text[]) AS v(user_id, kind, etag)
         WHERE ws.user_id = v.user_id AND ws.kind = v.kind`,
        [etagIds, etagKinds, etags],
    )
    return inserted.rows.length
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
        const users = await client.query<{ id: string }>(
            `SELECT id FROM "user" WHERE deleted_at IS NULL ORDER BY id ASC`,
        )
        const userIds = users.rows.map((row) => row.id)
        const daily = (await loadDailyRecommendations(client, now, 1))[0] ?? null
        const leaderboard = await loadLeaderboard(client, now)
        const activities = kinds.includes("activity")
            ? await loadRecentActivityPool(client)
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
            const activity = activityForUser(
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
                    }),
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
