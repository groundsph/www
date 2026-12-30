import { ApiError } from "../contract/errors"
import {
    WIDGET_PAYLOAD_MAX_BYTES,
    WIDGET_VERSION,
} from "./limits"
import {
    copyActivityItem,
    type ActivityItem,
    type BlogWidgetItem,
    type DailyItem,
    type JourneySummary,
    type LeaderboardItem,
    type NearbyWidgetItem,
} from "./queries"

export interface TopCafeItem {
    rank: number
    slug: string
    name: string
    rating: number | null
    score: number
    thumbnail_url: string | null
}

function toDailyItemCopy(item: DailyItem): DailyItem {
    return {
        date: item.date,
        cafe: item.cafe
            ? {
                  slug: item.cafe.slug,
                  name: item.cafe.name,
                  city: item.cafe.city,
                  rating: item.cafe.rating,
                  price_level: item.cafe.price_level,
                  open_now: item.cafe.open_now,
              }
            : null,
        why: item.why,
    }
}

function toLegacyActivityItem(item: ActivityItem): ActivityItem {
    const legacy: ActivityItem = {
        type: item.type,
        action: item.action,
        user: {
            username: item.user.username,
            display_name: item.user.display_name,
            is_supporter: item.user.is_supporter,
        },
        cafe: {
            slug: item.cafe.slug,
            name: item.cafe.name,
        },
        at: item.at,
    }
    if (item.rating !== undefined) legacy.rating = item.rating
    return legacy
}

function toRichLeaderboardEntry(entry: LeaderboardItem): LeaderboardItem {
    return {
        rank: entry.rank,
        cafe: {
            slug: entry.cafe.slug,
            name: entry.cafe.name,
            rating: entry.cafe.rating,
            thumbnail_url: entry.cafe.thumbnail_url ?? null,
        },
        slug: entry.slug,
        name: entry.name,
        city: entry.city ?? "",
        score: entry.score,
        visit_count: entry.visit_count,
        review_count: entry.review_count,
        avg_rating: entry.avg_rating,
        delta: entry.delta,
    }
}

function toLegacyLeaderboardEntry(entry: LeaderboardItem): LeaderboardItem {
    return {
        rank: entry.rank,
        cafe: {
            slug: entry.cafe.slug,
            name: entry.cafe.name,
            rating: entry.cafe.rating,
        },
        slug: entry.slug,
        name: entry.name,
        score: entry.score,
        visit_count: entry.visit_count,
        review_count: entry.review_count,
        avg_rating: entry.avg_rating,
        delta: entry.delta,
    }
}

export function buildTopCafes(leaderboard: LeaderboardItem[]): TopCafeItem[] {
    return leaderboard.map((entry) => ({
        rank: entry.rank,
        slug: entry.slug,
        name: entry.name,
        rating: entry.cafe.rating ?? entry.avg_rating,
        score: entry.score,
        thumbnail_url: entry.cafe.thumbnail_url ?? null,
    }))
}

function toRichBlogPost(post: BlogWidgetItem): BlogWidgetItem {
    return {
        slug: post.slug,
        title: post.title,
        excerpt: post.excerpt,
        published_at: post.published_at,
        category: post.category,
        url: post.url,
        cover_url: post.cover_url ?? null,
    }
}

function toLegacyBlogPost(post: BlogWidgetItem): BlogWidgetItem {
    return {
        slug: post.slug,
        title: post.title,
        excerpt: post.excerpt,
        published_at: post.published_at,
        category: post.category,
        url: post.url,
    }
}

function toRichNearbyItem(item: NearbyWidgetItem): NearbyWidgetItem {
    return {
        slug: item.slug,
        name: item.name,
        distance_m: item.distance_m,
        city: item.city,
        price_level: item.price_level,
        rating: item.rating,
        thumbnail_url: item.thumbnail_url ?? null,
    }
}

function toLegacyNearbyItem(item: NearbyWidgetItem): NearbyWidgetItem {
    return {
        slug: item.slug,
        name: item.name,
        distance_m: item.distance_m,
        city: item.city,
        price_level: item.price_level,
        rating: item.rating,
    }
}

interface WidgetEnvelope {
    kind: string
    v: number
    version: number
    [key: string]: unknown
}

function envelope(kind: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        kind,
        v: WIDGET_VERSION,
        version: WIDGET_VERSION,
        ...extra,
    }
}

export function buildHomePayload(input: {
    kind: "home"
    now: Date
    daily: DailyItem | null
    leaderboard: LeaderboardItem[]
    activity: ActivityItem[]
    cafeImages?: Record<string, string>
}): Record<string, unknown> {
    return enforceCeiling(
        envelope("home", {
            server_time: input.now.toISOString(),
            daily: input.daily ? toDailyItemCopy(input.daily) : null,
            leaderboard: input.leaderboard.map(toRichLeaderboardEntry),
            activity: input.activity.map(copyActivityItem),
            cafe_images: { ...(input.cafeImages ?? {}) },
        }),
    )
}

export function buildJourneyPayload(input: {
    now: Date
    summary: JourneySummary
}): Record<string, unknown> {
    return enforceCeiling(
        envelope("journey", {
            server_time: input.now.toISOString(),
            ...input.summary,
            badge_list: input.summary.badge_list.map((badge) => ({
                ...badge,
                key: badge.key ?? "badge",
                icon_key: badge.icon_key ?? null,
            })),
            recent_visits: (input.summary.recent_visits ?? []).map((visit) => ({
                ...visit,
                thumbnail_url: visit.thumbnail_url ?? null,
            })),
        }),
    )
}

export function buildActivityPayload(input: {
    now: Date
    activity: ActivityItem[]
}): Record<string, unknown> {
    return enforceCeiling(
        envelope("activity", {
            server_time: input.now.toISOString(),
            activity: input.activity.map(copyActivityItem),
            items: input.activity.map(toLegacyActivityItem),
            data: input.activity.map(toLegacyActivityItem),
        }),
    )
}

export function buildBlogsPayload(input: {
    posts: BlogWidgetItem[]
}): Record<string, unknown> {
    return enforceCeiling(
        envelope("blogs", {
            posts: input.posts.map(toRichBlogPost),
            blogs: input.posts.map(toLegacyBlogPost),
            data: input.posts.map(toLegacyBlogPost),
        }),
    )
}

export function buildDailyPayload(input: {
    daily: DailyItem[]
    cafeImages?: Record<string, string>
}): Record<string, unknown> {
    return enforceCeiling(
        envelope("daily", {
            daily: input.daily.map(toDailyItemCopy),
            days: input.daily.map(toDailyItemCopy),
            cafe_images: { ...(input.cafeImages ?? {}) },
        }),
    )
}

export function buildNearbyPayload(input: {
    nearby: NearbyWidgetItem[]
}): Record<string, unknown> {
    return enforceCeiling(
        envelope("nearby", {
            nearby: input.nearby.map(toRichNearbyItem),
            cafes: input.nearby.map(toLegacyNearbyItem),
            items: input.nearby.map(toLegacyNearbyItem),
        }),
    )
}

export function buildPublicLeaderboardPayload(input: {
    leaderboard: LeaderboardItem[]
    month?: string
}): Record<string, unknown> {
    return enforceCeiling(
        envelope("leaderboard", {
            ...(input.month !== undefined ? { month: input.month } : {}),
            top_cafes: buildTopCafes(input.leaderboard),
            leaderboard: input.leaderboard.map(toLegacyLeaderboardEntry),
            entries: input.leaderboard.map(toLegacyLeaderboardEntry),
        }),
    )
}

export function buildPublicHomePayload(input: {
    daily: DailyItem | null
    leaderboard: LeaderboardItem[]
    month?: string
    cafeImages?: Record<string, string>
}): Record<string, unknown> {
    return enforceCeiling(
        envelope("home", {
            daily: input.daily ? toDailyItemCopy(input.daily) : null,
            leaderboard: input.leaderboard.map(toRichLeaderboardEntry),
            ...(input.month !== undefined ? { month: input.month } : {}),
            cafe_images: { ...(input.cafeImages ?? {}) },
        }),
    )
}

const IMMUTABLE_STRING_KEYS = new Set([
    "kind",
    "v",
    "version",
    "date",
    "server_time",
    "published_at",
    "awarded_at",
    "visited_at",
    "at",
    "slug",
    "url",
    "action",
    "type",
    "rarity",
    "price_level",
    "city",
    "category",
    "thumbnail_url",
    "cover_url",
    "avatar_url",
    "image_url",
    "icon_key",
    "key",
    "month",
])

interface StringCandidate {
    holder: Record<string, unknown> | unknown[]
    key: string | number
    value: string
}

type StringCandidateFilter = (key: string | number) => boolean

function findLongestString(
    value: unknown,
    seen: WeakSet<object>,
    best: { candidate: StringCandidate | null },
    key?: string | number,
    parent?: Record<string, unknown> | unknown[],
    accept?: StringCandidateFilter,
): void {
    if (typeof value === "string") {
        if (
            parent !== undefined &&
            key !== undefined &&
            !(typeof key === "string" && IMMUTABLE_STRING_KEYS.has(key)) &&
            !value.startsWith("https://") &&
            !value.startsWith("http://") &&
            (accept === undefined || accept(key))
        ) {
            if (!best.candidate || value.length > best.candidate.value.length) {
                best.candidate = { holder: parent, key, value }
            }
        }
        return
    }
    if (typeof value !== "object" || value === null) return
    if (seen.has(value)) return
    seen.add(value)
    if (Array.isArray(value)) {
        for (let index = 0; index < value.length; index += 1) {
            findLongestString(value[index], seen, best, index, value, accept)
        }
        return
    }
    for (const [childKey, child] of Object.entries(
        value as Record<string, unknown>,
    )) {
        findLongestString(
            child,
            seen,
            best,
            childKey,
            value as Record<string, unknown>,
            accept,
        )
    }
}

function shrinkLongestString(
    payload: Record<string, unknown>,
    options: { minLength: number; accept?: StringCandidateFilter },
): boolean {
    const bestString: { candidate: StringCandidate | null } = {
        candidate: null,
    }
    findLongestString(
        payload,
        new WeakSet(),
        bestString,
        undefined,
        undefined,
        options.accept,
    )
    const candidate = bestString.candidate
    if (!candidate || candidate.value.length <= options.minLength) return false
    const nextLength = Math.max(
        options.minLength,
        Math.floor(candidate.value.length / 2),
    )
    const holder = candidate.holder as Record<string | number, unknown>
    holder[candidate.key] = candidate.value.slice(0, nextLength)
    return true
}

function clearStringField(
    value: unknown,
    field: string,
    seen: WeakSet<object> = new WeakSet(),
): boolean {
    if (typeof value !== "object" || value === null) return false
    if (seen.has(value)) return false
    seen.add(value)
    if (Array.isArray(value)) {
        let changed = false
        for (const item of value) {
            if (clearStringField(item, field, seen)) changed = true
        }
        return changed
    }
    const record = value as Record<string, unknown>
    let changed = false
    if (record[field] !== undefined && record[field] !== null) {
        record[field] = null
        changed = true
    }
    for (const child of Object.values(record)) {
        if (clearStringField(child, field, seen)) changed = true
    }
    return changed
}

function clearLeaderboardThumbnails(payload: Record<string, unknown>): boolean {
    let changed = false
    const leaderboard = payload.leaderboard
    if (Array.isArray(leaderboard)) {
        for (const entry of leaderboard) {
            if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue
            const record = entry as Record<string, unknown>
            const cafe = record.cafe
            if (cafe && typeof cafe === "object" && !Array.isArray(cafe)) {
                const cafeRecord = cafe as Record<string, unknown>
                if (
                    cafeRecord.thumbnail_url !== undefined &&
                    cafeRecord.thumbnail_url !== null
                ) {
                    cafeRecord.thumbnail_url = null
                    changed = true
                }
            }
        }
    }
    const topCafes = payload.top_cafes
    if (Array.isArray(topCafes)) {
        for (const entry of topCafes) {
            if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue
            const record = entry as Record<string, unknown>
            if (
                record.thumbnail_url !== undefined &&
                record.thumbnail_url !== null
            ) {
                record.thumbnail_url = null
                changed = true
            }
        }
    }
    return changed
}

function degradeOptionalRichField(payload: Record<string, unknown>): boolean {
    if (clearLeaderboardThumbnails(payload)) return true
    const cafeImages = payload.cafe_images
    if (
        cafeImages &&
        typeof cafeImages === "object" &&
        !Array.isArray(cafeImages) &&
        Object.keys(cafeImages).length > 0
    ) {
        payload.cafe_images = {}
        return true
    }
    if (clearStringField(payload, "avatar_url")) return true
    return false
}

const LEGACY_ALIAS_ARRAY_KEYS = new Set([
    "days",
    "items",
    "data",
    "blogs",
    "entries",
    "cafes",
])

function findLongestLegacyArray(
    value: unknown,
    seen: WeakSet<object>,
    best: { candidate: unknown[] | null },
    key?: string | number,
): void {
    if (typeof value !== "object" || value === null) return
    if (seen.has(value)) return
    seen.add(value)
    if (Array.isArray(value)) {
        if (
            typeof key === "string" &&
            LEGACY_ALIAS_ARRAY_KEYS.has(key) &&
            value.length > 1 &&
            (!best.candidate || value.length > best.candidate.length)
        ) {
            best.candidate = value
        }
        for (let index = 0; index < value.length; index += 1) {
            findLongestLegacyArray(value[index], seen, best, index)
        }
        return
    }
    for (const [childKey, child] of Object.entries(
        value as Record<string, unknown>,
    )) {
        findLongestLegacyArray(child, seen, best, childKey)
    }
}

function byteLength(value: unknown): number {
    return Buffer.byteLength(JSON.stringify(value), "utf8")
}

/**
 * Keep every widget payload within the 3 KB ceiling. Free-text strings are
 * shortened longest-first while image URLs, slugs and identifiers stay intact.
 * Only pre-1.0 compatibility alias lists are shortened as a last resort;
 * canonical lists never lose items.
 */
const MIN_READABLE_STRING_LENGTH = 8
const MIN_EXCERPT_LENGTH = 24

export function enforceCeiling<T extends Record<string, unknown>>(payload: T): T {
    while (byteLength(payload) > WIDGET_PAYLOAD_MAX_BYTES) {
        if (
            shrinkLongestString(payload, {
                minLength: MIN_READABLE_STRING_LENGTH,
                accept: (key) => key !== "excerpt",
            })
        ) {
            continue
        }
        const bestArray: { candidate: unknown[] | null } = { candidate: null }
        findLongestLegacyArray(payload, new WeakSet(), bestArray)
        if (bestArray.candidate && bestArray.candidate.length > 1) {
            bestArray.candidate.pop()
            continue
        }
        if (degradeOptionalRichField(payload)) continue
        if (
            shrinkLongestString(payload, {
                minLength: MIN_EXCERPT_LENGTH,
                accept: (key) => key === "excerpt",
            })
        ) {
            continue
        }
        if (clearStringField(payload, "excerpt")) continue
        break
    }
    if (byteLength(payload) > WIDGET_PAYLOAD_MAX_BYTES) {
        throw new ApiError("internal_error")
    }
    return payload
}
