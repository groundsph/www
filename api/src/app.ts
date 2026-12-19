import { Elysia, t } from "elysia"
import { Client } from "pg"
import {
    ApiError,
    contractPlugin,
    getRequestServerTime,
    listErrorCodes,
    type ContractOptions,
} from "./contract"
import { inboundRoutes } from "./inbound/kofi"
import { mediaPlugin, type MediaOptions } from "./media"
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
import { resolveSharedLink } from "./platform/links"
import { buildStatusReport } from "./platform/status"
import {
    API_VERSION,
    apiPath,
    buildMetaResponse,
    readClientVersion,
    versioningPlugin,
} from "./platform"
import { rateLimitPlugin, type RateLimitPluginOptions } from "./rate-limit"
import {
    AUTH_MOUNT_PATH,
    authGuardPlugin,
    handleAuthRequest,
    type IdentityOptions,
} from "./identity"

export const READINESS_TIMEOUT_MS = 2000

async function databaseIsReachable(databaseUrl?: string): Promise<boolean> {
    const connectionString = databaseUrl ?? process.env.DATABASE_URL
    if (!connectionString) return false

    const client = new Client({
        connectionString,
        connectionTimeoutMillis: READINESS_TIMEOUT_MS,
        query_timeout: READINESS_TIMEOUT_MS,
    })
    try {
        await client.connect()
        await client.query("SELECT 1")
        return true
    } catch {
        return false
    } finally {
        await client.end().catch(() => {})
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

export type CreateAppOptions = ContractOptions &
    MediaOptions &
    PlatformOptions & {
        databaseUrl?: string
        identity?: IdentityOptions
        platform?: PlatformConfig
        rateLimit?: RateLimitPluginOptions
        system?: ManageSystemOptions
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
        .use(rateLimitPlugin(options.rateLimit))
        .use(inboundRoutes)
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

    app.mount(AUTH_MOUNT_PATH, (request) => handleAuthRequest(request))

    const health = () => ({ status: "ok" })
    const ready = async ({ set }: { set: { status?: number | string } }) => {
        if (!(await databaseIsReachable(options.databaseUrl))) {
            set.status = 503
            return { status: "unavailable" }
        }
        return { status: "ready" }
    }
    const meta = ({ request }: { request: Request }) => {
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

    app.get("/healthz", health, { auth: "public" })
    app.get("/readyz", ready, { auth: "public" })
    app.get(apiPath("/platform/health"), health, {
        auth: "public",
        detail: {
            tags: ["platform"],
            summary: "Liveness check",
        },
    })
    app.get(apiPath("/platform/readyz"), ready, {
        auth: "public",
        detail: {
            tags: ["platform"],
            summary: "Readiness check",
        },
    })
    app.get(apiPath("/health"), health, {
        auth: "public",
        detail: {
            tags: ["platform"],
            summary: "Liveness check",
        },
    })
    app.get(apiPath("/readyz"), ready, {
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
        { auth: "public" },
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
    }, { auth: "public" })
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
        { body: clientErrorBodySchema, auth: "public" },
    )
    app.get(
        apiPath("/platform/links/resolve"),
        ({ query, set }) => {
            set.headers["cache-control"] = "public, max-age=300"
            return resolveSharedLink(query.url)
        },
        { query: linkResolveQuerySchema, auth: "public" },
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

    return app
}

export const app = createApp()
