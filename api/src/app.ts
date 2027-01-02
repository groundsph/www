import { Elysia, t } from "elysia"
import { withPgConnection } from "./pg"
import {
    registerAccountRoutes,
    type AccountOptions,
} from "./account"
import {
    ApiError,
    contractPlugin,
    getRequestServerTime,
    listErrorCodes,
    type ContractOptions,
} from "./contract"
import { blogPlugin } from "./blog"
import { submissionsPlugin, type SubmissionsOptions } from "./submissions"
import {
    discountsPlugin,
    ownerDiscountsPlugin,
    type DiscountsOptions,
} from "./discounts"
import { inboundRoutes } from "./inbound/buymeacoffee"
import { mediaPlugin, type MediaOptions } from "./media"
import { inventoryPlugin } from "./inventory"
import {
    manageBadgesPlugin,
    manageFeaturedPlugin,
    manageUsersPlugin,
} from "./manage"
import { manageCafesPlugin } from "./manage/cafes"
import { manageModerationPlugin } from "./manage/moderation"
import { manageReviewPlugin } from "./manage/review"
import { menuPlugin, type MenuOptions } from "./menu"
import { buildOpenApiDocument } from "./openapi"
import { registerPublicProfiles, type PublicProfileRouteRegistrar } from "./profiles"
import {
    ownerVerificationPlugin,
    type ProofStorage,
} from "./owner-verification"
import {
    manageSystemPlugin,
    type ManageSystemOptions,
    type HousekeepingStorage,
} from "./manage/system"
import {
    recordClientError,
    type ClientErrorInput,
} from "./platform/client-errors"
import {
    loadPlatformConfig,
    type PlatformConfig,
    type PlatformOptions,
} from "./platform/config"
import {
    collectDeprecations,
    type RouteRecord,
} from "./platform/deprecations"
import { readFlagsForClient } from "./platform/flags"
import { resolveSharedLink, shortenSharedLink } from "./platform/links"
import { buildStatusReport } from "./platform/status"
import {
    API_VERSION,
    apiPath,
    buildMetaResponse,
    readClientVersion,
    versioningPlugin,
} from "./platform"
import {
    entitlementRoutes,
    type EntitlementPluginOptions,
} from "./entitlements"
import { rateLimitPlugin, type RateLimitPluginOptions } from "./rate-limit"
import { manageBlogPlugin } from "./manage/blog"
import { manageEventsPlugin } from "./manage/events"
import { registerCommunityEvents } from "./community"
import { registerCommunityCuration } from "./community/curation"
import { registerSearchRoutes } from "./search"
import { registerExploreRoutes, type ExploreOptions } from "./explore"
import { cafeOwnerPlugin, cafesPlugin } from "./cafes"
import { createToolsHandlers } from "./tools"
import { syncPlugin, type SyncPluginOptions } from "./sync"
import { widgetsPlugin, type WidgetOptions } from "./widgets"
import {
    AUTH_MOUNT_PATH,
    authGuardPlugin,
    handleAuthRequest,
    type IdentityOptions,
} from "./identity"
import { registerProviderSignIn } from "./identity/provider-sign-in"
import { registerMeRoutes } from "./me"
import { visitsPlugin, type VisitsOptions } from "./visits"
import { aiPlugin, type AiOptions } from "./ai"
import { reviewsPlugin } from "./reviews"
import { sitemapPlugin } from "./sitemap"

export const READINESS_TIMEOUT_MS = 2000

async function databaseIsReachable(databaseUrl?: string): Promise<boolean> {
    const connectionString = databaseUrl ?? process.env.DATABASE_URL
    if (!connectionString) return false

    try {
        await withPgConnection(
            {
                connectionString,
                connectionTimeoutMillis: READINESS_TIMEOUT_MS,
                query_timeout: READINESS_TIMEOUT_MS,
            },
            async (client) => {
                await client.query("SELECT 1")
            },
        )
        return true
    } catch {
        return false
    }
}

const clientErrorBodySchema = t.Object({
    kind: t.Optional(t.Union([t.Literal("crash"), t.Literal("non_fatal")])),
    message: t.String({ minLength: 1, maxLength: 4000 }),
    stack: t.Optional(t.String({ maxLength: 16000 })),
    platform: t.Optional(t.String({ maxLength: 64 })),
    app_version: t.Optional(t.String({ maxLength: 64 })),
    os_version: t.Optional(t.String({ maxLength: 128 })),
    device_id: t.Optional(t.String({ maxLength: 128 })),
    occurred_at: t.Optional(t.String({ maxLength: 64 })),
    context: t.Optional(t.Record(t.String(), t.Any())),
})

const linkResolveQuerySchema = t.Object({
    url: t.String({ minLength: 1, maxLength: 2048 }),
})

const linkShortenBodySchema = t.Object({
    url: t.String({ minLength: 1, maxLength: 2048 }),
})

const errorCodeListSchema = t.Object({
    errors: t.Array(
        t.Object({
            code: t.String(),
            status: t.Number(),
            retryable: t.Boolean(),
            message: t.String(),
        }),
    ),
})

const metaSchema = t.Object({
    server_time: t.String(),
    api_version: t.String(),
    min_app_version: t.String(),
    latest_app_version: t.String(),
    min_client_version: t.String(),
    latest_client_version: t.String(),
    update_required: t.Boolean(),
    maintenance: t.Boolean(),
    flags: t.Record(t.String(), t.Any()),
    limits: t.Object({
        upload_bytes: t.Number(),
        page_size: t.Number(),
        presence_per_day: t.Number(),
    }),
    timezone: t.String(),
    tz: t.String(),
    api_base: t.String(),
    cdn_base: t.String(),
    heartbeat_seconds: t.Number(),
})

const deprecationListSchema = t.Object({
    deprecations: t.Array(
        t.Object({
            id: t.String(),
            endpoint: t.String(),
            path: t.String(),
            method: t.String(),
            deprecated_at: t.String(),
            sunset_at: t.String(),
            sunset: t.String(),
            replacement: t.Union([t.String(), t.Null()]),
            message: t.Optional(t.String()),
            description: t.String(),
        }),
    ),
})

const versionSchema = t.Object({
    api_version: t.String(),
    min_app_version: t.String(),
    latest_app_version: t.String(),
})

const healthSchema = t.Object({
    status: t.String(),
})

const statusSchema = t.Object({
    status: t.Union([
        t.Literal("operational"),
        t.Literal("degraded"),
        t.Literal("maintenance"),
    ]),
    degraded: t.Boolean(),
    components: t.Object({
        database: t.Object({
            status: t.Union([t.Literal("ok"), t.Literal("unavailable")]),
            latency_ms: t.Union([t.Number(), t.Null()]),
        }),
    }),
    maintenance: t.Object({
        active: t.Boolean(),
        message: t.Union([t.String(), t.Null()]),
    }),
    server_time: t.String(),
})

const toolCafeSearchItemSchema = t.Object({
    slug: t.String(),
    name: t.String(),
    city: t.String(),
    rating: t.Union([t.Number(), t.Null()]),
    price: t.String(),
    open_now: t.Boolean(),
    tags: t.Array(t.String()),
    url: t.String(),
})

const toolCafeSearchSchema = t.Array(toolCafeSearchItemSchema)

const toolCafeSummarySchema = t.Object({
    slug: t.String(),
    name: t.String(),
    city: t.String(),
    prov: t.String(),
    addr: t.String(),
    desc: t.Optional(t.String()),
    lat: t.Optional(t.Union([t.Number(), t.Null()])),
    lng: t.Optional(t.Union([t.Number(), t.Null()])),
    price: t.String(),
    rating: t.Union([t.Number(), t.Null()]),
    reviews: t.Number(),
    open_now: t.Boolean(),
    tags: t.Optional(t.Array(t.String())),
    brew: t.Optional(t.Array(t.String())),
    url: t.String(),
})

const toolMenuSearchItemSchema = t.Object({
    cafe_slug: t.String(),
    item: t.String(),
    price: t.Number(),
    url: t.String(),
})

const toolMenuSearchSchema = t.Array(toolMenuSearchItemSchema)

const toolNearbyItemSchema = t.Object({
    slug: t.String(),
    name: t.String(),
    distance_m: t.Number(),
    url: t.String(),
})

const toolNearbySchema = t.Array(toolNearbyItemSchema)

const toolBlogSearchItemSchema = t.Object({
    slug: t.String(),
    title: t.String(),
    excerpt: t.Union([t.String(), t.Null()]),
    published_at: t.Union([t.String(), t.Null()]),
    url: t.String(),
})

const toolBlogSearchSchema = t.Array(toolBlogSearchItemSchema)

const toolNullableString = t.Union([t.String(), t.Null()])
const toolNullableNumber = t.Union([t.Number(), t.Null()])

const toolCafeMenuSchema = t.Object({
    slug: t.String(),
    name: t.String(),
    category: toolNullableString,
    items: t.Array(
        t.Object({
            name: t.String(),
            category: t.String(),
            price: t.Number(),
            description: toolNullableString,
            is_signature: t.Boolean(),
        }),
    ),
    truncated: t.Boolean(),
})

const toolCafeReviewAuthorSchema = t.Object({
    display_name: t.String(),
    username: t.String(),
})

const toolCafeReviewsSchema = t.Object({
    slug: t.String(),
    name: t.String(),
    average_rating: toolNullableNumber,
    total_reviews: t.Number(),
    reviews: t.Array(
        t.Object({
            id: t.String(),
            rating: t.Number(),
            comment: t.String(),
            created_at: t.String(),
            verified_visit: t.Boolean(),
            likes: t.Number(),
            author: t.Union([toolCafeReviewAuthorSchema, t.Null()]),
        }),
    ),
    truncated: t.Boolean(),
})

const toolCafeHoursSchema = t.Object({
    slug: t.String(),
    name: t.String(),
    schedule: t.Object({
        mon: t.String(),
        tue: t.String(),
        wed: t.String(),
        thu: t.String(),
        fri: t.String(),
        sat: t.String(),
        sun: t.String(),
    }),
    open_now: t.Boolean(),
    timezone: t.String(),
})

const toolEventSchema = t.Array(
    t.Object({
        id: t.String(),
        title: t.String(),
        description: toolNullableString,
        start_date: t.String(),
        end_date: toolNullableString,
        location_name: toolNullableString,
        city: toolNullableString,
        province: toolNullableString,
        ticket_link: toolNullableString,
        is_national: t.Boolean(),
        cafe_slug: toolNullableString,
    }),
)

const toolHiddenGemsSchema = t.Array(
    t.Object({
        slug: t.String(),
        name: t.String(),
        city: t.String(),
        province: t.String(),
        rating: toolNullableNumber,
        reviews: t.Number(),
        finding_hint: t.Optional(t.String()),
        url: t.String(),
    }),
)

const toolFeatureSearchSchema = t.Array(toolCafeSearchItemSchema)

const toolTopRatedSchema = t.Array(
    t.Object({
        slug: t.String(),
        name: t.String(),
        city: t.String(),
        rating: toolNullableNumber,
        reviews: t.Number(),
        price: t.String(),
        open_now: t.Boolean(),
        url: t.String(),
    }),
)

const toolCitiesSchema = t.Array(
    t.Object({
        city: t.String(),
        province: t.String(),
        count: t.Number(),
    }),
)

const toolCafeStatsSchema = t.Object({
    scope: t.String(),
    city: toolNullableString,
    total_cafes: t.Number(),
    total_cities: t.Number(),
    average_rating: toolNullableNumber,
    cafes_with_wifi: t.Number(),
    cafes_with_aircon: t.Number(),
    cafes_pet_friendly: t.Number(),
    cafes_work_friendly: t.Number(),
    hidden_gems: t.Number(),
    verified_cafes: t.Number(),
})

const toolCafeCompareViewSchema = t.Union([
    t.Object({
        slug: t.String(),
        name: t.String(),
        city: t.String(),
        prov: t.String(),
        addr: t.String(),
        desc: t.Optional(t.String()),
        price: t.String(),
        style: toolNullableString,
        rating: toolNullableNumber,
        reviews: t.Number(),
        open_now: t.Boolean(),
        amenities: t.Array(t.String()),
        url: t.String(),
    }),
    t.Null(),
])

const toolCompareCafesSchema = t.Object({
    cafe_a: toolCafeCompareViewSchema,
    cafe_b: toolCafeCompareViewSchema,
})

const toolCompareMenuSchema = t.Object({
    items: t.Array(
        t.Object({
            id: t.String(),
            cafe_slug: t.String(),
            cafe_name: t.String(),
            name: t.String(),
            category: t.String(),
            price: t.Number(),
            description: toolNullableString,
            is_signature: t.Boolean(),
            url: t.String(),
        }),
    ),
    price_range: t.Union([
        t.Object({
            min: t.Number(),
            max: t.Number(),
        }),
        t.Null(),
    ]),
    avg_price: toolNullableNumber,
})

const toolGroundsInfoSchema = t.Object({
    platform: t.String(),
    url: t.String(),
    description: t.String(),
    features: t.Array(
        t.Object({
            name: t.String(),
            description: t.String(),
        }),
    ),
    how_to: t.Array(
        t.Object({
            action: t.String(),
            steps: t.Array(t.String()),
        }),
    ),
    notes: t.Array(t.String()),
})

const flagsSchema = t.Object({
    flags: t.Record(t.String(), t.Boolean()),
    build: t.Object({
        app_version: t.Union([t.String(), t.Null()]),
        platform: t.Union([t.String(), t.Null()]),
    }),
    server_time: t.String(),
})

const clientErrorAcceptedSchema = t.Object({
    accepted: t.Boolean(),
    report_id: t.String(),
})

const linkResolveResponseSchema = t.Object({
    type: t.String(),
    slug: t.Optional(t.String()),
    id: t.Optional(t.String()),
    params: t.Record(t.String(), t.String()),
})

const linkShortenResponseSchema = t.Object({
    short_url: t.String(),
    code: t.String(),
    target: linkResolveResponseSchema,
})

const openApiDocumentSchema = t.Any()

export type CreateAppOptions = ContractOptions &
    MediaOptions &
    MenuOptions &
    PlatformOptions & {
        databaseUrl?: string
        identity?: IdentityOptions
        account?: AccountOptions
        platform?: PlatformConfig
        rateLimit?: RateLimitPluginOptions
        menu?: MenuOptions
        system?: ManageSystemOptions
        discounts?: DiscountsOptions
        explore?: ExploreOptions
        sync?: SyncPluginOptions
        widgets?: WidgetOptions
        proofStorage?: ProofStorage
        entitlements?: EntitlementPluginOptions
        visits?: VisitsOptions
        ai?: AiOptions
        submissions?: SubmissionsOptions
    }

export function createApp(options: CreateAppOptions = {}) {
    const platform = options.platform ?? loadPlatformConfig(process.env, options)
    const allowedOrigins = options.allowedOrigins
        ? [...options.allowedOrigins]
        : undefined
    const runtimeFlagOverrides = new Map<string, boolean>()
    const injectedSystemStorage =
        options.system?.storage ??
        (options.storage &&
        typeof (options.storage as { list?: unknown }).list === "function"
            ? (options.storage as unknown as HousekeepingStorage)
            : undefined)
    const app = new Elysia({ systemRouter: false })
        .use(contractPlugin(options))
        .use(versioningPlugin(platform))
        .use(
            authGuardPlugin({
                ...options.identity,
                resolveSession: options.identity?.resolveSession ?? options.resolveSession,
                allowedOrigins,
                authMountPath: AUTH_MOUNT_PATH,
            }),
        )
        .use(
            mediaPlugin({
                resolveSession: options.resolveSession,
                storage: options.storage,
            })
        )
        .use(
            ownerVerificationPlugin({
                storage:
                    options.proofStorage ??
                    (options.storage as unknown as ProofStorage | undefined),
            }),
        )
        .use(rateLimitPlugin(options.rateLimit))
        .use(inventoryPlugin())
        .use(discountsPlugin(options.discounts))
        .use(ownerDiscountsPlugin())
        .use(
            syncPlugin({
                databaseUrl: options.databaseUrl,
                platform,
                resolveSession:
                    options.identity?.resolveSession ?? options.resolveSession,
                ...options.sync,
            }),
        )
        .use(
            widgetsPlugin({
                databaseUrl: options.databaseUrl,
                ...options.widgets,
            }),
        )
        .use(manageUsersPlugin())
        .use(manageCafesPlugin())
        .use(inboundRoutes)
        .use(
            entitlementRoutes({
                ...options.entitlements,
                databaseUrl: options.databaseUrl,
            }),
        )
        .use(blogPlugin())
        .use(visitsPlugin(options.visits))
        .use(submissionsPlugin(options.submissions))
        .use(manageBadgesPlugin())
        .use(manageFeaturedPlugin())
        .use(manageModerationPlugin())
        .use(manageReviewPlugin())
        .use(manageEventsPlugin())
        .use(manageBlogPlugin())
        .use(
            manageSystemPlugin({
                ...options.system,
                storage: injectedSystemStorage,
                onFlagChanged: (key, enabled) => {
                    runtimeFlagOverrides.set(key, enabled)
                    options.system?.onFlagChanged?.(key, enabled)
                },
            }),
        )
        .use(
            menuPlugin({
                ...options.menu,
                storage: options.menu?.storage ?? options.storage,
                extractMenuItems: options.menu?.extractMenuItems ?? options.extractMenuItems,
            }),
        )
        .use(
            aiPlugin({
                ...options.ai,
                databaseUrl: options.ai?.databaseUrl ?? options.databaseUrl,
                storage: options.ai?.storage ?? options.storage,
                extractMenuItems:
                    options.ai?.extractMenuItems ??
                    options.menu?.extractMenuItems ??
                    options.extractMenuItems,
            }),
        )

    app.use(cafesPlugin())
    app.use(cafeOwnerPlugin({ storage: options.storage }))
    app.use(reviewsPlugin({ storage: options.storage }))
    app.use(sitemapPlugin())

    registerExploreRoutes(app, options.explore)

    registerPublicProfiles(app as unknown as PublicProfileRouteRegistrar)
    app.mount(AUTH_MOUNT_PATH, (request) => handleAuthRequest(request))

    const tools = createToolsHandlers({
        databaseUrl: options.databaseUrl ?? process.env.DATABASE_URL,
    })
    app.get("/v1/tools/search/cafes", tools.searchCafes, {
        response: { 200: toolCafeSearchSchema },
        auth: "public",
        detail: {
            tags: ["tools"],
            summary: "Compact cafe search for on-device grounding",
        },
    })
    app.get("/v1/tools/cafes/:slug", tools.getCafeSummary, {
        response: { 200: toolCafeSummarySchema },
        auth: "public",
        detail: {
            tags: ["tools"],
            summary: "Compact cafe summary for on-device grounding",
        },
    })
    app.get("/v1/tools/menu/search", tools.searchMenuItems, {
        response: { 200: toolMenuSearchSchema },
        auth: "public",
        detail: {
            tags: ["tools"],
            summary: "Compact cross-cafe menu item search",
        },
    })
    app.get("/v1/tools/nearby", tools.findNearbyCafes, {
        response: { 200: toolNearbySchema },
        auth: "public",
        detail: {
            tags: ["tools"],
            summary: "Nearest public cafes with distances for grounding",
        },
    })
    app.get("/v1/tools/blogs/search", tools.searchBlogs, {
        response: { 200: toolBlogSearchSchema },
        auth: "public",
        detail: {
            tags: ["tools"],
            summary: "Compact published blog search for grounding",
        },
    })
    app.get("/v1/tools/cafes/:slug/menu", tools.getCafeMenu, {
        response: { 200: toolCafeMenuSchema },
        auth: "public",
        detail: {
            tags: ["tools"],
            summary: "Compact public cafe menu for grounding",
        },
    })
    app.get("/v1/tools/cafes/:slug/reviews", tools.getCafeReviews, {
        response: { 200: toolCafeReviewsSchema },
        auth: "public",
        detail: {
            tags: ["tools"],
            summary: "Compact public cafe reviews summary for grounding",
        },
    })
    app.get("/v1/tools/cafes/:slug/hours", tools.getCafeHours, {
        response: { 200: toolCafeHoursSchema },
        auth: "public",
        detail: {
            tags: ["tools"],
            summary: "Compact weekly cafe hours and open status for grounding",
        },
    })
    app.get("/v1/tools/events", tools.listUpcomingEvents, {
        response: { 200: toolEventSchema },
        auth: "public",
        detail: {
            tags: ["tools"],
            summary: "Upcoming public coffee events for grounding",
        },
    })
    app.get("/v1/tools/hidden-gems", tools.findHiddenGems, {
        response: { 200: toolHiddenGemsSchema },
        auth: "public",
        detail: {
            tags: ["tools"],
            summary: "Curated hidden-gem cafes for grounding",
        },
    })
    app.get("/v1/tools/search/features", tools.searchCafesWithFeatures, {
        response: { 200: toolFeatureSearchSchema },
        auth: "public",
        detail: {
            tags: ["tools"],
            summary: "Structured amenity, price, and style cafe search",
        },
    })
    app.get("/v1/tools/top-rated", tools.getTopRated, {
        response: { 200: toolTopRatedSchema },
        auth: "public",
        detail: {
            tags: ["tools"],
            summary: "Top rated public cafes in a city",
        },
    })
    app.get("/v1/tools/cities", tools.listCities, {
        response: { 200: toolCitiesSchema },
        auth: "public",
        detail: {
            tags: ["tools"],
            summary: "Public cities with cafe counts",
        },
    })
    app.get("/v1/tools/stats", tools.getCafeStats, {
        response: { 200: toolCafeStatsSchema },
        auth: "public",
        detail: {
            tags: ["tools"],
            summary: "Aggregate public cafe statistics",
        },
    })
    app.get("/v1/tools/compare/cafes", tools.compareCafes, {
        response: { 200: toolCompareCafesSchema },
        auth: "public",
        detail: {
            tags: ["tools"],
            summary: "Side-by-side compact comparison of two public cafes",
        },
    })
    app.get("/v1/tools/compare/menu", tools.compareMenuItems, {
        response: { 200: toolCompareMenuSchema },
        auth: "public",
        detail: {
            tags: ["tools"],
            summary: "Side-by-side comparison of two to four menu items",
        },
    })
    app.get("/v1/tools/grounds-info", tools.getGroundsInfo, {
        response: { 200: toolGroundsInfoSchema },
        auth: "public",
        detail: {
            tags: ["tools"],
            summary: "Static GroundsPH platform information document",
        },
    })

    const health = () => ({ status: "ok" })
    const ready = async ({ set }: { set: { status?: number | string } }) => {
        if (!(await databaseIsReachable(options.databaseUrl))) {
            set.status = 503
            return { status: "unavailable" }
        }
        return { status: "ready" }
    }
    const meta = ({ request, set }: { request: Request; set: { headers: Record<string, unknown> } }) => {
        // Meta is public connectivity metadata even when the caller carries a
        // session; keep it cacheable under the authenticated response default.
        set.headers["cache-control"] = "public, max-age=0, must-revalidate"
        const flags =
            runtimeFlagOverrides.size === 0
                ? undefined
                : {
                      ...platform.flags,
                      ...Object.fromEntries(runtimeFlagOverrides),
                  }
        return buildMetaResponse(platform, {
            serverTime: getRequestServerTime(request),
            clientVersion: readClientVersion(request.headers),
            flags,
        })
    }
    const deprecations = () => ({
        deprecations: collectDeprecations(
            app.routes as unknown as RouteRecord[],
            platform.deprecations,
        ),
    })
    const version = () => ({
        api_version: platform.apiVersion || API_VERSION,
        min_app_version: platform.minAppVersion,
        latest_app_version: platform.latestAppVersion,
    })

    app.get("/healthz", health, {
        response: { 200: healthSchema },
        auth: "public",
    })
    app.get("/readyz", ready, {
        response: { 200: healthSchema, 503: healthSchema },
        auth: "public",
    })
    app.get(apiPath("/platform/health"), health, {
        response: { 200: healthSchema },
        auth: "public",
        detail: {
            tags: ["platform"],
            summary: "Liveness check",
        },
    })
    app.get(apiPath("/platform/readyz"), ready, {
        response: { 200: healthSchema, 503: healthSchema },
        auth: "public",
        detail: {
            tags: ["platform"],
            summary: "Readiness check",
        },
    })
    app.get(apiPath("/platform/meta"), meta, {
        response: { 200: metaSchema },
        auth: "public",
        detail: {
            tags: ["platform"],
            summary: "API metadata and connectivity probe",
        },
    })
    app.get(apiPath("/platform/version"), version, {
        response: { 200: versionSchema },
        auth: "public",
        detail: {
            tags: ["platform"],
            summary: "Current API version and supported client versions",
        },
    })
    app.get(
        apiPath("/platform/status"),
        async () => buildStatusReport(options.databaseUrl, platform),
        {
            response: { 200: statusSchema },
            auth: "public",
            detail: {
                tags: ["platform"],
                summary: "Platform status report",
            },
        },
    )
    app.get(apiPath("/platform/flags"), async ({ request, set }) => {
        const appVersion = readClientVersion(request.headers)
        const platformHeader =
            request.headers.get("x-platform") ??
            request.headers.get("x-client-platform")
        const deviceId = request.headers.get("x-device-id")
        const flags = await readFlagsForClient(options.databaseUrl, {
            appVersion,
            platform: platformHeader?.trim().toLowerCase() || null,
            deviceId: deviceId?.trim() || null,
        })
        set.headers["cache-control"] = "public, max-age=60"
        const vary = set.headers.vary
            ? `${String(set.headers.vary)}, X-App-Version, X-Platform`
            : "X-App-Version, X-Platform"
        set.headers.vary = vary
        return {
            flags,
            build: {
                app_version: appVersion,
                platform: platformHeader?.trim().toLowerCase() || null,
            },
            server_time: new Date().toISOString(),
        }
    }, {
        response: { 200: flagsSchema },
        auth: "public",
        detail: {
            tags: ["platform"],
            summary: "Feature flags for the calling client build",
        },
    })
    app.post(
        apiPath("/platform/client-errors"),
        async ({ request, body, set }) => {
            const input = body as ClientErrorInput
            if (
                input.occurred_at !== undefined &&
                Number.isNaN(Date.parse(input.occurred_at))
            ) {
                throw new ApiError("validation_failed", {
                    details: {
                        issues: [
                            {
                                path: "occurred_at",
                                message: "Invalid date-time.",
                            },
                        ],
                    },
                })
            }
            const { reportId, rate } = await recordClientError(
                options.databaseUrl,
                platform,
                input,
                request,
            )
            const rateHeaders = {
                "ratelimit-limit": String(rate.limit),
                "ratelimit-remaining": String(rate.remaining),
                "ratelimit-reset": String(rate.resetSeconds),
            }
            if (rate.exceeded) {
                throw new ApiError("rate_limited", {
                    retryAfterSeconds: rate.resetSeconds,
                    headers: rateHeaders,
                })
            }
            for (const [key, value] of Object.entries(rateHeaders)) {
                set.headers[key] = value
            }
            set.status = 202
            return { accepted: true, report_id: reportId }
        },
        {
            body: clientErrorBodySchema,
            response: { 202: clientErrorAcceptedSchema },
            auth: "public",
            detail: {
                tags: ["platform"],
                summary: "Report a client crash or non-fatal error",
            },
        },
    )
    app.get(
        apiPath("/platform/links/resolve"),
        ({ query, set }) => {
            set.headers["cache-control"] = "public, max-age=300"
            return resolveSharedLink(query.url)
        },
        {
            query: linkResolveQuerySchema,
            response: { 200: linkResolveResponseSchema },
            auth: "public",
            detail: {
                tags: ["platform"],
                summary: "Resolve a shared grounds.ph link to a structured target",
            },
        },
    )
    app.post(
        apiPath("/platform/links"),
        ({ body, viewer }) => {
            if (!viewer) throw new ApiError("unauthenticated")
            const shortened = shortenSharedLink(body.url)
            return {
                short_url: shortened.shortUrl,
                code: shortened.code,
                target: shortened.target,
            }
        },
        {
            body: linkShortenBodySchema,
            response: { 200: linkShortenResponseSchema },
            auth: "session",
            detail: {
                tags: ["platform"],
                summary: "Shorten a grounds.ph link for the share sheet",
            },
        },
    )
    app.get(apiPath("/platform/deprecations"), deprecations, {
        response: { 200: deprecationListSchema },
        auth: "public",
        detail: {
            tags: ["platform"],
            summary: "Machine-readable deprecation list",
        },
    })
    app.get(apiPath("/errors"), () => ({ errors: listErrorCodes() }), {
        response: { 200: errorCodeListSchema },
        auth: "public",
        detail: {
            tags: ["platform"],
            summary: "Published error codes",
        },
    })
    app.get(
        apiPath("/platform/openapi.json"),
        ({ set }) => {
            set.headers["cache-control"] = "private, no-store"
            return buildOpenApiDocument(app)
        },
        {
            response: { 200: openApiDocumentSchema },
            auth: { role: "admin" },
            detail: {
                tags: ["platform"],
                summary: "OpenAPI 3.1 document (admin only)",
            },
        },
    )

    registerMeRoutes(app, options.entitlements)

    registerCommunityEvents(app)

    registerSearchRoutes(app)

    registerProviderSignIn(app, { apiBase: platform.apiBase })

    registerCommunityCuration(app)

    registerAccountRoutes(app, {
        ...options.account,
        databaseUrl: options.account?.databaseUrl ?? options.databaseUrl,
    })

    return app
}

export const app = createApp()
