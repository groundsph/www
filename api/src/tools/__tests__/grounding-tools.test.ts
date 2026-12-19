import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { Client } from "pg"
import { createApp } from "../../app"
import { reachableDatabaseUrl } from "../../__tests__/support"
import { createToolsFixture, type ToolsFixture, type ToolsFixtureHandle } from "./fixtures"
import {
    CAFE_SUMMARY_TOKEN_CEILING,
    TOOL_MAX_RESULTS,
    TOOL_RESPONSE_CEILINGS,
    estimateTokens,
} from "../limits"

async function testDatabaseUrl(): Promise<string | null> {
    const candidate = await reachableDatabaseUrl()
    if (!candidate) return null
    try {
        const database = new URL(candidate).pathname.replace(/^\//, "")
        if (database === "groundsph") return null
    } catch {
        return null
    }
    return candidate
}

const databaseUrl = await testDatabaseUrl()

const MARKUP_PATTERN = /<\/?[a-z][^>]*>|\*\*|__|\[[^\]]*\]\([^)]*\)|`[^`]*`/i
const URL_PATTERN = /https?:\/\/[^\s"']+/g

function assertNoMarkup(value: unknown): void {
    const serialized = JSON.stringify(value)
    expect(serialized).not.toMatch(MARKUP_PATTERN)
}

function assertAbsoluteUrls(value: unknown): void {
    const serialized = JSON.stringify(value)
    for (const match of serialized.matchAll(URL_PATTERN)) {
        expect(match[0]).toMatch(/^https?:\/\//)
    }
}

describe("on-device grounding tools", () => {
    let handle: ToolsFixtureHandle | null = null
    let fixture: ToolsFixture

    beforeAll(async () => {
        if (!databaseUrl) return
        handle = await createToolsFixture(databaseUrl)
        fixture = handle.fixture
    }, 30_000)

    afterAll(async () => {
        if (handle) await handle.cleanup()
    }, 30_000)

    test.skipIf(databaseUrl === null)(
        "cafe search returns compact plain-text results, excludes hidden cafes, and is bounded",
        async () => {
            const app = createApp({ databaseUrl: databaseUrl! })
            const activeResponse = await app.handle(
                new Request(
                    `http://localhost/v1/tools/search/cafes?q=${encodeURIComponent("Tool Active Cafe")}`,
                ),
            )
            expect(activeResponse.status).toBe(200)
            const activeBody = (await activeResponse.json()) as Array<Record<string, unknown>>
            expect(activeBody).toHaveLength(1)
            expect(activeBody[0]).toMatchObject({
                slug: fixture.active.slug,
                name: "Tool Active Cafe",
                city: "Manila",
                price: "mid",
                rating: 4.5,
                open_now: true,
            })
            expect(activeBody[0].url).toBe(
                `https://grounds.ph/cafes/${fixture.active.slug}`,
            )
            assertNoMarkup(activeBody)
            assertAbsoluteUrls(activeBody)

            for (const hidden of [
                fixture.testCafe,
                fixture.draftCafe,
                fixture.inactiveCafe,
            ]) {
                const response = await app.handle(
                    new Request(
                        `http://localhost/v1/tools/search/cafes?q=${encodeURIComponent(hidden.name)}`,
                    ),
                )
                expect(response.status).toBe(200)
                expect(await response.json()).toEqual([])
            }

            const cappedResponse = await app.handle(
                new Request(
                    "http://localhost/v1/tools/search/cafes?q=LimitCap&limit=50",
                ),
            )
            expect(cappedResponse.status).toBe(200)
            const cappedBody = (await cappedResponse.json()) as Array<Record<string, unknown>>
            expect(cappedBody.length).toBeLessThanOrEqual(TOOL_MAX_RESULTS)
            expect(cappedBody).toHaveLength(TOOL_MAX_RESULTS)
            const cappedText = JSON.stringify(cappedBody)
            expect(Buffer.byteLength(cappedText, "utf8")).toBeLessThanOrEqual(
                TOOL_RESPONSE_CEILINGS.cafe_search,
            )
        },
    )
    test.skipIf(databaseUrl === null)(
        "a cafe summary stays under the declared token ceiling and never exposes a test cafe",
        async () => {
            const app = createApp({ databaseUrl: databaseUrl! })
            const response = await app.handle(
                new Request(
                    `http://localhost/v1/tools/cafes/${fixture.active.slug}`,
                ),
            )
            expect(response.status).toBe(200)
            const rawBody = await response.text()
            expect(Buffer.byteLength(rawBody, "utf8")).toBeLessThanOrEqual(
                TOOL_RESPONSE_CEILINGS.cafe_summary,
            )
            expect(estimateTokens(rawBody)).toBeLessThanOrEqual(
                CAFE_SUMMARY_TOKEN_CEILING,
            )
            const body = JSON.parse(rawBody) as Record<string, unknown>
            expect(body).toMatchObject({
                slug: fixture.active.slug,
                name: "Tool Active Cafe",
                city: "Manila",
                price: "mid",
                rating: 4.5,
                reviews: 12,
                open_now: true,
            })
            expect(body.url).toBe(
                `https://grounds.ph/cafes/${fixture.active.slug}`,
            )
            assertNoMarkup(body)
            assertAbsoluteUrls(body)

            const oversized = await app.handle(
                new Request(
                    `http://localhost/v1/tools/cafes/${fixture.oversizedCafe.slug}`,
                ),
            )
            expect(oversized.status).toBe(200)
            const oversizedRaw = await oversized.text()
            expect(Buffer.byteLength(oversizedRaw, "utf8")).toBeLessThanOrEqual(
                TOOL_RESPONSE_CEILINGS.cafe_summary,
            )
            expect(estimateTokens(oversizedRaw)).toBeLessThanOrEqual(
                CAFE_SUMMARY_TOKEN_CEILING,
            )
            const oversizedBody = JSON.parse(oversizedRaw) as Record<
                string,
                unknown
            >
            expect(oversizedBody.slug).toBe(fixture.oversizedCafe.slug)
            assertNoMarkup(oversizedBody)
            assertAbsoluteUrls(oversizedBody)

            for (const hidden of [fixture.testCafe, fixture.draftCafe]) {
                const hiddenResponse = await app.handle(
                    new Request(
                        `http://localhost/v1/tools/cafes/${hidden.slug}`,
                    ),
                )
                expect(hiddenResponse.status).toBe(404)
                const error = (await hiddenResponse.json()) as {
                    error: { code: string }
                }
                expect(error.error.code).toBe("not_found")
            }

            const missing = await app.handle(
                new Request("http://localhost/v1/tools/cafes/does-not-exist-tool"),
            )
            expect(missing.status).toBe(404)
        },
    )

    test.skipIf(databaseUrl === null)(
        "menu search caps results, hides unavailable and test cafes, and returns plain items",
        async () => {
            const app = createApp({ databaseUrl: databaseUrl! })
            const response = await app.handle(
                new Request(
                    "http://localhost/v1/tools/menu/search?q=MarkTool&limit=50",
                ),
            )
            expect(response.status).toBe(200)
            const rawBody = await response.text()
            expect(Buffer.byteLength(rawBody, "utf8")).toBeLessThanOrEqual(
                TOOL_RESPONSE_CEILINGS.menu_search,
            )
            const body = JSON.parse(rawBody) as Array<Record<string, unknown>>
            expect(body.map((item) => item.item)).toEqual([
                "MarkTool Latte bold",
                "MarkTool Espresso",
            ])
            expect(body.every((item) => item.cafe_slug === fixture.menuMarker.slug || item.cafe_slug === fixture.active.slug)).toBe(true)
            expect(body[0]).toMatchObject({
                cafe_slug: fixture.menuMarker.slug,
                item: "MarkTool Latte bold",
                price: 180,
            })
            expect(body[1]).toMatchObject({
                cafe_slug: fixture.active.slug,
                item: "MarkTool Espresso",
                price: 120,
            })
            for (const item of body) {
                expect(String(item.url)).toStartWith("https://grounds.ph/cafes/")
            }
            expect(JSON.stringify(body)).not.toContain("MarkTool Hidden")
            expect(JSON.stringify(body)).not.toContain("MarkTool Test Cafe")
            expect(JSON.stringify(body)).not.toContain("MarkTool Draft Cafe")
            expect(JSON.stringify(body)).not.toContain("MarkTool Inactive Cafe")
            assertNoMarkup(body)
            assertAbsoluteUrls(body)

            const capped = await app.handle(
                new Request(
                    "http://localhost/v1/tools/menu/search?q=MenuCap&limit=50",
                ),
            )
            expect(capped.status).toBe(200)
            const cappedBody = (await capped.json()) as unknown[]
            expect(cappedBody).toHaveLength(TOOL_MAX_RESULTS)
        },
    )

    test.skipIf(databaseUrl === null)(
        "nearby returns nearest public cafes with distances in a stable order",
        async () => {
            const app = createApp({ databaseUrl: databaseUrl! })
            const response = await app.handle(
                new Request(
                    "http://localhost/v1/tools/nearby?lat=0.5&lng=0.5&radius=500&limit=50",
                ),
            )
            expect(response.status).toBe(200)
            const rawBody = await response.text()
            expect(Buffer.byteLength(rawBody, "utf8")).toBeLessThanOrEqual(
                TOOL_RESPONSE_CEILINGS.nearby,
            )
            const body = JSON.parse(rawBody) as Array<Record<string, unknown>>
            expect(body.map((cafe) => cafe.slug)).toEqual([
                fixture.active.slug,
                fixture.second.slug,
            ])
            expect(body.map((cafe) => cafe.distance_m)).toEqual([0, 0])
            for (const cafe of body) {
                expect(typeof cafe.name).toBe("string")
                expect(String(cafe.url)).toStartWith("https://grounds.ph/cafes/")
            }
            assertNoMarkup(body)
            assertAbsoluteUrls(body)

            const wider = await app.handle(
                new Request(
                    "http://localhost/v1/tools/nearby?lat=0.5&lng=0.5&radius=1000",
                ),
            )
            expect(wider.status).toBe(200)
            const widerBody = (await wider.json()) as Array<Record<string, unknown>>
            expect(widerBody.map((cafe) => cafe.slug)).toEqual([
                fixture.active.slug,
                fixture.second.slug,
                fixture.third.slug,
            ])
            expect(Number(widerBody[2].distance_m)).toBeGreaterThan(500)
            expect(Number(widerBody[2].distance_m)).toBeLessThan(1000)

            const capped = await app.handle(
                new Request(
                    "http://localhost/v1/tools/nearby?lat=0.5&lng=0.5&radius=1000&limit=1",
                ),
            )
            const cappedBody = (await capped.json()) as unknown[]
            expect(cappedBody).toHaveLength(1)

            const missingCoords = await app.handle(
                new Request("http://localhost/v1/tools/nearby?lat=0.5"),
            )
            expect(missingCoords.status).toBe(422)
        },
    )

    test.skipIf(databaseUrl === null)(
        "blog search hides test-cafe and draft posts, leaks no profile, and is bounded and ordered",
        async () => {
            const app = createApp({ databaseUrl: databaseUrl! })
            const response = await app.handle(
                new Request(
                    "http://localhost/v1/tools/blogs/search?q=MarkBlog&limit=50",
                ),
            )
            expect(response.status).toBe(200)
            const rawBody = await response.text()
            expect(Buffer.byteLength(rawBody, "utf8")).toBeLessThanOrEqual(
                TOOL_RESPONSE_CEILINGS.blog_search,
            )
            const body = JSON.parse(rawBody) as Array<Record<string, unknown>>
            expect(body.map((post) => post.slug)).toEqual([
                fixture.blogWithCafe,
                fixture.blogWithNullCafe,
                fixture.blogTieA,
                fixture.blogTieB,
            ])
            expect(body[0]).toMatchObject({
                slug: fixture.blogWithCafe,
                title: "MarkBlog Guide bold",
                excerpt: "Strong excerpt site",
            })
            expect(body[0].published_at).toBe("2026-11-01T00:00:00.000Z")
            expect(String(body[0].url)).toBe(
                `https://grounds.ph/blog/${fixture.blogWithCafe}`,
            )
            const serialized = JSON.stringify(body)
            expect(serialized).not.toContain(fixture.blogAuthorUsername)
            expect(serialized).not.toContain(fixture.blogAuthorId)
            expect(serialized).not.toContain("Private Tool Author")
            expect(serialized).not.toContain("MarkBlog Test Cafe Post")
            expect(serialized).not.toContain("MarkBlog Draft Post")
            assertNoMarkup(body)
            assertAbsoluteUrls(body)

            const capped = await app.handle(
                new Request(
                    "http://localhost/v1/tools/blogs/search?q=CapBlog&limit=50",
                ),
            )
            expect(capped.status).toBe(200)
            const cappedRaw = await capped.text()
            expect(Buffer.byteLength(cappedRaw, "utf8")).toBeLessThanOrEqual(
                TOOL_RESPONSE_CEILINGS.blog_search,
            )
            const cappedBody = JSON.parse(cappedRaw) as unknown[]
            expect(cappedBody).toHaveLength(TOOL_MAX_RESULTS)
        },
    )

    test.skipIf(databaseUrl === null)(
        "every tool response carries a strong validator and repeats a stable body",
        async () => {
            const app = createApp({ databaseUrl: databaseUrl! })
            const paths = [
                "/v1/tools/search/cafes?q=LimitCap&limit=50",
                `/v1/tools/cafes/${fixture.active.slug}`,
                "/v1/tools/menu/search?q=MenuCap&limit=50",
                "/v1/tools/nearby?lat=0.5&lng=0.5&radius=1000&limit=50",
                "/v1/tools/blogs/search?q=MarkBlog&limit=50",
            ]

            for (const path of paths) {
                const first = await app.handle(
                    new Request(`http://localhost${path}`),
                )
                expect(first.status).toBe(200)
                const etag = first.headers.get("etag")
                expect(etag).not.toBeNull()
                expect(etag!).toMatch(/^"[0-9a-f]{64}"$/)
                expect(etag!.startsWith("W/")).toBe(false)
                expect(first.headers.get("cache-control")).toContain("public")
                expect(first.headers.get("x-request-id")).toBeTruthy()
                const firstBody = await first.text()
                expect(Buffer.byteLength(firstBody, "utf8")).toBeLessThanOrEqual(
                    Math.max(...Object.values(TOOL_RESPONSE_CEILINGS)),
                )

                const repeat = await app.handle(
                    new Request(`http://localhost${path}`),
                )
                expect(repeat.status).toBe(200)
                const repeatBody = await repeat.text()
                expect({ path, etag: repeat.headers.get("etag") }).toEqual({
                    path,
                    etag,
                })
                if (repeatBody !== firstBody) {
                    throw new Error(`repeat body changed for ${path}:\n${firstBody}\n${repeatBody}`)
                }

                const conditional = await app.handle(
                    new Request(`http://localhost${path}`, {
                        headers: { "if-none-match": etag! },
                    }),
                )
                expect(conditional.status).toBe(304)
                expect(conditional.headers.get("etag")).toBe(etag)
                expect(conditional.headers.get("cache-control")).toContain("public")
                expect(conditional.headers.get("x-request-id")).toBeTruthy()
                expect(await conditional.text()).toBe("")
            }

            const different = await app.handle(
                new Request(
                    "http://localhost/v1/tools/search/cafes?q=LimitCap&limit=1",
                ),
            )
            expect(different.status).toBe(200)
            const differentEtag = different.headers.get("etag")
            const full = await app.handle(
                new Request(
                    "http://localhost/v1/tools/search/cafes?q=LimitCap&limit=2",
                ),
            )
            expect(full.status).toBe(200)
            expect(full.headers.get("etag")).not.toBe(differentEtag)
        },
        20_000,
    )

})
