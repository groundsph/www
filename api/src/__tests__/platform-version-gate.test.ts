import { afterEach, describe, expect, test } from "bun:test"
import { createApp } from "../app"

interface ErrorEnvelope {
    error: {
        code: string
        message: string
        details: Record<string, unknown>
        retryable: boolean
    }
    request_id: string
    server_time: string
}

const ORIGINAL_ENV = {
    min: process.env.MIN_APP_VERSION,
    latest: process.env.LATEST_APP_VERSION,
    store: process.env.APP_STORE_URL,
}

function restoreEnv(): void {
    for (const [key, value] of [
        ["MIN_APP_VERSION", ORIGINAL_ENV.min],
        ["LATEST_APP_VERSION", ORIGINAL_ENV.latest],
        ["APP_STORE_URL", ORIGINAL_ENV.store],
    ] as const) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
    }
}

afterEach(restoreEnv)

describe("app version gate", () => {
    test("a client below the minimum supported version receives 426 naming the upgrade", async () => {
        process.env.MIN_APP_VERSION = "2.0.0"
        process.env.LATEST_APP_VERSION = "2.3.0"
        process.env.APP_STORE_URL = "https://apps.apple.com/app/id123456789"

        const app = createApp()
        const response = await app.handle(
            new Request("http://localhost/v1/errors", {
                headers: { "x-app-version": "1.9.9" },
            }),
        )
        const body = (await response.json()) as ErrorEnvelope

        expect(response.status).toBe(426)
        expect(body.error.code).toBe("app_version_unsupported")
        expect(body.error.retryable).toBe(false)
        expect(body.error.message.toLowerCase()).toContain("update")
        expect(body.error.details).toMatchObject({
            min_app_version: "2.0.0",
            latest_app_version: "2.3.0",
            store_url: "https://apps.apple.com/app/id123456789",
        })

        const supported = await app.handle(
            new Request("http://localhost/v1/errors", {
                headers: { "x-app-version": "2.0.0" },
            }),
        )
        expect(supported.status).toBe(200)
    })

    test("the meta endpoint stays reachable to an outdated client and touches no database", async () => {
        process.env.MIN_APP_VERSION = "2.0.0"
        process.env.LATEST_APP_VERSION = "2.3.0"

        const app = createApp({
            databaseUrl: "postgres://nobody:nobody@127.0.0.1:1/unreachable",
        })
        const response = await app.handle(
            new Request("http://localhost/v1/platform/meta", {
                headers: { "x-app-version": "1.0.0" },
            }),
        )

        expect(response.status).toBe(200)
        const body = (await response.json()) as {
            server_time: string
            api_version: string
            min_app_version: string
            latest_app_version: string
            update_required: boolean
            maintenance: unknown
            flags: Record<string, boolean>
            limits: Record<string, number>
            tz: string
            api_base: string
            cdn_base: string
            heartbeat_seconds: number
        }
        expect(Number.isNaN(Date.parse(body.server_time))).toBe(false)
        expect(body.api_version).toBe("v1")
        expect(body.min_app_version).toBe("2.0.0")
        expect(body.latest_app_version).toBe("2.3.0")
        expect(body.update_required).toBe(true)
        expect(body.maintenance).toBeDefined()
        expect(typeof body.flags).toBe("object")
        expect(typeof body.limits.upload_bytes).toBe("number")
        expect(body.tz).toBe("Asia/Manila")
        expect(body.api_base).toMatch(/^https?:\/\//)
        expect(body.cdn_base).toMatch(/^https?:\/\//)
        expect(body.heartbeat_seconds).toBeGreaterThan(0)
    })
})
