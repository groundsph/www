import { describe, expect, test } from "bun:test"
import { createApp } from "../app"

describe("CORS allow-list", () => {
    const allowed = "https://grounds.ph"
    const disallowed = "https://evil.example"

    test("an allow-listed origin is reflected with credentials", async () => {
        const app = createApp({ allowedOrigins: [allowed] })
        const response = await app.handle(
            new Request("http://localhost/healthz", { headers: { origin: allowed } }),
        )
        expect(response.status).toBe(200)
        expect(response.headers.get("access-control-allow-origin")).toBe(allowed)
        expect(response.headers.get("access-control-allow-credentials")).toBe("true")
        expect(response.headers.get("vary")).toContain("Origin")
    })

    test("an origin outside the allow-list is not reflected", async () => {
        const app = createApp({ allowedOrigins: [allowed] })
        const response = await app.handle(
            new Request("http://localhost/healthz", { headers: { origin: disallowed } }),
        )
        expect(response.status).toBe(200)
        expect(response.headers.get("access-control-allow-origin")).toBeNull()
        expect(response.headers.get("access-control-allow-credentials")).toBeNull()
        expect(response.headers.get("vary")).toContain("Origin")
    })

    test("a native client with no Origin gets no CORS headers", async () => {
        const app = createApp({ allowedOrigins: [allowed] })
        const response = await app.handle(new Request("http://localhost/healthz"))
        expect(response.status).toBe(200)
        expect(response.headers.get("access-control-allow-origin")).toBeNull()
        expect(response.headers.get("access-control-allow-credentials")).toBeNull()
    })

    test("preflight from an allow-listed origin carries the allow headers", async () => {
        const app = createApp({ allowedOrigins: [allowed] })
        const response = await app.handle(
            new Request("http://localhost/healthz", {
                method: "OPTIONS",
                headers: {
                    origin: allowed,
                    "access-control-request-method": "POST",
                    "access-control-request-headers": "content-type,authorization",
                },
            }),
        )
        expect(response.status).toBe(204)
        expect(response.headers.get("access-control-allow-origin")).toBe(allowed)
        expect(response.headers.get("access-control-allow-credentials")).toBe("true")
        expect(response.headers.get("access-control-allow-methods")).toContain("POST")
        expect(response.headers.get("access-control-allow-methods")).toContain("GET")
        expect(response.headers.get("access-control-allow-headers")).toContain("content-type")
        expect(response.headers.get("vary")).toContain("Origin")
        expect(response.headers.get("x-request-id")).toBeTruthy()
    })

    test("preflight from an origin outside the allow-list is not reflected", async () => {
        const app = createApp({ allowedOrigins: [allowed] })
        const response = await app.handle(
            new Request("http://localhost/healthz", {
                method: "OPTIONS",
                headers: {
                    origin: disallowed,
                    "access-control-request-method": "POST",
                },
            }),
        )
        expect(response.status).toBe(204)
        expect(response.headers.get("access-control-allow-origin")).toBeNull()
        expect(response.headers.get("access-control-allow-credentials")).toBeNull()
        expect(response.headers.get("vary")).toContain("Origin")
    })

    test("the allow-list can be configured from CORS_ALLOWED_ORIGINS", async () => {
        const previous = process.env.CORS_ALLOWED_ORIGINS
        process.env.CORS_ALLOWED_ORIGINS = "https://one.example, https://two.example"
        try {
            const app = createApp()
            for (const origin of ["https://one.example", "https://two.example"]) {
                const response = await app.handle(
                    new Request("http://localhost/healthz", { headers: { origin } }),
                )
                expect(response.headers.get("access-control-allow-origin")).toBe(origin)
            }
            const other = await app.handle(
                new Request("http://localhost/healthz", {
                    headers: { origin: "https://grounds.ph" },
                }),
            )
            expect(other.headers.get("access-control-allow-origin")).toBeNull()
        } finally {
            if (previous === undefined) delete process.env.CORS_ALLOWED_ORIGINS
            else process.env.CORS_ALLOWED_ORIGINS = previous
        }
    })
})
