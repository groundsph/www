import type { Client } from "pg"
import { isActiveSupporterRow } from "../supporters"
import type { WidgetSnapshotGuard } from "./guard"
import { WIDGET_REVIEW_EXCERPT_MAX_LENGTH, type WidgetSnapshotKind } from "./limits"
import { nullableCleanText, publicCafeSql } from "./queries"

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface CachedActivityGuard {
    action: "visit" | "review"
    id: string
    excerpt: string | null
    rating: number | null | undefined
    is_supporter: boolean
}

interface ActivityValidationRow {
    action: string
    id: string
    review_exists: boolean
    visit_exists: boolean
    review_status: string | null
    review_comment: string | null
    review_rating: number | string | null
    user_active: boolean
    user_visible: boolean
    user_is_supporter: boolean | null
    user_supporter_expires_at: Date | string | null
    cafe_exists: boolean
    cafe_public: boolean | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value)
}

function cachedActivityGuards(
    payload: Record<string, unknown>,
    guard: WidgetSnapshotGuard | undefined,
): CachedActivityGuard[] | null {
    const activity = payload.activity
    if (!Array.isArray(activity)) return null
    if (activity.length === 0) return []
    const ids = guard?.activity_ids
    if (!Array.isArray(ids) || ids.length !== activity.length) return null
    const guards: CachedActivityGuard[] = []
    for (let index = 0; index < activity.length; index += 1) {
        const item = activity[index]
        if (!isRecord(item)) return null
        const action = item.action
        if (action !== "visit" && action !== "review") return null
        const id = ids[index]
        if (typeof id !== "string" || !UUID_RE.test(id)) return null
        const excerpt =
            typeof item.excerpt === "string" || item.excerpt === null
                ? item.excerpt
                : undefined
        if (excerpt === undefined) return null
        const rating =
            typeof item.rating === "number" || item.rating === null
                ? item.rating
                : undefined
        if (!isRecord(item.user)) return null
        const isSupporter = item.user.is_supporter
        if (typeof isSupporter !== "boolean") return null
        guards.push({ action, id, excerpt, rating, is_supporter: isSupporter })
    }
    return guards
}

async function cachedActivityIsValid(
    client: Client,
    viewerId: string,
    payload: Record<string, unknown>,
    guard: WidgetSnapshotGuard | undefined,
    now: Date,
): Promise<boolean> {
    const guards = cachedActivityGuards(payload, guard)
    if (guards === null) return false
    if (guards.length === 0) return true

    const result = await client.query<ActivityValidationRow>(
        `WITH requested AS (
            SELECT action, id, ord
              FROM unnest($1::text[], $2::uuid[])
                   WITH ORDINALITY AS r(action, id, ord)
         )
         SELECT
            req.action,
            req.id::text AS id,
            (rv.id IS NOT NULL) AS review_exists,
            (cv.id IS NOT NULL) AS visit_exists,
            rv.status AS review_status,
            rv.comment AS review_comment,
            rv.rating AS review_rating,
            (u.id IS NOT NULL AND u.deleted_at IS NULL) AS user_active,
            u.is_supporter AS user_is_supporter,
            u.supporter_expires_at AS user_supporter_expires_at,
            (
                u.id IS NOT NULL
                AND (
                    coalesce(u.is_private, false) = false
                    OR u.id = $3::uuid
                    OR EXISTS (
                        SELECT 1 FROM user_follows uf
                         WHERE uf.follower_id = $3::uuid
                           AND uf.following_id = u.id
                    )
                )
            ) AS user_visible,
            (c.id IS NOT NULL) AS cafe_exists,
            (c.id IS NOT NULL AND (${publicCafeSql("c")})) AS cafe_public
         FROM requested req
         LEFT JOIN reviews rv
           ON req.action = 'review' AND rv.id = req.id
         LEFT JOIN cafe_visits cv
           ON req.action = 'visit' AND cv.id = req.id
         LEFT JOIN "user" u
           ON u.id = COALESCE(rv.user_id, cv.user_id)
         LEFT JOIN cafes c
           ON c.id = COALESCE(rv.cafe_id, cv.cafe_id)
         ORDER BY req.ord`,
        [guards.map((g) => g.action), guards.map((g) => g.id), viewerId],
    )

    if (result.rows.length !== guards.length) return false
    for (let index = 0; index < guards.length; index += 1) {
        const guard = guards[index]!
        const row = result.rows[index]!
        if (row.action !== guard.action || row.id !== guard.id) return false
        if (!row.user_active || !row.user_visible) return false
        const currentSupporter = isActiveSupporterRow(row, now, "user")
        if (currentSupporter !== guard.is_supporter) return false
        if (!row.cafe_exists || row.cafe_public !== true) return false
        if (guard.action === "review") {
            if (!row.review_exists || row.review_status !== "published") return false
            const currentExcerpt = nullableCleanText(
                row.review_comment,
                WIDGET_REVIEW_EXCERPT_MAX_LENGTH,
            )
            if (currentExcerpt !== guard.excerpt) return false
            const currentRating =
                row.review_rating === null ? null : Number(row.review_rating)
            if (guard.rating === undefined || guard.rating !== currentRating) return false
        } else if (!row.visit_exists) {
            return false
        }
    }
    return true
}

function cachedPublicCafeSlugs(
    kind: WidgetSnapshotKind,
    payload: Record<string, unknown>,
): string[] | null {
    const slugs: string[] = []
    if (kind === "journey") {
        if (!Array.isArray(payload.recent_visits)) return null
        for (const visit of payload.recent_visits) {
            if (!isRecord(visit) || typeof visit.slug !== "string") return null
            slugs.push(visit.slug)
        }
    } else if (kind === "home") {
        const daily = payload.daily
        if (isRecord(daily) && isRecord(daily.cafe)) {
            if (typeof daily.cafe.slug === "string") slugs.push(daily.cafe.slug)
        }
        if (!Array.isArray(payload.leaderboard)) return null
        for (const entry of payload.leaderboard) {
            if (!isRecord(entry) || typeof entry.slug !== "string") return null
            slugs.push(entry.slug)
        }
    }
    return [...new Set(slugs.filter((slug) => slug.length > 0))]
}

async function cachedPublicCafesAreVisible(
    client: Client,
    slugs: readonly string[],
): Promise<boolean> {
    if (slugs.length === 0) return true
    const result = await client.query<{ slug: string }>(
        `SELECT c.slug
           FROM cafes c
          WHERE c.slug = ANY($1::text[])
            AND ${publicCafeSql("c")}`,
        [slugs],
    )
    return result.rows.length === slugs.length
}

export async function cachedWidgetSnapshotIsValid(
    client: Client,
    input: {
        viewerId: string
        kind: WidgetSnapshotKind
        payload: Record<string, unknown>
        guard?: WidgetSnapshotGuard
        now?: Date
    },
): Promise<boolean> {
    if (!UUID_RE.test(input.viewerId)) return false
    const now = input.now ?? new Date()
    if (input.kind === "activity") {
        return cachedActivityIsValid(
            client,
            input.viewerId,
            input.payload,
            input.guard,
            now,
        )
    }
    if (input.kind === "home") {
        const activityOk = await cachedActivityIsValid(
            client,
            input.viewerId,
            input.payload,
            input.guard,
            now,
        )
        if (!activityOk) return false
    }
    const slugs = cachedPublicCafeSlugs(input.kind, input.payload)
    if (slugs === null) return false
    return cachedPublicCafesAreVisible(client, slugs)
}
