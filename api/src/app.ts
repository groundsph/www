import { Elysia, t } from "elysia"
import { Client } from "pg"
import { contractPlugin, listErrorCodes, type ContractOptions } from "./contract"
import { rateLimitPlugin, type RateLimitPluginOptions } from "./rate-limit"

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

export interface CreateAppOptions extends ContractOptions {
    rateLimit?: RateLimitPluginOptions
}

export function createApp(options: CreateAppOptions = {}) {
    const app = new Elysia({ systemRouter: false })
        .use(contractPlugin(options))
        .use(rateLimitPlugin(options.rateLimit))

    app.get("/healthz", () => ({ status: "ok" }))
    app.get("/readyz", async ({ set }) => {
        if (!(await databaseIsReachable())) {
            set.status = 503
            return { status: "unavailable" }
        }
        return { status: "ready" }
    })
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
