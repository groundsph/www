import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import {
    CAFES_CATALOGUE_REVALIDATE_SECONDS,
    loadCafesCatalogue,
} from "@/utils/seo/cafes-catalogue"

const FIXTURE_API_BASE = "https://api.fixture.test"
const originalFetch = globalThis.fetch
const originalConsoleError = console.error
const originalApiBaseUrl = process.env.API_BASE_URL
const originalPublicApiUrl = process.env.NEXT_PUBLIC_API_URL

const API_CAFE = {
    id: "11111111-1111-4111-8111-111111111111",
    name: "Alpha Roast",
    slug: "alpha-roast",
    thumbnail: "https://cdn.grounds.ph/cafes/alpha.webp",
    description: "A neighbourhood cafe.",
    address_display: "1 Main Street, Baguio",
    area: null,
    city_municipality: "Baguio",
    province: "Benguet",
    region: "Cordillera Administrative Region",
    lat: 16.4,
    lng: 120.6,
    price_level: "premium",
    coffee_style: "artisan",
    roaster: null,
    brew_methods: null,
    specialty: null,
    milk_options: null,
    tags: null,
    operating_hours: [],
    socials: [],
    phone: null,
    email: null,
    website_url: null,
    payment_methods: null,
    has_wifi: true,
    has_smoking: false,
    has_sockets: false,
    has_aircon: false,
    has_parking: false,
    has_outdoor_seating: false,
    has_indoor_seating: false,
    has_restroom: false,
    has_bidet: false,
    has_non_dairy: false,
    has_decaf: false,
    is_pet_friendly: false,
    is_work_friendly: false,
    serves_food: null,
    is_active: true,
    is_published: true,
    is_verified: true,
    is_claimed: false,
    owner_ids: null,
    contributor_id: null,
    featured_until: null,
    is_hidden_gem: false,
    finding_hint: null,
    is_chain: false,
    is_halal_certified: false,
    straw_type: "",
    straw_type_other: "",
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-02T00:00:00.000Z",
    average_rating: 4.6,
    total_reviews: 12,
}

const LOCATIONS = [
    {
        province: "Benguet",
        city: "Baguio",
        provinceSlug: "benguet",
        citySlug: "baguio",
        updatedAt: "2026-12-01T00:00:00.000Z",
    },
    {
        province: "Benguet",
        city: "La Trinidad",
        provinceSlug: "benguet",
        citySlug: "la-trinidad",
        updatedAt: "2026-12-01T00:00:00.000Z",
    },
]

interface FetchOptions {
    next?: { revalidate?: number }
    cache?: string
}

function mockApi(
    options: {
        failCafes?: boolean
        failSitemap?: boolean
        reject?: boolean
    } = {},
) {
    const calls: Array<{ url: URL; options: FetchOptions | undefined }> = []
    const fetchMock = mock((input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input))
        calls.push({ url, options: init as FetchOptions | undefined })
        if (options.reject) {
            return Promise.reject(new Error("connection refused"))
        }
        if (url.pathname === "/v1/cafes") {
            if (options.failCafes) {
                return Promise.resolve(
                    new Response("service unavailable", { status: 503 }),
                )
            }
            return Promise.resolve(
                new Response(
                    JSON.stringify({
                        data: [API_CAFE],
                        page: {
                            next_cursor: "cursor-1",
                            has_more: true,
                            limit: 10,
                        },
                        as_of: "2026-01-05T12:00:00.000Z",
                    }),
                    {
                        status: 200,
                        headers: { "content-type": "application/json" },
                    },
                ),
            )
        }
        if (url.pathname === "/v1/sitemap") {
            if (options.failSitemap) {
                return Promise.resolve(
                    new Response("service unavailable", { status: 503 }),
                )
            }
            return Promise.resolve(
                new Response(JSON.stringify({ locations: LOCATIONS }), {
                    status: 200,
                    headers: { "content-type": "application/json" },
                }),
            )
        }
        return Promise.reject(new Error(`Unexpected fetch: ${url}`))
    })
    globalThis.fetch = fetchMock as unknown as typeof fetch
    return { fetchMock, calls }
}

beforeEach(() => {
    process.env.API_BASE_URL = FIXTURE_API_BASE
    process.env.NEXT_PUBLIC_API_URL = ""
    console.error = mock(() => {})
})

afterEach(() => {
    globalThis.fetch = originalFetch
    console.error = originalConsoleError
    if (originalApiBaseUrl === undefined) delete process.env.API_BASE_URL
    else process.env.API_BASE_URL = originalApiBaseUrl
    if (originalPublicApiUrl === undefined) delete process.env.NEXT_PUBLIC_API_URL
    else process.env.NEXT_PUBLIC_API_URL = originalPublicApiUrl
})

describe("server catalogue data", () => {
    it("fetches the finder's first page and the city list with a cache lifetime of at most 5 minutes", async () => {
        expect(CAFES_CATALOGUE_REVALIDATE_SECONDS).toBeGreaterThan(0)
        expect(CAFES_CATALOGUE_REVALIDATE_SECONDS).toBeLessThanOrEqual(300)

        const { calls } = mockApi()
        const result = await loadCafesCatalogue()

        expect(result.ok).toBe(true)
        if (!result.ok) return

        expect(result.data.initialPage.cafes.map((cafe) => cafe.slug)).toEqual([
            "alpha-roast",
        ])
        expect(result.data.initialPage.hasMore).toBe(true)
        expect(result.data.initialPage.nextCursor).toBe("cursor-1")
        expect(result.data.initialPage.asOf).toBe("2026-01-05T12:00:00.000Z")
        expect(result.data.cities.map((city) => city.citySlug)).toEqual([
            "baguio",
            "la-trinidad",
        ])

        const cafesCall = calls.find((call) => call.url.pathname === "/v1/cafes")
        expect(cafesCall).toBeTruthy()
        expect(cafesCall?.url.origin).toBe(FIXTURE_API_BASE)
        expect(Array.from(cafesCall?.url.searchParams.entries() ?? [])).toEqual([
            ["sort", "recommended"],
            ["limit", "10"],
        ])
        expect(cafesCall?.options?.next?.revalidate).toBe(
            CAFES_CATALOGUE_REVALIDATE_SECONDS,
        )
        expect(cafesCall?.options?.next?.revalidate).toBeLessThanOrEqual(300)
        expect(cafesCall?.options?.cache).not.toBe("no-store")

        const sitemapCall = calls.find(
            (call) => call.url.pathname === "/v1/sitemap",
        )
        expect(sitemapCall?.options?.next?.revalidate).toBe(
            CAFES_CATALOGUE_REVALIDATE_SECONDS,
        )
        expect(sitemapCall?.options?.next?.revalidate).toBeLessThanOrEqual(300)
        expect(sitemapCall?.options?.cache).not.toBe("no-store")
    })

    it("reports failure when the first-page request fails instead of returning an empty list", async () => {
        mockApi({ failCafes: true })

        await expect(loadCafesCatalogue()).resolves.toEqual({ ok: false })
    })

    it("reports failure when the city list request fails", async () => {
        mockApi({ failSitemap: true })

        await expect(loadCafesCatalogue()).resolves.toEqual({ ok: false })
    })

    it("reports failure when the API rejects", async () => {
        mockApi({ reject: true })

        await expect(loadCafesCatalogue()).resolves.toEqual({ ok: false })
    })

    it("never falls back to the database", () => {
        const helperSource = readFileSync(
            path.join(process.cwd(), "utils/seo/cafes-catalogue.ts"),
            "utf8",
        )
        const pageSource = readFileSync(
            path.join(process.cwd(), "app/cafes/page.tsx"),
            "utf8",
        )

        for (const source of [helperSource, pageSource]) {
            expect(source).not.toContain("@/db")
            expect(source).not.toContain("drizzle-orm")
            expect(source).not.toContain("getAllCafes")
        }
    })
})
