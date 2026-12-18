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
})
