import { Elysia, t } from "elysia"
import { Client } from "pg"
import {
    ApiError,
    contractPlugin,
    listErrorCodes,
    type ContractOptions,
} from "./contract"
import { mediaPlugin, type MediaOptions } from "./media"
import {
    recordClientError,
    type ClientErrorInput,
} from "./platform/client-errors"
import {
    loadPlatformConfig,
    staticMetaFlags,
    type PlatformConfig,
} from "./platform/config"
import { listDeprecations } from "./platform/deprecations"
import { readFlagsForClient } from "./platform/flags"
import { resolveSharedLink } from "./platform/links"
import { platformPlugin } from "./platform/plugin"
import { buildStatusReport } from "./platform/status"
import {
    isVersionBelow,
    readRequestAppVersion,
} from "./platform/version"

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

export type CreateAppOptions = ContractOptions &
    MediaOptions & {
        databaseUrl?: string
        platform?: PlatformConfig
    }

export function createApp(options: CreateAppOptions = {}) {
    const app = new Elysia({ systemRouter: false })
    const platformConfig = options.platform ?? loadPlatformConfig()

    app.use(contractPlugin(options))
    app.use(
        mediaPlugin({
            resolveSession: options.resolveSession,
            storage: options.storage,
        })
    )
    app.use(platformPlugin(platformConfig))

    app.get("/healthz", () => ({ status: "ok" }))
    app.get("/readyz", async ({ set }) => {
        if (!(await databaseIsReachable(options.databaseUrl))) {
            set.status = 503
            return { status: "unavailable" }
        }
        return { status: "ready" }
    })

    app.get("/v1/platform/health", () => ({ status: "ok" }))
    app.get("/v1/platform/readyz", async ({ set }) => {
        if (!(await databaseIsReachable(options.databaseUrl))) {
            set.status = 503
            return { status: "unavailable" }
        }
        return { status: "ready" }
    })

    app.get("/v1/platform/meta", ({ request }) => {
        const requestedVersion = readRequestAppVersion(request.headers)
        return {
            server_time: new Date().toISOString(),
            api_version: platformConfig.apiVersion,
            min_app_version: platformConfig.minAppVersion,
            latest_app_version: platformConfig.latestAppVersion,
            update_required: isVersionBelow(
                requestedVersion,
                platformConfig.minAppVersion,
            ),
            maintenance: platformConfig.maintenance,
            flags: staticMetaFlags(),
            limits: platformConfig.limits,
            tz: platformConfig.timezone,
            api_base: platformConfig.apiBase,
            cdn_base: platformConfig.cdnBase,
            heartbeat_seconds: platformConfig.heartbeatSeconds,
        }
    })

    app.get("/v1/platform/status", async () =>
        buildStatusReport(options.databaseUrl, platformConfig),
    )

    app.get("/v1/platform/flags", async ({ request, set }) => {
        const appVersion = readRequestAppVersion(request.headers)
        const platform =
            request.headers.get("x-platform") ??
            request.headers.get("x-client-platform")
        const deviceId = request.headers.get("x-device-id")
        const flags = await readFlagsForClient(options.databaseUrl, {
            appVersion,
            platform: platform?.trim().toLowerCase() || null,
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
                platform: platform?.trim().toLowerCase() || null,
            },
            server_time: new Date().toISOString(),
        }
    })

    app.post(
        "/v1/platform/client-errors",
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
                platformConfig,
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
        { body: clientErrorBodySchema },
    )

    app.get(
        "/v1/platform/links/resolve",
        ({ query, set }) => {
            set.headers["cache-control"] = "public, max-age=300"
            return resolveSharedLink(query.url)
        },
        { query: linkResolveQuerySchema },
    )

    app.get("/v1/platform/deprecations", () => ({
        deprecations: listDeprecations(),
    }))

    app.get("/v1/errors", () => ({ errors: listErrorCodes() }), {
        response: { 200: errorCodeListSchema },
        detail: {
            tags: ["platform"],
            summary: "Published error codes",
        },
    })

    return app
}

export const app = createApp()
