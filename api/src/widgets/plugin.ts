import type { Client } from "pg"
import { Elysia, t } from "elysia"
import { ApiError } from "../contract/errors"
import { currentMonthKey } from "../manila"
import {
    WIDGET_CACHE_CONTROL_PRIVATE,
    WIDGET_CACHE_CONTROL_PUBLIC,
    WIDGET_DEFAULT_DAYS,
    WIDGET_MAX_DAYS,
    WIDGET_PAYLOAD_MAX_BYTES,
    type WidgetSnapshotKind,
} from "./limits"
import {
    buildActivityPayload,
    buildBlogsPayload,
    buildDailyPayload,
    buildJourneyPayload,
    buildNearbyPayload,
    buildPublicHomePayload,
    buildPublicLeaderboardPayload,
} from "./builders"
import {
    isUndefinedTableError,
    withWidgetClient,
} from "./database"
import {
    loadDailyRecommendations,
    loadJourney,
    loadLeaderboard,
    loadNearbyCafes,
    loadRecentActivity,
    loadRecentBlogs,
    loadSizedCafeImages,
} from "./queries"
import { loadFreshSnapshot, saveSnapshot } from "./snapshots"
import { computeHomeWidgetPayload } from "./refresh"
import { activityGuard, type WidgetSnapshotGuard } from "./guard"
import { cachedWidgetSnapshotIsValid } from "./validation"
import { ifNoneMatchMatches, strongEtagFor } from "./validator"

export interface WidgetOptions {
    databaseUrl?: string
    now?: () => Date
    siteBase?: string
}

const nullableString = t.Union([t.String(), t.Null()])
const nullableNumber = t.Union([t.Number(), t.Null()])

const dailyCafeSchema = t.Object({
    slug: t.String(),
    name: t.String(),
    city: t.String(),
    rating: nullableNumber,
    price_level: t.String(),
    open_now: t.Boolean(),
})

const dailyItemSchema = t.Object({
    date: t.String(),
    cafe: t.Union([dailyCafeSchema, t.Null()]),
    why: t.String(),
})

const sizedCdnNote =
    "Sized at width 640 on cdn.grounds.ph; non-CDN URLs pass through unchanged."

const leaderboardEntrySchema = t.Object({
    rank: t.Number(),
    cafe: t.Object({
        slug: t.String(),
        name: t.String(),
        rating: nullableNumber,
        thumbnail_url: t.Optional(
            t.Union([t.String(), t.Null()], {
                description: `Sized cafe thumbnail address. ${sizedCdnNote}`,
            }),
        ),
    }),
    slug: t.String(),
    name: t.String(),
    city: t.Optional(t.String()),
    score: t.Number(),
    visit_count: t.Number(),
    review_count: t.Number(),
    avg_rating: nullableNumber,
    delta: t.Number(),
})

const activityItemSchema = t.Object({
    type: t.Union([t.Literal("visit"), t.Literal("review")]),
    action: t.Union([t.Literal("visit"), t.Literal("review")]),
    user: t.Object({
        username: t.String(),
        display_name: t.String(),
        avatar_url: t.Optional(nullableString),
        is_supporter: t.Optional(t.Boolean()),
    }),
    cafe: t.Object({
        slug: t.String(),
        name: t.String(),
        thumbnail_url: t.Optional(nullableString),
    }),
    at: t.String(),
    rating: t.Optional(nullableNumber),
    excerpt: t.Optional(
        t.Union([t.String(), t.Null()], {
            description:
                "Published review comment excerpt (up to 80 chars); null for visits. Present on canonical activity items in activity and home.activity; omitted on items and data aliases.",
        }),
    ),
})

const journeyBadgeSchema = t.Object({
    name: t.String(),
    rarity: t.String(),
    awarded_at: nullableString,
    key: t.Optional(
        t.String({
            description: "Stable badge key (metadata.key or slugified name).",
        }),
    ),
    icon_key: t.Optional(nullableString),
})

const recentVisitItemSchema = t.Object({
    slug: t.String(),
    name: t.String(),
    thumbnail_url: nullableString,
    visited_at: t.String(),
    visit_count: t.Number(),
})

const topCafeSchema = t.Object({
    rank: t.Number(),
    slug: t.String(),
    name: t.String(),
    rating: nullableNumber,
    score: t.Number(),
    thumbnail_url: nullableString,
})

const blogPostSchema = t.Object({
    slug: t.String(),
    title: t.String(),
    excerpt: nullableString,
    published_at: nullableString,
    category: nullableString,
    url: t.String(),
    cover_url: t.Optional(
        t.Union([t.String(), t.Null()], {
            description: `Sized blog cover address (width 640 on cdn.grounds.ph). Present on canonical posts items; omitted on blogs and data aliases.`,
        }),
    ),
})

const nearbyItemSchema = t.Object({
    slug: t.String(),
    name: t.String(),
    distance_m: t.Number(),
    city: t.String(),
    price_level: t.String(),
    rating: nullableNumber,
    thumbnail_url: t.Optional(
        t.Union([t.String(), t.Null()], {
            description:
                "Sized cafe thumbnail address. Present on canonical nearby items; omitted on cafes and items aliases.",
        }),
    ),
})

const homeResponseSchema = t.Object({
    kind: t.Literal("home"),
    v: t.Literal(1),
    version: t.Literal(1),
    server_time: t.String(),
    daily: t.Union([dailyItemSchema, t.Null()]),
    leaderboard: t.Array(leaderboardEntrySchema),
    activity: t.Array(activityItemSchema),
    cafe_images: t.Optional(
        t.Record(t.String(), t.String(), {
            description:
                "Sized cafe thumbnail addresses keyed by cafe slug for the daily pick (width 640 on cdn.grounds.ph).",
        }),
    ),
})

const journeyResponseSchema = t.Object({
    kind: t.Literal("journey"),
    v: t.Literal(1),
    version: t.Literal(1),
    server_time: t.String(),
    visited: t.Number(),
    visits: t.Number(),
    reviews: t.Number(),
    badges: t.Number(),
    badge_list: t.Array(journeyBadgeSchema),
    streak: t.Number(),
    next_milestone: nullableString,
    recent_visits: t.Optional(
        t.Array(recentVisitItemSchema, {
            description:
                "Up to three distinct public cafes visited most recently (latest visit first): slug, name, sized thumbnail_url, visited_at and visit_count.",
        }),
    ),
})

const activityResponseSchema = t.Object({
    kind: t.Literal("activity"),
    v: t.Literal(1),
    version: t.Literal(1),
    server_time: t.String(),
    activity: t.Array(activityItemSchema),
    items: t.Array(activityItemSchema),
    data: t.Array(activityItemSchema),
})

const blogsResponseSchema = t.Object({
    kind: t.Literal("blogs"),
    v: t.Literal(1),
    version: t.Literal(1),
    posts: t.Array(blogPostSchema),
    blogs: t.Array(blogPostSchema),
    data: t.Array(blogPostSchema),
})

const dailyResponseSchema = t.Object({
    kind: t.Literal("daily"),
    v: t.Literal(1),
    version: t.Literal(1),
    daily: t.Array(dailyItemSchema),
    days: t.Array(dailyItemSchema),
    cafe_images: t.Optional(
        t.Record(t.String(), t.String(), {
            description: `Sized cafe thumbnail addresses keyed by cafe slug for daily picks. ${sizedCdnNote}`,
        }),
    ),
})

const nearbyResponseSchema = t.Object({
    kind: t.Literal("nearby"),
    v: t.Literal(1),
    version: t.Literal(1),
    nearby: t.Array(nearbyItemSchema),
    cafes: t.Array(nearbyItemSchema),
    items: t.Array(nearbyItemSchema),
})

const publicLeaderboardResponseSchema = t.Object({
    kind: t.Literal("leaderboard"),
    v: t.Literal(1),
    version: t.Literal(1),
    leaderboard: t.Array(leaderboardEntrySchema),
    entries: t.Array(leaderboardEntrySchema),
    month: t.Optional(
        t.String({ description: "Current Manila leaderboard month (YYYY-MM)." }),
    ),
    top_cafes: t.Optional(
        t.Array(topCafeSchema, {
            description:
                "Top cafes of the current Manila leaderboard month (rank, slug, name, rating, score, sized thumbnail_url). Empty array when the month has no top cafes.",
        }),
    ),
})

const publicHomeResponseSchema = t.Object({
    kind: t.Literal("home"),
    v: t.Literal(1),
    version: t.Literal(1),
    daily: t.Union([dailyItemSchema, t.Null()]),
    leaderboard: t.Array(leaderboardEntrySchema),
    month: t.Optional(
        t.String({ description: "Current Manila leaderboard month (YYYY-MM)." }),
    ),
    cafe_images: t.Optional(
        t.Record(t.String(), t.String(), {
            description:
                "Sized cafe thumbnail addresses keyed by cafe slug for the daily pick.",
        }),
    ),
})

const daysQuerySchema = t.Object({
    days: t.Optional(
        t.Numeric({ minimum: 1, maximum: WIDGET_MAX_DAYS }),
    ),
})

const nearbyQuerySchema = t.Object({
    lat: t.Numeric({ minimum: -90, maximum: 90 }),
    lng: t.Numeric({ minimum: -180, maximum: 180 }),
})

interface WidgetSet {
    headers: Record<string, unknown>
    status?: number | string
}

interface ServeBase {
    request: Request
    set: WidgetSet
}

function appendVary(set: WidgetSet, tokens: string[]): void {
    const raw = set.headers.vary
    const existing =
        raw === undefined || raw === null
            ? []
            : String(raw)
                  .split(",")
                  .map((token) => token.trim())
                  .filter(Boolean)
    const result = [...existing]
    for (const token of tokens) {
        if (!result.some((part) => part.toLowerCase() === token.toLowerCase())) {
            result.push(token)
        }
    }
    set.headers.vary = result.join(", ")
}

function copyHeaders(set: WidgetSet): Headers {
    const headers = new Headers()
    for (const [key, value] of Object.entries(set.headers ?? {})) {
        if (value === undefined || value === null) continue
        headers.set(key, String(value))
    }
    return headers
}

function sendWidgetPayload(
    context: ServeBase,
    payload: Record<string, unknown>,
    cacheScope: "public" | "private",
): Response {
    const body = JSON.stringify(payload)
    if (Buffer.byteLength(body, "utf8") > WIDGET_PAYLOAD_MAX_BYTES) {
        throw new ApiError("internal_error")
    }
    const etag = strongEtagFor(body)
    context.set.headers.etag = etag
    context.set.headers["cache-control"] =
        cacheScope === "public"
            ? WIDGET_CACHE_CONTROL_PUBLIC
            : WIDGET_CACHE_CONTROL_PRIVATE
    if (cacheScope === "private") {
        appendVary(context.set, ["Authorization", "Cookie"])
    }
    const headers = copyHeaders(context.set)
    headers.set("content-type", "application/json; charset=utf-8")
    if (
        ifNoneMatchMatches(
            context.request.headers.get("if-none-match"),
            etag,
        )
    ) {
        return new Response(null, { status: 304, headers })
    }
    return new Response(body, { status: 200, headers })
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** Cached snapshots written before the richer fields existed are recomputed. */
function hasCurrentSnapshotFields(
    kind: WidgetSnapshotKind,
    payload: Record<string, unknown>,
): boolean {
    if (kind === "journey") {
        if (!Array.isArray(payload.recent_visits) || !Array.isArray(payload.badge_list)) {
            return false
        }
        return payload.badge_list.every(
            (badge) =>
                isRecord(badge) && "key" in badge && "icon_key" in badge,
        )
    }
    if (kind === "activity") {
        if (!Array.isArray(payload.activity)) return false
        return payload.activity.every(
            (item) =>
                isRecord(item) &&
                "excerpt" in item &&
                isRecord(item.cafe) &&
                "thumbnail_url" in item.cafe &&
                isRecord(item.user) &&
                "is_supporter" in item.user,
        )
    }
    if (!Array.isArray(payload.activity) || !Array.isArray(payload.leaderboard)) {
        return false
    }
    if (!("cafe_images" in payload)) {
        return false
    }
    const activityOk = payload.activity.every(
        (item) =>
            isRecord(item) &&
            "excerpt" in item &&
            isRecord(item.user) &&
            "is_supporter" in item.user,
    )
    const leaderboardOk = payload.leaderboard.every(
        (entry) =>
            isRecord(entry) &&
            isRecord(entry.cafe) &&
            "thumbnail_url" in entry.cafe,
    )
    return activityOk && leaderboardOk
}

interface SnapshotComputation {
    payload: Record<string, unknown>
    guard?: WidgetSnapshotGuard
}

async function computeWithSnapshot(
    client: Client,
    input: {
        userId: string
        kind: WidgetSnapshotKind
        now: Date
        compute: () => Promise<SnapshotComputation>
    },
): Promise<Record<string, unknown>> {
    let snapshotAllowed = true
    try {
        const cached = await loadFreshSnapshot(client, {
            userId: input.userId,
            kind: input.kind,
            now: input.now,
        })
        if (cached && hasCurrentSnapshotFields(input.kind, cached.payload)) {
            let valid = false
            try {
                valid = await cachedWidgetSnapshotIsValid(client, {
                    viewerId: input.userId,
                    kind: input.kind,
                    payload: cached.payload,
                    guard: cached.guard,
                    now: input.now,
                })
            } catch (error) {
                console.error("[api] widget snapshot validation failed", error)
            }
            if (valid) return cached.payload
        }
    } catch (error) {
        if (isUndefinedTableError(error)) snapshotAllowed = false
        else throw error
    }

    const computed = await input.compute()
    if (!snapshotAllowed) return computed.payload
    try {
        const saved = await saveSnapshot(client, {
            userId: input.userId,
            kind: input.kind,
            payload: computed.payload,
            guard: computed.guard,
            now: input.now,
        })
        return saved.payload
    } catch (error) {
        if (isUndefinedTableError(error)) return computed.payload
        throw error
    }
}

function parseDays(query: Record<string, unknown> | undefined): number {
    const raw = query?.days
    if (raw === undefined || raw === null || raw === "") {
        return WIDGET_DEFAULT_DAYS
    }
    const parsed = Number(raw)
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > WIDGET_MAX_DAYS) {
        throw new ApiError("validation_failed", {
            details: {
                issues: [
                    {
                        path: "days",
                        message: `days must be an integer between 1 and ${WIDGET_MAX_DAYS}.`,
                    },
                ],
            },
        })
    }
    return parsed
}

export function widgetsPlugin(options: WidgetOptions = {}) {
    const databaseUrl = options.databaseUrl
    const now = options.now ?? (() => new Date())
    const siteBase = options.siteBase ?? "https://grounds.ph"

    const serveShared = async (context: {
        request: Request
        set: WidgetSet
        build: (client: Client, at: Date) => Promise<Record<string, unknown>>
    }): Promise<Response> => {
        const at = now()
        const payload = await withWidgetClient(databaseUrl, (client) =>
            context.build(client, at),
        )
        return sendWidgetPayload(context, payload, "public")
    }

    const servePersonal = async (
        context: {
            request: Request
            set: WidgetSet
            viewer?: { id?: string } | null
        },
        kind: "home" | "journey" | "activity" | "nearby",
        snapshotKind: WidgetSnapshotKind | null,
        compute: (
            client: Client,
            userId: string,
            at: Date,
        ) => Promise<SnapshotComputation>,
    ): Promise<Response> => {
        const userId = context.viewer?.id
        if (!userId) throw new ApiError("unauthenticated")
        const at = now()
        const payload = await withWidgetClient(databaseUrl, async (client) => {
            if (!snapshotKind) {
                return (await compute(client, userId, at)).payload
            }
            return computeWithSnapshot(client, {
                userId,
                kind: snapshotKind,
                now: at,
                compute: () => compute(client, userId, at),
            })
        })
        return sendWidgetPayload(context, payload, "private")
    }

    const buildHome = async (
        client: Client,
        userId: string,
        at: Date,
    ): Promise<SnapshotComputation> => {
        const activity = await loadRecentActivity(client, userId, at)
        return {
            payload: await computeHomeWidgetPayload(client, { now: at, activity }),
            guard: activityGuard(activity),
        }
    }

    const buildActivity = async (
        client: Client,
        userId: string,
        at: Date,
    ): Promise<SnapshotComputation> => {
        const activity = await loadRecentActivity(client, userId, at)
        return {
            payload: buildActivityPayload({ now: at, activity }),
            guard: activityGuard(activity),
        }
    }

    const buildJourney = async (
        client: Client,
        userId: string,
        at: Date,
    ): Promise<SnapshotComputation> => {
        const summary = await loadJourney(client, userId, at)
        return { payload: buildJourneyPayload({ now: at, summary }) }
    }

    const buildNearby = async (
        client: Client,
        _userId: string,
        _at: Date,
        lat: number,
        lng: number,
    ): Promise<SnapshotComputation> => {
        const nearby = await loadNearbyCafes(client, lat, lng)
        return { payload: buildNearbyPayload({ nearby }) }
    }

    const buildDaily = async (
        client: Client,
        at: Date,
        days: number,
    ): Promise<Record<string, unknown>> => {
        const daily = await loadDailyRecommendations(client, at, days)
        const slugs = daily
            .map((item) => item.cafe?.slug)
            .filter((slug): slug is string => typeof slug === "string")
        const cafeImages = await loadSizedCafeImages(client, slugs)
        return buildDailyPayload({ daily, cafeImages })
    }

    const buildBlogs = async (
        client: Client,
    ): Promise<Record<string, unknown>> => {
        const posts = await loadRecentBlogs(client, siteBase)
        return buildBlogsPayload({ posts })
    }

    const buildLeaderboard = async (
        client: Client,
        at: Date,
    ): Promise<Record<string, unknown>> => {
        const leaderboard = await loadLeaderboard(client, at)
        return buildPublicLeaderboardPayload({
            leaderboard,
            month: currentMonthKey(at),
        })
    }

    const buildPublicHome = async (
        client: Client,
        at: Date,
    ): Promise<Record<string, unknown>> => {
        const dailyList = await loadDailyRecommendations(client, at, 1)
        const daily = dailyList[0] ?? null
        const leaderboard = await loadLeaderboard(client, at)
        const cafeImages = await loadSizedCafeImages(
            client,
            daily?.cafe ? [daily.cafe.slug] : [],
        )
        return buildPublicHomePayload({
            daily,
            leaderboard,
            month: currentMonthKey(at),
            cafeImages,
        })
    }

    return new Elysia({ name: "grounds-widgets" })
        .get(
            "/v1/widgets/home",
            (context: any) =>
                servePersonal(context, "home", "home", buildHome),
            {
                response: { 200: homeResponseSchema },
                auth: "session",
                detail: {
                    tags: ["widgets"],
                    summary: "Home-screen widget bundle",
                },
            },
        )
        .get(
            "/v1/widgets/journey",
            (context: any) =>
                servePersonal(context, "journey", "journey", buildJourney),
            {
                response: { 200: journeyResponseSchema },
                auth: "session",
                detail: {
                    tags: ["widgets"],
                    summary: "Cafe journey widget bundle",
                },
            },
        )
        .get(
            "/v1/widgets/blogs",
            (context: any) =>
                serveShared({ ...context, build: buildBlogs }),
            {
                response: { 200: blogsResponseSchema },
                auth: "public",
                detail: {
                    tags: ["widgets"],
                    summary: "Recent blog posts widget bundle",
                },
            },
        )
        .get(
            "/v1/widgets/activity",
            (context: any) =>
                servePersonal(context, "activity", "activity", buildActivity),
            {
                response: { 200: activityResponseSchema },
                auth: "session",
                detail: {
                    tags: ["widgets"],
                    summary: "Recent social activity widget bundle",
                },
            },
        )
        .get(
            "/v1/widgets/daily",
            async (context: any) => {
                const days = parseDays(context.query)
                return serveShared({
                    ...context,
                    build: (client, at) => buildDaily(client, at, days),
                })
            },
            {
                query: daysQuerySchema,
                response: { 200: dailyResponseSchema },
                auth: "public",
                detail: {
                    tags: ["widgets"],
                    summary: "Multi-day daily recommendation timeline",
                },
            },
        )
        .get(
            "/v1/widgets/nearby",
            async (context: any) => {
                const lat = Number(context.query?.lat)
                const lng = Number(context.query?.lng)
                return servePersonal(context, "nearby", null, (client, userId, at) =>
                    buildNearby(client, userId, at, lat, lng),
                )
            },
            {
                query: nearbyQuerySchema,
                response: { 200: nearbyResponseSchema },
                auth: "session",
                detail: {
                    tags: ["widgets"],
                    summary: "Nearest public cafes widget bundle",
                },
            },
        )
        .get(
            "/v1/widgets/public/daily",
            async (context: any) => {
                const days = parseDays(context.query)
                return serveShared({
                    ...context,
                    build: (client, at) => buildDaily(client, at, days),
                })
            },
            {
                query: daysQuerySchema,
                response: { 200: dailyResponseSchema },
                auth: "public",
                detail: {
                    tags: ["widgets"],
                    summary: "Shared daily recommendation timeline",
                },
            },
        )
        .get(
            "/v1/widgets/public/leaderboard",
            (context: any) =>
                serveShared({ ...context, build: buildLeaderboard }),
            {
                response: { 200: publicLeaderboardResponseSchema },
                auth: "public",
                detail: {
                    tags: ["widgets"],
                    summary: "Shared top-three cafe leaderboard",
                },
            },
        )
        .get(
            "/v1/widgets/public/home",
            (context: any) =>
                serveShared({ ...context, build: buildPublicHome }),
            {
                response: { 200: publicHomeResponseSchema },
                auth: "public",
                detail: {
                    tags: ["widgets"],
                    summary: "Shared daily recommendation and leaderboard",
                },
            },
        )
        .get(
            "/v1/widgets/public/blogs",
            (context: any) =>
                serveShared({ ...context, build: buildBlogs }),
            {
                response: { 200: blogsResponseSchema },
                auth: "public",
                detail: {
                    tags: ["widgets"],
                    summary: "Shared recent blog posts",
                },
            },
        )
}
