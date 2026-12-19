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
import { inboundRoutes } from "./inbound/kofi"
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
import { registerMeRoutes } from "./me"
import { visitsPlugin, type VisitsOptions } from "./visits"
import { aiPlugin, type AiOptions } from "./ai"
import { reviewsPlugin } from "./reviews"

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
    url: t.String(),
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
    app.get(apiPath("/health"), health, {
        response: { 200: healthSchema },
        auth: "public",
        detail: {
            tags: ["platform"],
            summary: "Liveness check",
        },
    })
    app.get(apiPath("/readyz"), ready, {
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
    app.get(apiPath("/meta"), meta, {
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
    app.get(apiPath("/version"), version, {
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
                url: shortened.shortUrl,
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
    app.get(apiPath("/meta/deprecations"), deprecations, {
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

    registerMeRoutes(app)

    registerCommunityEvents(app)

    registerSearchRoutes(app)

    registerCommunityCuration(app, {
        resolveSession: options.identity?.resolveSession ?? options.resolveSession,
    })

    registerAccountRoutes(app, {
        ...options.account,
        databaseUrl: options.account?.databaseUrl ?? options.databaseUrl,
    })

    return app
}

export const app = createApp()
