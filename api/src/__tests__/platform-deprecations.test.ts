import { describe, expect, test } from "bun:test"
import { createApp } from "../app"

interface DeprecationEntry {
    id: string
    method: string
    path: string
    deprecated_at: string
    sunset: string
    replacement: string | null
    description: string
}

describe("deprecations", () => {
    test("the list is machine-readable and agrees with the deprecation headers", async () => {
        const app = createApp()

        const response = await app.handle(
            new Request("http://localhost/v1/platform/deprecations"),
        )
        expect(response.status).toBe(200)
        expect(response.headers.get("content-type")).toContain("application/json")

        const body = (await response.json()) as { deprecations: DeprecationEntry[] }
        expect(Array.isArray(body.deprecations)).toBe(true)
        expect(body.deprecations.length).toBeGreaterThan(0)

        for (const entry of body.deprecations) {
            expect(typeof entry.id).toBe("string")
            expect(entry.id.length).toBeGreaterThan(0)
            expect(["GET", "POST", "PUT", "PATCH", "DELETE"]).toContain(entry.method)
            expect(entry.path.startsWith("/")).toBe(true)
            expect(Number.isNaN(Date.parse(entry.deprecated_at))).toBe(false)
            expect(Number.isNaN(Date.parse(entry.sunset))).toBe(false)
            expect(Date.parse(entry.sunset)).toBeGreaterThan(
                Date.parse(entry.deprecated_at),
            )
            expect(typeof entry.description).toBe("string")

            const routeResponse = await app.handle(
                new Request(`http://localhost${entry.path}`, {
                    method: entry.method,
                }),
            )
            expect(routeResponse.headers.get("deprecation")).toBe("true")
            expect(routeResponse.headers.get("sunset")).toBe(
                new Date(entry.sunset).toUTCString(),
            )
        }
    })

    test("the root health endpoints are deprecated in favour of the platform routes", async () => {
        const app = createApp()

        for (const path of ["/healthz", "/readyz"]) {
            const response = await app.handle(
                new Request(`http://localhost${path}`),
            )
            expect(response.headers.get("deprecation")).toBe("true")
            expect(response.headers.get("sunset")).toBeTruthy()
        }

        const listResponse = await app.handle(
            new Request("http://localhost/v1/platform/deprecations"),
        )
        const body = (await listResponse.json()) as {
            deprecations: DeprecationEntry[]
        }
        const paths = body.deprecations.map((entry) => entry.path)
        expect(paths).toContain("/healthz")
        expect(paths).toContain("/readyz")

        const platformHealth = await app.handle(
            new Request("http://localhost/v1/platform/health"),
        )
        expect(platformHealth.status).toBe(200)
        expect(platformHealth.headers.get("deprecation")).toBeNull()
    })
})
