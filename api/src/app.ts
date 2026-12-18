import { Elysia, t } from "elysia"
import { Client } from "pg"
import {
    contractPlugin,
    getRequestServerTime,
    listErrorCodes,
    type ContractOptions,
} from "./contract"
import {
    API_VERSION,
    apiPath,
    buildMetaResponse,
    collectDeprecations,
    readClientVersion,
    resolvePlatformConfig,
    versioningPlugin,
    type PlatformOptions,
    type RouteRecord,
} from "./platform"

export const READINESS_TIMEOUT_MS = 2000

async function databaseIsReachable(): Promise<boolean> {
    const connectionString = process.env.DATABASE_URL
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
            endpoint: t.String(),
            method: t.String(),
            deprecated_at: t.String(),
            sunset_at: t.String(),
            replacement: t.Union([t.String(), t.Null()]),
            message: t.Optional(t.String()),
        }),
    ),
})

const versionSchema = t.Object({
    api_version: t.String(),
    min_app_version: t.String(),
    latest_app_version: t.String(),
})

export interface CreateAppOptions extends ContractOptions, PlatformOptions {}

export function createApp(options: CreateAppOptions = {}) {
    const platform = resolvePlatformConfig(options)
    const app = new Elysia({ systemRouter: false })
        .use(contractPlugin(options))
        .use(versioningPlugin(platform))

    const health = () => ({ status: "ok" })
    const ready = async ({ set }: { set: { status?: number | string } }) => {
        if (!(await databaseIsReachable())) {
            set.status = 503
            return { status: "unavailable" }
        }
        return { status: "ready" }
    }
    const meta = ({ request }: { request: Request }) =>
        buildMetaResponse(platform, {
            serverTime: getRequestServerTime(request),
            clientVersion: readClientVersion(request.headers),
        })
    const deprecations = () => ({
        deprecations: collectDeprecations(
            app.routes as unknown as RouteRecord[],
            platform.deprecations,
        ),
    })
    const version = () => ({
        api_version: API_VERSION,
        min_app_version: platform.minimumClientVersion,
        latest_app_version: platform.latestClientVersion,
    })

    app.get("/healthz", health)
    app.get("/readyz", ready)
    app.get(apiPath("/platform/health"), health, {
        detail: {
            tags: ["platform"],
            summary: "Liveness check",
        },
    })
    app.get(apiPath("/platform/readyz"), ready, {
        detail: {
            tags: ["platform"],
            summary: "Readiness check",
        },
    })
    app.get(apiPath("/health"), health, {
        detail: {
            tags: ["platform"],
            summary: "Liveness check",
        },
    })
    app.get(apiPath("/readyz"), ready, {
        detail: {
            tags: ["platform"],
            summary: "Readiness check",
        },
    })
    app.get(apiPath("/platform/meta"), meta, {
        response: { 200: metaSchema },
        detail: {
            tags: ["platform"],
            summary: "API metadata and connectivity probe",
        },
    })
    app.get(apiPath("/meta"), meta, {
        response: { 200: metaSchema },
        detail: {
            tags: ["platform"],
            summary: "API metadata and connectivity probe",
        },
    })
    app.get(apiPath("/platform/version"), version, {
        response: { 200: versionSchema },
        detail: {
            tags: ["platform"],
            summary: "Current API version and supported client versions",
        },
    })
    app.get(apiPath("/version"), version, {
        response: { 200: versionSchema },
        detail: {
            tags: ["platform"],
            summary: "Current API version and supported client versions",
        },
    })
    app.get(apiPath("/platform/deprecations"), deprecations, {
        response: { 200: deprecationListSchema },
        detail: {
            tags: ["platform"],
            summary: "Machine-readable deprecation list",
        },
    })
    app.get(apiPath("/meta/deprecations"), deprecations, {
        response: { 200: deprecationListSchema },
        detail: {
            tags: ["platform"],
            summary: "Machine-readable deprecation list",
        },
    })
    app.get(apiPath("/errors"), () => ({ errors: listErrorCodes() }), {
        response: { 200: errorCodeListSchema },
        detail: {
            tags: ["platform"],
            summary: "Published error codes",
        },
    })

    return app
}

export const app = createApp()
