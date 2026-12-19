import { describe, expect, test } from "bun:test"
import { createApp } from "../app"

describe("shared link resolution", () => {
    const app = createApp()

    async function resolve(url: string) {
        return app.handle(
            new Request(
                `http://localhost/v1/platform/links/resolve?url=${encodeURIComponent(url)}`,
            ),
        )
    }

    test("a shared cafe address resolves to a structured target", async () => {
        const response = await resolve("https://grounds.ph/cafes/kapihan-ni-kuya")

        expect(response.status).toBe(200)
        expect(response.headers.get("content-type")).toContain("application/json")
        expect(await response.json()).toEqual({
            type: "cafe",
            slug: "kapihan-ni-kuya",
            params: {},
        })
    })

    test("the www host and tracking query parameters resolve to the same target", async () => {
        const response = await resolve(
            "https://www.grounds.ph/cafes/kapihan-ni-kuya/?utm_source=share&utm_medium=ios",
        )
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
            type: "cafe",
            slug: "kapihan-ni-kuya",
            params: {},
        })
    })

    test("other shared entity addresses resolve to structured targets", async () => {
        const cases: Array<[string, Record<string, unknown>]> = [
            [
                "https://grounds.ph/cafes/kapihan-ni-kuya/menu",
                { type: "cafe", slug: "kapihan-ni-kuya", params: { view: "menu" } },
            ],
            [
                "https://grounds.ph/blog/three-cafes-in-cebu",
                { type: "blog", slug: "three-cafes-in-cebu", params: {} },
            ],
            [
                "https://grounds.ph/community/coffee-walk",
                { type: "collection", slug: "coffee-walk", params: {} },
            ],
            [
                "https://grounds.ph/community/crawls/old-manila",
                { type: "crawl", slug: "old-manila", params: {} },
            ],
            [
                "https://grounds.ph/community/events/123e4567-e89b-12d3-a456-426614174000",
                {
                    type: "event",
                    id: "123e4567-e89b-12d3-a456-426614174000",
                    params: {},
                },
            ],
            [
                "https://grounds.ph/profile/kape-lover",
                { type: "profile", slug: "kape-lover", params: {} },
            ],
            [
                "https://grounds.ph/cafes/location/Cebu/Cebu%20City",
                {
                    type: "cafe_location",
                    params: { province: "Cebu", city: "Cebu City" },
                },
            ],
        ]

        for (const [url, expected] of cases) {
            const response = await resolve(url)
            expect(response.status, url).toBe(200)
            expect(await response.json(), url).toEqual(expected)
        }
    })

    test("an address on another host is rejected with the validation envelope", async () => {
        const response = await resolve("https://example.com/cafes/kapihan-ni-kuya")
        expect(response.status).toBe(422)
        const body = (await response.json()) as {
            error: { code: string; details: Record<string, unknown> }
        }
        expect(body.error.code).toBe("validation_failed")
        expect(Array.isArray(body.error.details.issues)).toBe(true)
    })

    test("a missing url is rejected with the validation envelope", async () => {
        const response = await app.handle(
            new Request("http://localhost/v1/platform/links/resolve"),
        )
        expect(response.status).toBe(422)
        const body = (await response.json()) as { error: { code: string } }
        expect(body.error.code).toBe("validation_failed")
    })
    test("a signed-in caller shortens a shared link and the short address resolves back to the same target", async () => {
        const appWithSession = createApp({
            identity: {
            resolveSession: async (request) => {
                const id = request.headers.get("x-test-user")
                if (!id) return null
                return {
                    id: `session-${id}`,
                    userId: id,
                    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                    user: { id, email: `${id}@example.test`, name: "Test" },
                }
            },
            loadProfile: async (id) =>
                id
                    ? {
                          id,
                          username: "tester",
                          role: "user",
                          isPrivate: false,
                          profileCompleted: true,
                          moderatorRegions: [],
                      }
                    : null,
            },
        })

        const anonymous = await appWithSession.handle(
            new Request("http://localhost/v1/platform/links", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                    url: "https://grounds.ph/cafes/kapihan-ni-kuya?utm_source=share",
                }),
            }),
        )
        expect(anonymous.status).toBe(401)

        const shortened = await appWithSession.handle(
            new Request("http://localhost/v1/platform/links", {
                method: "POST",
                headers: {
                    "content-type": "application/json",
                    "x-test-user": "sharer",
                },
                body: JSON.stringify({
                    url: "https://grounds.ph/cafes/kapihan-ni-kuya?utm_source=share",
                }),
            }),
        )
        expect(shortened.status).toBe(200)
        const body = (await shortened.json()) as {
            short_url: string
            url: string
            target: Record<string, unknown>
        }
        expect(body.url).toBe(body.short_url)
        expect(body.short_url.startsWith("https://grounds.ph/s/")).toBe(true)
        expect(body.target).toEqual({
            type: "cafe",
            slug: "kapihan-ni-kuya",
            params: {},
        })

        const resolved = await appWithSession.handle(
            new Request(
                `http://localhost/v1/platform/links/resolve?url=${encodeURIComponent(body.short_url)}`,
            ),
        )
        expect(resolved.status).toBe(200)
        expect(await resolved.json()).toEqual(body.target)
    })

})
