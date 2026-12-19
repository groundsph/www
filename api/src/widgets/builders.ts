import { ApiError } from "../contract/errors"
import {
    WIDGET_PAYLOAD_MAX_BYTES,
    WIDGET_VERSION,
} from "./limits"
import type {
    ActivityItem,
    BlogWidgetItem,
    DailyItem,
    JourneySummary,
    LeaderboardItem,
    NearbyWidgetItem,
} from "./queries"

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
}): Record<string, unknown> {
    return enforceCeiling(
        envelope("home", {
            server_time: input.now.toISOString(),
            daily: input.daily,
            leaderboard: input.leaderboard,
            activity: input.activity,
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
        }),
    )
}

export function buildActivityPayload(input: {
    now: Date
    activity: ActivityItem[]
}): Record<string, unknown> {
    const activity = input.activity
    return enforceCeiling(
        envelope("activity", {
            server_time: input.now.toISOString(),
            activity,
            items: activity,
            data: activity,
        }),
    )
}

export function buildBlogsPayload(input: {
    posts: BlogWidgetItem[]
}): Record<string, unknown> {
    const posts = input.posts
    return enforceCeiling(
        envelope("blogs", {
            posts,
            blogs: posts,
            data: posts,
        }),
    )
}

export function buildDailyPayload(input: {
    daily: DailyItem[]
}): Record<string, unknown> {
    return enforceCeiling(
        envelope("daily", {
            daily: input.daily,
            days: input.daily,
        }),
    )
}

export function buildNearbyPayload(input: {
    nearby: NearbyWidgetItem[]
}): Record<string, unknown> {
    const nearby = input.nearby
    return enforceCeiling(
        envelope("nearby", {
            nearby,
            cafes: nearby,
            items: nearby,
        }),
    )
}

export function buildPublicLeaderboardPayload(input: {
    leaderboard: LeaderboardItem[]
}): Record<string, unknown> {
    const leaderboard = input.leaderboard
    return enforceCeiling(
        envelope("leaderboard", {
            leaderboard,
            entries: leaderboard,
        }),
    )
}

export function buildPublicHomePayload(input: {
    daily: DailyItem | null
    leaderboard: LeaderboardItem[]
}): Record<string, unknown> {
    return enforceCeiling(
        envelope("home", {
            daily: input.daily,
            leaderboard: input.leaderboard,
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
    "at",
    "slug",
    "url",
    "action",
    "type",
    "rarity",
    "price_level",
    "category",
    "city",
])

interface StringCandidate {
    holder: Record<string, unknown> | unknown[]
    key: string | number
    value: string
}

function findLongestString(
    value: unknown,
    seen: WeakSet<object>,
    best: { candidate: StringCandidate | null },
    key?: string | number,
    parent?: Record<string, unknown> | unknown[],
): void {
    if (typeof value === "string") {
        if (
            parent !== undefined &&
            key !== undefined &&
            !(typeof key === "string" && IMMUTABLE_STRING_KEYS.has(key))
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
            findLongestString(value[index], seen, best, index, value)
        }
        return
    }
    for (const [childKey, child] of Object.entries(
        value as Record<string, unknown>,
    )) {
        findLongestString(child, seen, best, childKey, value as Record<string, unknown>)
    }
}

function findLongestArray(
    value: unknown,
    seen: WeakSet<object>,
    best: { candidate: unknown[] | null },
): void {
    if (typeof value !== "object" || value === null) return
    if (seen.has(value)) return
    seen.add(value)
    if (Array.isArray(value)) {
        if (!best.candidate || value.length > best.candidate.length) {
            best.candidate = value
        }
    }
    for (const child of Object.values(value as Record<string, unknown>)) {
        findLongestArray(child, seen, best)
    }
}

function byteLength(value: unknown): number {
    return Buffer.byteLength(JSON.stringify(value), "utf8")
}

/**
 * Keep every widget payload within the 3 KB ceiling. Strings are truncated
 * first, then the longest list is shortened, so the response stays valid
 * against its declared schema instead of being silently rejected.
 */
export function enforceCeiling<T extends Record<string, unknown>>(payload: T): T {
    while (byteLength(payload) > WIDGET_PAYLOAD_MAX_BYTES) {
        const bestString: { candidate: StringCandidate | null } = {
            candidate: null,
        }
        findLongestString(payload, new WeakSet(), bestString)
        const candidate = bestString.candidate
        if (candidate && candidate.value.length > 8) {
            const nextLength = Math.max(8, Math.floor(candidate.value.length / 2))
            const holder = candidate.holder as Record<string | number, unknown>
            holder[candidate.key] = candidate.value.slice(0, nextLength)
            continue
        }
        const bestArray: { candidate: unknown[] | null } = { candidate: null }
        findLongestArray(payload, new WeakSet(), bestArray)
        if (bestArray.candidate && bestArray.candidate.length > 0) {
            bestArray.candidate.pop()
            continue
        }
        break
    }
    if (byteLength(payload) > WIDGET_PAYLOAD_MAX_BYTES) {
        throw new ApiError("internal_error")
    }
    return payload
}
