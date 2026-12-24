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
                `/v1/tools/cafes/${fixture.active.slug}/menu`,
                `/v1/tools/cafes/${fixture.active.slug}/reviews`,
                `/v1/tools/cafes/${fixture.hoursCafe.slug}/hours`,
                `/v1/tools/events?city=${encodeURIComponent(fixture.cities.events)}`,
                `/v1/tools/hidden-gems?city=${encodeURIComponent(fixture.cities.gems)}`,
                `/v1/tools/search/features?city=${encodeURIComponent(fixture.cities.features)}&features=wifi`,
                `/v1/tools/top-rated?city=${encodeURIComponent(fixture.cities.top)}`,
                "/v1/tools/cities?limit=50",
                `/v1/tools/stats?city=${encodeURIComponent(fixture.cities.stats)}`,
                `/v1/tools/compare/cafes?slugA=${fixture.active.slug}&slugB=${fixture.second.slug}`,
                `/v1/tools/compare/menu?itemIds=${fixture.menuItemIds.activeLatte},${fixture.menuItemIds.activeCroissant}`,
                "/v1/tools/grounds-info",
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
        60_000,
    )


    test.skipIf(databaseUrl === null)(
        "every web-chat tool capability resolves to an HTTP endpoint",
        async () => {
            const app = createApp({ databaseUrl: databaseUrl! })
            const matrix: Record<string, string> = {
                query_cafes: `/v1/tools/search/cafes?q=${encodeURIComponent("Tool Active Cafe")}`,
                get_cafe_by_slug: `/v1/tools/cafes/${fixture.active.slug}`,
                compare_cafes: `/v1/tools/compare/cafes?slugA=${fixture.active.slug}&slugB=${fixture.second.slug}`,
                list_cities: "/v1/tools/cities?limit=50",
                get_nearby_cafes: "/v1/tools/nearby?lat=0.5&lng=0.5&radius=500",
                get_top_rated: `/v1/tools/top-rated?city=${encodeURIComponent(fixture.cities.top)}`,
                get_grounds_info: "/v1/tools/grounds-info",
                get_cafe_reviews: `/v1/tools/cafes/${fixture.active.slug}/reviews`,
                get_cafe_menu: `/v1/tools/cafes/${fixture.active.slug}/menu`,
                get_cafe_hours: `/v1/tools/cafes/${fixture.active.slug}/hours`,
                search_blog_posts: "/v1/tools/blogs/search?q=MarkBlog",
                get_upcoming_events: `/v1/tools/events?city=${encodeURIComponent(fixture.cities.events)}`,
                find_hidden_gems: `/v1/tools/hidden-gems?city=${encodeURIComponent(fixture.cities.gems)}`,
                find_cafes_with_feature: `/v1/tools/search/features?city=${encodeURIComponent(fixture.cities.features)}&features=wifi`,
                get_cafe_stats: `/v1/tools/stats?city=${encodeURIComponent(fixture.cities.stats)}`,
                search_menu_items: "/v1/tools/menu/search?q=MarkTool",
                compare_menu_items: `/v1/tools/compare/menu?itemIds=${fixture.menuItemIds.activeLatte},${fixture.menuItemIds.activeCroissant}`,
            }
            expect(Object.keys(matrix)).toHaveLength(17)
            for (const [tool, path] of Object.entries(matrix)) {
                const response = await app.handle(
                    new Request(`http://localhost${path}`),
                )
                expect({ tool, status: response.status }).toEqual({
                    tool,
                    status: 200,
                })
                expect(response.headers.get("content-type")).toContain(
                    "application/json",
                )
            }
        },
        30_000,
    )

    test.skipIf(databaseUrl === null)(
        "cafe menu returns compact public items with category filtering and honest truncation",
        async () => {
            const app = createApp({ databaseUrl: databaseUrl! })
            const response = await app.handle(
                new Request(
                    `http://localhost/v1/tools/cafes/${fixture.active.slug}/menu?limit=50`,
                ),
            )
            expect(response.status).toBe(200)
            const rawBody = await response.text()
            expect(Buffer.byteLength(rawBody, "utf8")).toBeLessThanOrEqual(
                TOOL_RESPONSE_CEILINGS.cafe_menu,
            )
            const body = JSON.parse(rawBody) as {
                slug: string
                name: string
                category: string | null
                items: Array<Record<string, unknown>>
                truncated: boolean
            }
            expect(body).toMatchObject({
                slug: fixture.active.slug,
                name: "Tool Active Cafe",
                category: null,
                truncated: false,
            })
            expect(body.items.map((item) => item.name)).toEqual([
                "MarkTool Espresso",
                "Tool Butter Croissant",
                "Tool House Latte",
            ])
            const latte = body.items.find(
                (item) => item.name === "Tool House Latte",
            )!
            expect(latte).toMatchObject({
                category: "Coffee",
                price: 150,
                description: "Steamed milk and espresso",
                is_signature: false,
            })
            const croissant = body.items.find(
                (item) => item.name === "Tool Butter Croissant",
            )!
            expect(croissant.description).toBe("Flaky pastry")
            expect(JSON.stringify(body)).not.toContain("Retired Mocha")
            assertNoMarkup(body)

            const pastry = await app.handle(
                new Request(
                    `http://localhost/v1/tools/cafes/${fixture.active.slug}/menu?category=Pastry`,
                ),
            )
            expect(pastry.status).toBe(200)
            const pastryBody = (await pastry.json()) as {
                category: string | null
                items: Array<Record<string, unknown>>
            }
            expect(pastryBody.category).toBe("Pastry")
            expect(pastryBody.items.map((item) => item.name)).toEqual([
                "Tool Butter Croissant",
            ])

            const capped = await app.handle(
                new Request(
                    `http://localhost/v1/tools/cafes/${fixture.menuMarker.slug}/menu?limit=50`,
                ),
            )
            expect(capped.status).toBe(200)
            const cappedRaw = await capped.text()
            expect(Buffer.byteLength(cappedRaw, "utf8")).toBeLessThanOrEqual(
                TOOL_RESPONSE_CEILINGS.cafe_menu,
            )
            const cappedBody = JSON.parse(cappedRaw) as {
                items: unknown[]
                truncated: boolean
            }
            expect(cappedBody.items).toHaveLength(TOOL_MAX_RESULTS)
            expect(cappedBody.truncated).toBe(true)

            for (const hidden of [
                fixture.testCafe,
                fixture.draftCafe,
                fixture.inactiveCafe,
            ]) {
                const hiddenResponse = await app.handle(
                    new Request(
                        `http://localhost/v1/tools/cafes/${hidden.slug}/menu`,
                    ),
                )
                expect(hiddenResponse.status).toBe(404)
            }
        },
    )

    test.skipIf(databaseUrl === null)(
        "cafe reviews are public-only, newest first, plain text, and hide private authors",
        async () => {
            const app = createApp({ databaseUrl: databaseUrl! })
            const response = await app.handle(
                new Request(
                    `http://localhost/v1/tools/cafes/${fixture.active.slug}/reviews?limit=50`,
                ),
            )
            expect(response.status).toBe(200)
            const rawBody = await response.text()
            expect(Buffer.byteLength(rawBody, "utf8")).toBeLessThanOrEqual(
                TOOL_RESPONSE_CEILINGS.cafe_reviews,
            )
            const body = JSON.parse(rawBody) as {
                slug: string
                name: string
                average_rating: number | null
                total_reviews: number
                reviews: Array<Record<string, any>>
                truncated: boolean
            }
            expect(body).toMatchObject({
                slug: fixture.active.slug,
                name: "Tool Active Cafe",
                average_rating: 4.5,
                total_reviews: 12,
                truncated: false,
            })
            expect(body.reviews.map((review) => review.id)).toEqual([
                fixture.reviewIds.newest,
                fixture.reviewIds.older,
            ])
            expect(body.reviews[0]).toMatchObject({
                rating: 5,
                comment: "Great coffee spot",
                verified_visit: true,
                likes: 0,
                created_at: "2026-12-02T10:00:00.000Z",
                author: {
                    display_name: fixture.reviewAuthorName,
                    username: fixture.reviewAuthorUsername,
                },
            })
            expect(body.reviews[1].author).toBeNull()
            const serialized = JSON.stringify(body)
            expect(serialized).not.toContain(fixture.reviewIds.pending)
            expect(serialized).not.toContain("Pending review hidden")
            expect(serialized).not.toContain(fixture.blogAuthorId)
            expect(serialized).not.toContain(fixture.blogAuthorUsername)
            expect(serialized).not.toContain("Private Tool Author")
            assertNoMarkup(body)

            const limited = await app.handle(
                new Request(
                    `http://localhost/v1/tools/cafes/${fixture.active.slug}/reviews?limit=1`,
                ),
            )
            expect(limited.status).toBe(200)
            const limitedBody = (await limited.json()) as {
                reviews: unknown[]
                truncated: boolean
            }
            expect(limitedBody.reviews).toHaveLength(1)
            expect(limitedBody.truncated).toBe(true)

            for (const hidden of [
                fixture.testCafe,
                fixture.draftCafe,
                fixture.inactiveCafe,
            ]) {
                const hiddenResponse = await app.handle(
                    new Request(
                        `http://localhost/v1/tools/cafes/${hidden.slug}/reviews`,
                    ),
                )
                expect(hiddenResponse.status).toBe(404)
            }
        },
    )

    test.skipIf(databaseUrl === null)(
        "cafe hours carry the compact weekly schedule and Manila open status",
        async () => {
            const app = createApp({ databaseUrl: databaseUrl! })
            const response = await app.handle(
                new Request(
                    `http://localhost/v1/tools/cafes/${fixture.hoursCafe.slug}/hours`,
                ),
            )
            expect(response.status).toBe(200)
            const rawBody = await response.text()
            expect(Buffer.byteLength(rawBody, "utf8")).toBeLessThanOrEqual(
                TOOL_RESPONSE_CEILINGS.cafe_hours,
            )
            const body = JSON.parse(rawBody) as {
                slug: string
                name: string
                schedule: Record<string, string>
                open_now: boolean
                timezone: string
            }
            expect(body).toMatchObject({
                slug: fixture.hoursCafe.slug,
                name: "Tool Hours Cafe",
                timezone: "Asia/Manila",
            })
            expect(body.schedule).toEqual({
                mon: "08:00-18:00",
                tue: "closed",
                wed: "20:00-02:00",
                thu: "24h",
                fri: "09:00-17:00",
                sat: "10:00-16:00",
                sun: "closed",
            })
            expect(typeof body.open_now).toBe("boolean")

            const always = await app.handle(
                new Request(
                    `http://localhost/v1/tools/cafes/${fixture.active.slug}/hours`,
                ),
            )
            expect(always.status).toBe(200)
            const alwaysBody = (await always.json()) as {
                schedule: Record<string, string>
                open_now: boolean
            }
            expect(alwaysBody.schedule).toEqual({
                mon: "24h",
                tue: "24h",
                wed: "24h",
                thu: "24h",
                fri: "24h",
                sat: "24h",
                sun: "24h",
            })
            expect(alwaysBody.open_now).toBe(true)

            for (const hidden of [
                fixture.testCafe,
                fixture.draftCafe,
                fixture.inactiveCafe,
            ]) {
                const hiddenResponse = await app.handle(
                    new Request(
                        `http://localhost/v1/tools/cafes/${hidden.slug}/hours`,
                    ),
                )
                expect(hiddenResponse.status).toBe(404)
            }
        },
    )

    test.skipIf(databaseUrl === null)(
        "upcoming events are published, upcoming, public-only, filtered, and truncated honestly",
        async () => {
            const app = createApp({ databaseUrl: databaseUrl! })
            const response = await app.handle(
                new Request(
                    `http://localhost/v1/tools/events?city=${encodeURIComponent(fixture.cities.events)}&limit=50`,
                ),
            )
            expect(response.status).toBe(200)
            const rawBody = await response.text()
            expect(Buffer.byteLength(rawBody, "utf8")).toBeLessThanOrEqual(
                TOOL_RESPONSE_CEILINGS.events,
            )
            const body = JSON.parse(rawBody) as Array<Record<string, any>>
            expect(body.map((event) => event.id)).toEqual([
                fixture.events.upcomingA,
                fixture.events.upcomingB,
            ])
            expect(body[0]).toMatchObject({
                title: "Tool Upcoming Coffee Fest",
                description: "Pour over event",
                start_date: "2099-01-01T02:00:00.000Z",
                city: fixture.cities.events,
                location_name: "Tool Festival Hall",
                ticket_link: "https://grounds.ph/events/tool-fest",
                is_national: false,
                cafe_slug: fixture.active.slug,
            })
            expect(body[1].cafe_slug).toBeNull()
            expect(response.headers.get("x-tool-truncated")).toBe("false")
            assertNoMarkup(body)

            const serialized = JSON.stringify(body)
            expect(serialized).not.toContain(fixture.events.testCafe)
            expect(serialized).not.toContain(fixture.events.draft)
            expect(serialized).not.toContain(fixture.events.past)
            expect(serialized).not.toContain(fixture.events.otherCity)

            const limited = await app.handle(
                new Request(
                    `http://localhost/v1/tools/events?city=${encodeURIComponent(fixture.cities.events)}&limit=1`,
                ),
            )
            expect(limited.status).toBe(200)
            const limitedBody = (await limited.json()) as unknown[]
            expect(limitedBody).toHaveLength(1)
            expect(limited.headers.get("x-tool-truncated")).toBe("true")
        },
    )

    test.skipIf(databaseUrl === null)(
        "hidden gems use cafes.is_hidden_gem and never a rating or tag heuristic",
        async () => {
            const app = createApp({ databaseUrl: databaseUrl! })
            const response = await app.handle(
                new Request(
                    `http://localhost/v1/tools/hidden-gems?city=${encodeURIComponent(fixture.cities.gems)}&limit=50`,
                ),
            )
            expect(response.status).toBe(200)
            const rawBody = await response.text()
            expect(Buffer.byteLength(rawBody, "utf8")).toBeLessThanOrEqual(
                TOOL_RESPONSE_CEILINGS.hidden_gems,
            )
            const body = JSON.parse(rawBody) as Array<Record<string, any>>
            expect(body.map((cafe) => cafe.slug)).toEqual([
                fixture.hiddenGemCafe.slug,
            ])
            expect(body[0]).toMatchObject({
                slug: fixture.hiddenGemCafe.slug,
                name: "Tool Hidden Gem Cafe",
                city: fixture.cities.gems,
                rating: 4.1,
                reviews: 4,
                finding_hint: "Behind the bakery",
            })
            expect(body[0].url).toBe(
                `https://grounds.ph/cafes/${fixture.hiddenGemCafe.slug}`,
            )
            expect(JSON.stringify(body)).not.toContain(fixture.notHiddenGemCafe.slug)
            expect(JSON.stringify(body)).not.toContain(fixture.testHiddenGemCafe.slug)
            assertNoMarkup(body)
            assertAbsoluteUrls(body)
        },
    )

    test.skipIf(databaseUrl === null)(
        "structured feature search filters real amenity, price, and style columns",
        async () => {
            const app = createApp({ databaseUrl: databaseUrl! })
            const exact = await app.handle(
                new Request(
                    `http://localhost/v1/tools/search/features?city=${encodeURIComponent(fixture.cities.features)}&features=wifi,sockets&price=premium&style=artisan&limit=50`,
                ),
            )
            expect(exact.status).toBe(200)
            const exactBody = (await exact.json()) as Array<Record<string, any>>
            expect(exactBody.map((cafe) => cafe.slug)).toEqual([
                fixture.featureCafe.slug,
            ])
            expect(exactBody[0]).toMatchObject({
                name: "Tool Feature Full Cafe",
                city: fixture.cities.features,
                price: "premium",
                rating: 4.4,
                open_now: true,
            })

            const noSubstring = await app.handle(
                new Request(
                    `http://localhost/v1/tools/search/features?city=${encodeURIComponent(fixture.cities.features)}&features=wifi,sockets&limit=50`,
                ),
            )
            expect(noSubstring.status).toBe(200)
            const noSubstringSlugs = (
                (await noSubstring.json()) as Array<{ slug: string }>
            ).map((cafe) => cafe.slug)
            expect(noSubstringSlugs).not.toContain(fixture.featureTagOnlyCafe.slug)
            expect(noSubstringSlugs).not.toContain(fixture.featureNoWifiCafe.slug)
            expect(noSubstringSlugs).not.toContain(
                fixture.topCafes.test.slug,
            )

            const capped = await app.handle(
                new Request(
                    `http://localhost/v1/tools/search/features?city=${encodeURIComponent(fixture.cities.features)}&features=wifi&limit=50`,
                ),
            )
            expect(capped.status).toBe(200)
            const cappedRaw = await capped.text()
            expect(Buffer.byteLength(cappedRaw, "utf8")).toBeLessThanOrEqual(
                TOOL_RESPONSE_CEILINGS.feature_search,
            )
            const cappedBody = JSON.parse(cappedRaw) as Array<{ slug: string }>
            expect(cappedBody).toHaveLength(TOOL_MAX_RESULTS)
            expect(capped.headers.get("x-tool-truncated")).toBe("true")

            const unknown = await app.handle(
                new Request(
                    `http://localhost/v1/tools/search/features?features=teleport`,
                ),
            )
            expect(unknown.status).toBe(422)
            const unknownBody = (await unknown.json()) as {
                error: { code: string }
            }
            expect(unknownBody.error.code).toBe("validation_failed")

            const emptyFilters = await app.handle(
                new Request("http://localhost/v1/tools/search/features"),
            )
            expect(emptyFilters.status).toBe(422)
        },
    )

    test.skipIf(databaseUrl === null)(
        "top rated filters by city and stays within the result and byte ceilings",
        async () => {
            const app = createApp({ databaseUrl: databaseUrl! })
            const response = await app.handle(
                new Request(
                    `http://localhost/v1/tools/top-rated?city=${encodeURIComponent(fixture.cities.top)}&limit=50`,
                ),
            )
            expect(response.status).toBe(200)
            const rawBody = await response.text()
            expect(Buffer.byteLength(rawBody, "utf8")).toBeLessThanOrEqual(
                TOOL_RESPONSE_CEILINGS.top_rated,
            )
            const body = JSON.parse(rawBody) as Array<Record<string, any>>
            expect(body.map((cafe) => cafe.slug)).toEqual([
                fixture.topCafes.high.slug,
                fixture.topCafes.mid.slug,
                fixture.topCafes.low.slug,
            ])
            expect(body.map((cafe) => cafe.rating)).toEqual([4.9, 4.5, 4])
            expect(JSON.stringify(body)).not.toContain(fixture.topCafes.test.slug)

            const capped = await app.handle(
                new Request(
                    `http://localhost/v1/tools/top-rated?city=${encodeURIComponent(fixture.cities.features)}&limit=50`,
                ),
            )
            expect(capped.status).toBe(200)
            const cappedBody = (await capped.json()) as unknown[]
            expect(cappedBody).toHaveLength(TOOL_MAX_RESULTS)
            expect(capped.headers.get("x-tool-truncated")).toBe("true")

            const missing = await app.handle(
                new Request("http://localhost/v1/tools/top-rated"),
            )
            expect(missing.status).toBe(422)

            const unknownCity = await app.handle(
                new Request(
                    "http://localhost/v1/tools/top-rated?city=DoesNotExistCity",
                ),
            )
            expect(unknownCity.status).toBe(200)
            expect(await unknownCity.json()).toEqual([])
        },
    )

    test.skipIf(databaseUrl === null)(
        "cities and cafe stats count only public cafes and stay bounded",
        async () => {
            const app = createApp({ databaseUrl: databaseUrl! })
            const citiesResponse = await app.handle(
                new Request("http://localhost/v1/tools/cities?limit=50"),
            )
            expect(citiesResponse.status).toBe(200)
            const citiesRaw = await citiesResponse.text()
            expect(Buffer.byteLength(citiesRaw, "utf8")).toBeLessThanOrEqual(
                TOOL_RESPONSE_CEILINGS.cities,
            )
            const cities = JSON.parse(citiesRaw) as Array<Record<string, any>>
            expect(cities.length).toBeLessThanOrEqual(TOOL_MAX_RESULTS)
            for (let index = 1; index < cities.length; index += 1) {
                expect(Number(cities[index - 1].count)).toBeGreaterThanOrEqual(
                    Number(cities[index].count),
                )
            }
            const featureCity = cities.find(
                (entry) => entry.city === fixture.cities.features,
            )
            expect(featureCity).toMatchObject({
                city: fixture.cities.features,
                province: "Metro Manila",
                count: 16,
            })
            expect(JSON.stringify(cities)).not.toContain(fixture.cities.testOnly)
            const citiesLimited = await app.handle(
                new Request("http://localhost/v1/tools/cities?limit=1"),
            )
            expect(citiesLimited.headers.get("x-tool-truncated")).toBe("true")
            expect(((await citiesLimited.json()) as unknown[]).length).toBe(1)

            const statsResponse = await app.handle(
                new Request(
                    `http://localhost/v1/tools/stats?city=${encodeURIComponent(fixture.cities.stats)}`,
                ),
            )
            expect(statsResponse.status).toBe(200)
            const statsRaw = await statsResponse.text()
            expect(Buffer.byteLength(statsRaw, "utf8")).toBeLessThanOrEqual(
                TOOL_RESPONSE_CEILINGS.cafe_stats,
            )
            const stats = JSON.parse(statsRaw) as Record<string, any>
            expect(stats).toEqual({
                scope: fixture.cities.stats,
                city: fixture.cities.stats,
                total_cafes: 2,
                total_cities: 1,
                average_rating: 4.5,
                cafes_with_wifi: 1,
                cafes_with_aircon: 0,
                cafes_pet_friendly: 0,
                cafes_work_friendly: 0,
                hidden_gems: 1,
                verified_cafes: 0,
            })

            const globalResponse = await app.handle(
                new Request("http://localhost/v1/tools/stats"),
            )
            expect(globalResponse.status).toBe(200)
            const globalRaw = await globalResponse.text()
            expect(Buffer.byteLength(globalRaw, "utf8")).toBeLessThanOrEqual(
                TOOL_RESPONSE_CEILINGS.cafe_stats,
            )
            const globalStats = JSON.parse(globalRaw) as Record<string, any>
            expect(globalStats.scope).toBe("all")
            expect(globalStats.city).toBeNull()
            expect(globalStats.total_cafes).toBeGreaterThanOrEqual(29)
            expect(globalStats.total_cities).toBeGreaterThanOrEqual(5)
            expect(globalStats.cafes_with_wifi).toBeGreaterThanOrEqual(14)
            expect(globalStats.hidden_gems).toBeGreaterThanOrEqual(2)
            expect(typeof globalStats.average_rating).toBe("number")
        },
    )

    test.skipIf(databaseUrl === null)(
        "compare cafes mirrors compact public summaries and hides non-public sides",
        async () => {
            const app = createApp({ databaseUrl: databaseUrl! })
            const response = await app.handle(
                new Request(
                    `http://localhost/v1/tools/compare/cafes?slugA=${fixture.featureCafe.slug}&slugB=${fixture.featureWifiOnlyCafe.slug}`,
                ),
            )
            expect(response.status).toBe(200)
            const rawBody = await response.text()
            expect(Buffer.byteLength(rawBody, "utf8")).toBeLessThanOrEqual(
                TOOL_RESPONSE_CEILINGS.compare_cafes,
            )
            const body = JSON.parse(rawBody) as {
                cafe_a: Record<string, any>
                cafe_b: Record<string, any>
            }
            expect(body.cafe_a).toMatchObject({
                slug: fixture.featureCafe.slug,
                name: "Tool Feature Full Cafe",
                city: fixture.cities.features,
                price: "premium",
                style: "artisan",
                rating: 4.4,
            })
            expect(body.cafe_a.amenities).toEqual([
                "wifi",
                "sockets",
                "aircon",
                "work-friendly",
            ])
            expect(body.cafe_a.url).toBe(
                `https://grounds.ph/cafes/${fixture.featureCafe.slug}`,
            )
            expect(body.cafe_b.amenities).toEqual(["wifi"])
            assertNoMarkup(body)

            const hidden = await app.handle(
                new Request(
                    `http://localhost/v1/tools/compare/cafes?slugA=${fixture.testCafe.slug}&slugB=${fixture.draftCafe.slug}`,
                ),
            )
            expect(hidden.status).toBe(200)
            expect(await hidden.json()).toEqual({
                cafe_a: null,
                cafe_b: null,
            })

            const missing = await app.handle(
                new Request(
                    `http://localhost/v1/tools/compare/cafes?slugA=${fixture.active.slug}`,
                ),
            )
            expect(missing.status).toBe(422)
        },
    )

    test.skipIf(databaseUrl === null)(
        "compare menu items validates ids, preserves order, and drops non-public items",
        async () => {
            const app = createApp({ databaseUrl: databaseUrl! })
            const response = await app.handle(
                new Request(
                    `http://localhost/v1/tools/compare/menu?itemIds=${fixture.menuItemIds.activeLatte},${fixture.menuItemIds.activeCroissant}`,
                ),
            )
            expect(response.status).toBe(200)
            const rawBody = await response.text()
            expect(Buffer.byteLength(rawBody, "utf8")).toBeLessThanOrEqual(
                TOOL_RESPONSE_CEILINGS.compare_menu_items,
            )
            const body = JSON.parse(rawBody) as {
                items: Array<Record<string, any>>
                price_range: { min: number; max: number } | null
                avg_price: number | null
            }
            expect(body.items.map((item) => item.id)).toEqual([
                fixture.menuItemIds.activeLatte,
                fixture.menuItemIds.activeCroissant,
            ])
            expect(body.items[0]).toMatchObject({
                id: fixture.menuItemIds.activeLatte,
                cafe_slug: fixture.active.slug,
                cafe_name: "Tool Active Cafe",
                name: "Tool House Latte",
                category: "Coffee",
                price: 150,
                description: "Steamed milk and espresso",
                is_signature: false,
            })
            expect(body.items[1].description).toBe("Flaky pastry")
            expect(body.price_range).toEqual({ min: 90, max: 150 })
            expect(body.avg_price).toBe(120)
            assertNoMarkup(body)

            const hidden = await app.handle(
                new Request(
                    `http://localhost/v1/tools/compare/menu?itemIds=${fixture.menuItemIds.activeLatte},${fixture.menuItemIds.testCafeItem},${fixture.menuItemIds.activeHidden}`,
                ),
            )
            expect(hidden.status).toBe(200)
            const hiddenBody = (await hidden.json()) as {
                items: Array<Record<string, any>>
                price_range: { min: number; max: number } | null
                avg_price: number | null
            }
            expect(hiddenBody.items.map((item) => item.id)).toEqual([
                fixture.menuItemIds.activeLatte,
            ])
            expect(hiddenBody.price_range).toEqual({ min: 150, max: 150 })
            expect(hiddenBody.avg_price).toBe(150)

            for (const query of [
                "itemIds=not-a-uuid,also-not",
                `itemIds=${fixture.menuItemIds.activeLatte}`,
                `itemIds=${fixture.menuItemIds.activeLatte},${fixture.menuItemIds.activeCroissant},${fixture.menuItemIds.activeHidden},${fixture.menuItemIds.menuMarkerLatte},${fixture.menuItemIds.testCafeItem}`,
                "",
            ]) {
                const invalid = await app.handle(
                    new Request(
                        `http://localhost/v1/tools/compare/menu?${query}`,
                    ),
                )
                expect(invalid.status).toBe(422)
            }
        },
    )

    test.skipIf(databaseUrl === null)(
        "grounds info is a static document with features and how-to guidance",
        async () => {
            const app = createApp({ databaseUrl: databaseUrl! })
            const response = await app.handle(
                new Request("http://localhost/v1/tools/grounds-info"),
            )
            expect(response.status).toBe(200)
            const rawBody = await response.text()
            expect(Buffer.byteLength(rawBody, "utf8")).toBeLessThanOrEqual(
                TOOL_RESPONSE_CEILINGS.grounds_info,
            )
            const body = JSON.parse(rawBody) as {
                platform: string
                url: string
                description: string
                features: Array<{ name: string; description: string }>
                how_to: Array<{ action: string; steps: string[] }>
                notes: string[]
            }
            expect(body.platform).toBe("GroundsPH")
            expect(body.url).toBe("https://grounds.ph")
            expect(body.description.length).toBeGreaterThan(20)
            expect(body.features.map((feature) => feature.name)).toContain(
                "Hidden Gems",
            )
            expect(body.features.map((feature) => feature.name)).toContain(
                "Events",
            )
            expect(
                body.how_to.find((entry) => entry.action === "Find a cafe")
                    ?.steps.length,
            ).toBeGreaterThan(0)
            expect(body.notes.length).toBeGreaterThan(0)
            assertNoMarkup(body)
        },
    )

})
