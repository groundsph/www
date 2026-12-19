import { describe, expect, test } from "bun:test"
import { createApp } from "../../app"
import { API_PREFIX, apiPath } from ".."

describe("versioned HTTP surface", () => {
    test("API routes are served under /v1 and not from the unprefixed path", async () => {
        const app = createApp()
        app.get(apiPath("/probe"), () => ({ ok: true }), { auth: "public" })

        const versioned = await app.handle(new Request("http://localhost/v1/probe"))
        expect(versioned.status).toBe(200)
        expect(await versioned.json()).toEqual({ ok: true })

        const unprefixed = await app.handle(new Request("http://localhost/probe"))
        expect(unprefixed.status).toBe(404)
        const body = (await unprefixed.json()) as { error: { code: string } }
        expect(body.error.code).toBe("not_found")
    })

    test("every registered API route lives under the version prefix", () => {
        const app = createApp()
        const infrastructure = new Set(["/healthz", "/readyz"])
        for (const route of app.routes) {
            if (infrastructure.has(route.path)) continue
            expect(route.path.startsWith(`${API_PREFIX}/`)).toBe(true)
        }
    })
})

describe("meta endpoint", () => {
    test("returns the probe fields and touches no database", async () => {
        const previous = process.env.DATABASE_URL
        process.env.DATABASE_URL = "postgres://nobody:nobody@127.0.0.1:1/unreachable"
        try {
            const app = createApp({
                minimumClientVersion: "2.0.0",
                latestClientVersion: "2.4.0",
                maintenance: true,
                timezone: "Asia/Manila",
                limits: {
                    upload_bytes: 5_000_000,
                    page_size: 25,
                    presence_per_day: 40,
                },
                flags: { widgets: true },
                apiBase: "https://api.grounds.ph",
                cdnBase: "https://cdn.grounds.ph",
                heartbeatSeconds: 180,
            })
            const response = await app.handle(
                new Request("http://localhost/v1/platform/meta"),
            )
            expect(response.status).toBe(200)
            expect(response.headers.get("x-request-id")).toBeTruthy()
            expect(response.headers.get("x-server-time")).toBeTruthy()

            const body = (await response.json()) as Record<string, unknown>
            expect(Number.isNaN(Date.parse(String(body.server_time)))).toBe(false)
            expect(body.server_time).toBe(response.headers.get("x-server-time"))
            expect(body.api_version).toBe("v1")
            expect(body.min_app_version).toBe("2.0.0")
            expect(body.latest_app_version).toBe("2.4.0")
            expect(body.min_client_version).toBe("2.0.0")
            expect(body.latest_client_version).toBe("2.4.0")
            expect(body.update_required).toBe(false)
            expect(body.maintenance).toBe(true)
            expect(body.flags).toEqual({ widgets: true })
            expect(body.limits).toEqual({
                upload_bytes: 5_000_000,
                page_size: 25,
                presence_per_day: 40,
            })
            expect(body.timezone).toBe("Asia/Manila")
            expect(body.tz).toBe("Asia/Manila")
            expect(body.api_base).toBe("https://api.grounds.ph")
            expect(body.cdn_base).toBe("https://cdn.grounds.ph")
            expect(body.heartbeat_seconds).toBe(180)
        } finally {
            if (previous === undefined) delete process.env.DATABASE_URL
            else process.env.DATABASE_URL = previous
        }
    })

    test("the response is small enough to serve as a connectivity probe", async () => {
        const app = createApp()
        const response = await app.handle(
            new Request("http://localhost/v1/platform/meta"),
        )
        const raw = await response.text()
        const bytes = new TextEncoder().encode(raw).byteLength
        expect(bytes).toBeGreaterThan(0)
        expect(bytes).toBeLessThanOrEqual(1024)
    })
})

describe("deprecation", () => {
    const sunset = "2027-12-11T00:00:00.000Z"
    const sunsetHeader = new Date(sunset).toUTCString()

    test("a deprecated route carries headers and appears in the deprecation list", async () => {
        const app = createApp({
            deprecations: [
                {
                    endpoint: "/v1/legacy/declared",
                    method: "GET",
                    deprecated_at: "2026-12-11T00:00:00.000Z",
                    sunset_at: sunset,
                    replacement: "/v1/platform/meta",
                },
            ],
        })
        app.get("/v1/legacy/declared", () => ({ legacy: true }), { auth: "public" })

        const legacy = await app.handle(
            new Request("http://localhost/v1/legacy/declared"),
        )
        expect(legacy.status).toBe(200)
        expect(legacy.headers.get("deprecation")).toBe("true")
        expect(legacy.headers.get("sunset")).toBe(sunsetHeader)

        const listResponse = await app.handle(
            new Request("http://localhost/v1/platform/deprecations"),
        )
        expect(listResponse.status).toBe(200)
        const list = (await listResponse.json()) as {
            deprecations: Array<Record<string, unknown>>
        }
        const entry = list.deprecations.find(
            (item) => item.endpoint === "/v1/legacy/declared",
        )
        expect(entry).toBeDefined()
        expect(entry!.method).toBe("GET")
        expect(Date.parse(String(entry!.sunset_at))).toBe(Date.parse(sunset))
        expect(entry!.replacement).toBe("/v1/platform/meta")
        expect(Date.parse(String(entry!.sunset_at))).toBe(
            Date.parse(legacy.headers.get("sunset") ?? ""),
        )

        const aliasResponse = await app.handle(
            new Request("http://localhost/v1/meta/deprecations"),
        )
        expect(aliasResponse.status).toBe(200)
        expect(await aliasResponse.json()).toEqual(list)
    })

    test("a route declared with the deprecated macro is announced and listed", async () => {
        const app = createApp()
        app.get("/v1/legacy/macro", () => ({ legacy: true }), {
            auth: "public",
            deprecated: {
                deprecated_at: "2026-12-11T00:00:00.000Z",
                sunset_at: sunset,
                replacement: "/v1/platform/meta",
                message: "Use the meta endpoint.",
            },
        })

        const legacy = await app.handle(
            new Request("http://localhost/v1/legacy/macro"),
        )
        expect(legacy.status).toBe(200)
        expect(legacy.headers.get("deprecation")).toBe("true")
        expect(legacy.headers.get("sunset")).toBe(sunsetHeader)

        const listResponse = await app.handle(
            new Request("http://localhost/v1/platform/deprecations"),
        )
        const list = (await listResponse.json()) as {
            deprecations: Array<Record<string, unknown>>
        }
        const entry = list.deprecations.find(
            (item) => item.endpoint === "/v1/legacy/macro",
        )
        expect(entry).toBeDefined()
        expect(entry!.method).toBe("GET")
        expect(Date.parse(String(entry!.sunset_at))).toBe(Date.parse(sunset))
        expect(entry!.replacement).toBe("/v1/platform/meta")
        expect(entry!.message).toBe("Use the meta endpoint.")
    })
})

describe("client version gate", () => {
    test("a client below the minimum receives 426 naming the upgrade", async () => {
        const app = createApp({
            minimumClientVersion: "2.0.0",
            latestClientVersion: "2.4.0",
        })
        app.get("/v1/gated", () => ({ ok: true }), { auth: "public" })

        const response = await app.handle(
            new Request("http://localhost/v1/gated", {
                headers: { "x-client-version": "1.9.9" },
            }),
        )
        expect(response.status).toBe(426)
        expect(response.headers.get("x-request-id")).toBeTruthy()
        expect(response.headers.get("x-server-time")).toBeTruthy()
        const body = (await response.json()) as {
            error: {
                code: string
                message: string
                details: Record<string, unknown>
                retryable: boolean
            }
            request_id: string
            server_time: string
        }
        expect(body.error.code).toBe("app_version_unsupported")
        expect(body.error.retryable).toBe(false)
        expect(body.error.message).toContain("2.0.0")
        expect(body.error.details).toMatchObject({
            min_app_version: "2.0.0",
            latest_app_version: "2.4.0",
            client_version: "1.9.9",
        })
        expect(typeof body.error.details.store_url).toBe("string")
        expect(body.request_id).toBe(response.headers.get("x-request-id") ?? "")
    })

    test("a supported version and a client with no version header are served", async () => {
        const app = createApp({
            minimumClientVersion: "2.0.0",
            latestClientVersion: "2.4.0",
        })
        app.get("/v1/gated", () => ({ ok: true }), { auth: "public" })

        const headerSets: Array<Record<string, string>> = [
            { "x-client-version": "2.0.0" },
            { "x-client-version": "2.5.0" },
            { "x-app-version": "2.4.0" },
            {},
        ]
        for (const headers of headerSets) {
            const response = await app.handle(
                new Request("http://localhost/v1/gated", { headers }),
            )
            expect(response.status).toBe(200)
            expect(await response.json()).toEqual({ ok: true })
        }
    })

    test("meta stays reachable below the minimum and reports update_required", async () => {
        const app = createApp({
            minimumClientVersion: "2.0.0",
            latestClientVersion: "2.4.0",
        })
        const response = await app.handle(
            new Request("http://localhost/v1/platform/meta", {
                headers: { "x-client-version": "1.9.9" },
            }),
        )
        expect(response.status).toBe(200)
        const body = (await response.json()) as { update_required: boolean }
        expect(body.update_required).toBe(true)
    })
})
