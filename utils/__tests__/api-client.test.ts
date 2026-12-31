import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import {
    ApiClientError,
    CAFE_LIST_RESPONSE_FIELDS,
    listCafes,
    reverseGeocode,
    type ListCafesParams,
} from "@/utils/api-client"

const FIXTURE_API_BASE = "https://api.fixture.test"
const originalFetch = globalThis.fetch
const originalApiBaseUrl = process.env.API_BASE_URL
const originalPublicApiUrl = process.env.NEXT_PUBLIC_API_URL

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
    })
}

const API_CAFE = {
    id: "11111111-1111-4111-8111-111111111111",
    name: "Man•apsol - Baguio",
    slug: "manapsol-baguio",
    thumbnail: "https://cdn.grounds.ph/cafe.webp",
    description: "A cafe in Baguio.",
    address_display: "23 Brent Rd, Baguio",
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
    specialty: ["specialty_coffee"],
    milk_options: null,
    tags: ["cozy"],
    operating_hours: [{ day: "mon", open: "08:00", close: "19:00" }],
    socials: [],
    phone: null,
    email: null,
    website_url: null,
    payment_methods: null,
    has_wifi: true,
    has_smoking: false,
    has_sockets: true,
    has_aircon: false,
    has_parking: true,
    has_outdoor_seating: false,
    has_indoor_seating: false,
    has_restroom: false,
    has_bidet: false,
    has_non_dairy: false,
    has_decaf: false,
    is_pet_friendly: false,
    is_work_friendly: true,
    serves_food: true,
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
    total_reviews: 42,
} as const

const LIST_BODY = {
    data: [API_CAFE],
    page: { next_cursor: null, has_more: false, limit: 10 },
}

function lastFetchUrl(fetchMock: ReturnType<typeof mock>): URL {
    const call = fetchMock.mock.calls[0]
    return new URL(String(call?.[0]))
}

beforeEach(() => {
    process.env.API_BASE_URL = ""
    process.env.NEXT_PUBLIC_API_URL = FIXTURE_API_BASE
})

afterEach(() => {
    globalThis.fetch = originalFetch
    if (originalApiBaseUrl === undefined) delete process.env.API_BASE_URL
    else process.env.API_BASE_URL = originalApiBaseUrl
    if (originalPublicApiUrl === undefined) delete process.env.NEXT_PUBLIC_API_URL
    else process.env.NEXT_PUBLIC_API_URL = originalPublicApiUrl
})

const FILTER_TABLE: Array<{
    finder: string
    param: string
    request: ListCafesParams
    expected: Array<[string, string]>
}> = [
    {
        finder: "search",
        param: "search",
        request: { search: "coffee baguio" },
        expected: [["search", "coffee baguio"]],
    },
    {
        finder: "has_wifi",
        param: "has_wifi",
        request: { has_wifi: true },
        expected: [["has_wifi", "true"]],
    },
    {
        finder: "has_smoking",
        param: "has_smoking",
        request: { has_smoking: true },
        expected: [["has_smoking", "true"]],
    },
    {
        finder: "has_sockets",
        param: "has_sockets",
        request: { has_sockets: true },
        expected: [["has_sockets", "true"]],
    },
    {
        finder: "has_parking",
        param: "has_parking",
        request: { has_parking: true },
        expected: [["has_parking", "true"]],
    },
    {
        finder: "has_aircon",
        param: "has_aircon",
        request: { has_aircon: true },
        expected: [["has_aircon", "true"]],
    },
    {
        finder: "is_pet_friendly",
        param: "is_pet_friendly",
        request: { is_pet_friendly: true },
        expected: [["is_pet_friendly", "true"]],
    },
    {
        finder: "has_outdoor_seating",
        param: "has_outdoor_seating",
        request: { has_outdoor_seating: true },
        expected: [["has_outdoor_seating", "true"]],
    },
    {
        finder: "has_indoor_seating",
        param: "has_indoor_seating",
        request: { has_indoor_seating: true },
        expected: [["has_indoor_seating", "true"]],
    },
    {
        finder: "has_restroom",
        param: "has_restroom",
        request: { has_restroom: true },
        expected: [["has_restroom", "true"]],
    },
    {
        finder: "has_bidet",
        param: "has_bidet",
        request: { has_bidet: true },
        expected: [["has_bidet", "true"]],
    },
    {
        finder: "has_non_dairy",
        param: "has_non_dairy",
        request: { has_non_dairy: true },
        expected: [["has_non_dairy", "true"]],
    },
    {
        finder: "has_decaf",
        param: "has_decaf",
        request: { has_decaf: true },
        expected: [["has_decaf", "true"]],
    },
    {
        finder: "is_work_friendly",
        param: "is_work_friendly",
        request: { is_work_friendly: true },
        expected: [["is_work_friendly", "true"]],
    },
    {
        finder: "is_24_7",
        param: "is_24_7",
        request: { is_24_7: true },
        expected: [["is_24_7", "true"]],
    },
    {
        finder: "open_now",
        param: "open_now",
        request: { open_now: true },
        expected: [["open_now", "true"]],
    },
    {
        finder: "is_halal_certified",
        param: "is_halal_certified",
        request: { is_halal_certified: true },
        expected: [["is_halal_certified", "true"]],
    },
    {
        finder: "price_level",
        param: "price_level",
        request: { price_level: "premium" },
        expected: [["price_level", "premium"]],
    },
    {
        finder: "coffee_style",
        param: "coffee_style",
        request: { coffee_style: "artisan" },
        expected: [["coffee_style", "artisan"]],
    },
    {
        finder: "region",
        param: "region",
        request: { region: "Cordillera Administrative Region" },
        expected: [["region", "Cordillera Administrative Region"]],
    },
    {
        finder: "near_me.city",
        param: "near_me_city",
        request: { near_me: { city: "Baguio" } },
        expected: [["near_me_city", "Baguio"]],
    },
    {
        finder: "near_me.province",
        param: "near_me_province",
        request: { near_me: { province: "Benguet" } },
        expected: [["near_me_province", "Benguet"]],
    },
    {
        finder: "near_me.region",
        param: "near_me_region",
        request: { near_me: { region: "Cordillera Administrative Region" } },
        expected: [["near_me_region", "Cordillera Administrative Region"]],
    },
    {
        finder: "tags",
        param: "tags",
        request: { tags: ["cozy", "minimalist"] },
        expected: [
            ["tags", "cozy"],
            ["tags", "minimalist"],
        ],
    },
    {
        finder: "payment_methods",
        param: "payment_methods",
        request: { payment_methods: ["card", "gcash"] },
        expected: [
            ["payment_methods", "card"],
            ["payment_methods", "gcash"],
        ],
    },
    {
        finder: "include_chains",
        param: "include_chains",
        request: { include_chains: true },
        expected: [["include_chains", "true"]],
    },
    {
        finder: "exclude_hidden_gems",
        param: "exclude_hidden_gems",
        request: { exclude_hidden_gems: true },
        expected: [["exclude_hidden_gems", "true"]],
    },
    {
        finder: "sort",
        param: "sort",
        request: { sort: "rating" },
        expected: [["sort", "rating"]],
    },
    {
        finder: "limit",
        param: "limit",
        request: { limit: 10 },
        expected: [["limit", "10"]],
    },
    {
        finder: "cursor",
        param: "cursor",
        request: { cursor: "cursor-1" },
        expected: [["cursor", "cursor-1"]],
    },
    {
        finder: "as_of",
        param: "as_of",
        request: { as_of: "2026-01-05T12:00:00+08:00" },
        expected: [["as_of", "2026-01-05T12:00:00+08:00"]],
    },
]

describe("browser API client: catalogue list request", () => {
    it("maps every finder filter, open_now, near-me, sort and search to its API query parameter", async () => {
        for (const row of FILTER_TABLE) {
            const fetchMock = mock(async () => jsonResponse(LIST_BODY))
            globalThis.fetch = fetchMock as unknown as typeof fetch

            await listCafes(row.request)

            const url = lastFetchUrl(fetchMock)
            expect(url.origin).toBe(FIXTURE_API_BASE)
            expect(url.pathname).toBe("/v1/cafes")
            expect(Array.from(url.searchParams.entries())).toEqual(row.expected)
        }
    })

    it("omits filters that are off or blank", async () => {
        const fetchMock = mock(async () => jsonResponse(LIST_BODY))
        globalThis.fetch = fetchMock as unknown as typeof fetch

        await listCafes({
            search: "   ",
            has_wifi: false,
            open_now: false,
            near_me: {},
            tags: [],
            payment_methods: [],
        })

        const url = lastFetchUrl(fetchMock)
        expect(Array.from(url.searchParams.entries())).toEqual([])
    })

    it("returns the typed page and maps every cafe the contract exposes", async () => {
        globalThis.fetch = mock(async () =>
            jsonResponse({
                data: [API_CAFE],
                page: { next_cursor: "next-page", has_more: true, limit: 10 },
                as_of: "2026-01-05T12:00:00.000Z",
            }),
        ) as unknown as typeof fetch

        const page = await listCafes({ open_now: true, limit: 10 })

        expect(page.nextCursor).toBe("next-page")
        expect(page.hasMore).toBe(true)
        expect(page.limit).toBe(10)
        expect(page.asOf).toBe("2026-01-05T12:00:00.000Z")
        expect(page.cafes).toHaveLength(1)
        expect(page.cafes[0]).toMatchObject({
            id: API_CAFE.id,
            name: API_CAFE.name,
            slug: API_CAFE.slug,
            city_municipality: "Baguio",
            average_rating: 4.6,
            total_reviews: 42,
        })
        expect(page.cafes[0]?.gallery).toBeNull()
    })

    it("maps an HTTP failure to a typed ApiClientError", async () => {
        globalThis.fetch = mock(async () =>
            jsonResponse(
                {
                    error: {
                        code: "rate_limited",
                        message: "Too many requests.",
                        details: {},
                        retryable: true,
                    },
                },
                429,
            ),
        ) as unknown as typeof fetch

        await expect(listCafes({})).rejects.toMatchObject({
            name: "ApiClientError",
            kind: "http",
            status: 429,
            code: "rate_limited",
        })
    })

    it("rejects a list item missing any contract field as an invalid response", async () => {
        for (const field of CAFE_LIST_RESPONSE_FIELDS.cafe) {
            const incomplete: Record<string, unknown> = { ...API_CAFE }
            delete incomplete[field]
            globalThis.fetch = mock(async () =>
                jsonResponse({
                    data: [incomplete],
                    page: { next_cursor: null, has_more: false, limit: 10 },
                }),
            ) as unknown as typeof fetch

            await expect(listCafes({})).rejects.toMatchObject({
                name: "ApiClientError",
                kind: "invalid_response",
            })
        }
    })

    it("rejects a list item whose contract field has the wrong shape", async () => {
        const malformed = { ...API_CAFE, address_display: 42 }
        globalThis.fetch = mock(async () =>
            jsonResponse({
                data: [malformed],
                page: { next_cursor: null, has_more: false, limit: 10 },
            }),
        ) as unknown as typeof fetch

        await expect(listCafes({})).rejects.toMatchObject({
            name: "ApiClientError",
            kind: "invalid_response",
        })
    })

    it("maps a network failure to a typed ApiClientError", async () => {
        globalThis.fetch = mock(async () => {
            throw new TypeError("Failed to fetch")
        }) as unknown as typeof fetch

        const error = await listCafes({}).catch((caught) => caught)
        expect(error).toBeInstanceOf(ApiClientError)
        expect(error.kind).toBe("network")
    })

    it("maps an invalid response body to a typed ApiClientError", async () => {
        globalThis.fetch = mock(async () =>
            jsonResponse({ data: "not-an-array" }),
        ) as unknown as typeof fetch

        await expect(listCafes({})).rejects.toMatchObject({
            name: "ApiClientError",
            kind: "invalid_response",
        })
    })
})

describe("browser API client: reverse geocoding", () => {
    it("calls the API reverse endpoint and never Nominatim", async () => {
        const fetchMock = mock(async () =>
            jsonResponse({
                success: true,
                data: {
                    region: "Cordillera Administrative Region",
                    province: "Benguet",
                    city: "Baguio",
                    area: null,
                    fullAddress: "Baguio, Benguet, Philippines",
                },
            }),
        )
        globalThis.fetch = fetchMock as unknown as typeof fetch

        const location = await reverseGeocode(16.4023, 120.596)

        const url = lastFetchUrl(fetchMock)
        expect(url.origin).toBe(FIXTURE_API_BASE)
        expect(url.pathname).toBe("/v1/explore/locations/reverse")
        expect(url.searchParams.get("lat")).toBe("16.4023")
        expect(url.searchParams.get("lng")).toBe("120.596")
        for (const call of fetchMock.mock.calls) {
            expect(String(call[0])).not.toContain("nominatim")
        }
        expect(location).toEqual({
            region: "Cordillera Administrative Region",
            province: "Benguet",
            city: "Baguio",
            area: null,
            fullAddress: "Baguio, Benguet, Philippines",
        })
    })

    it("maps a rate-limited reverse lookup to a typed ApiClientError", async () => {
        globalThis.fetch = mock(async () =>
            jsonResponse(
                {
                    error: {
                        code: "rate_limited",
                        message: "Too many requests.",
                        details: {},
                        retryable: true,
                    },
                },
                429,
            ),
        ) as unknown as typeof fetch

        await expect(reverseGeocode(16.4023, 120.596)).rejects.toMatchObject({
            name: "ApiClientError",
            status: 429,
            code: "rate_limited",
        })
    })

    it("maps a provider failure envelope to a typed ApiClientError", async () => {
        globalThis.fetch = mock(async () =>
            jsonResponse({ success: false, error: "Nominatim API error" }),
        ) as unknown as typeof fetch

        await expect(reverseGeocode(16.4023, 120.596)).rejects.toMatchObject({
            name: "ApiClientError",
            code: "reverse_geocode_failed",
        })
    })
})

describe("browser API client: origin ownership", () => {
    it("defines the API origin only in utils/api-base-url.ts", () => {
        const dirs = ["app", "components", "utils", "hooks", "lib"]
        const violations: string[] = []

        const walk = (dir: string) => {
            for (const entry of readdir(dir)) {
                if (entry.name === "node_modules" || entry.name === "__tests__") continue
                const fullPath = join(dir, entry.name)
                if (entry.isDirectory()) {
                    walk(fullPath)
                    continue
                }
                if (!/\.(tsx?|jsx?)$/.test(entry.name)) continue
                if (fullPath === join(process.cwd(), "utils/api-base-url.ts")) continue
                const source = readFileSync(fullPath, "utf8")
                if (/api\.grounds\.ph|localhost:3001/.test(source)) {
                    violations.push(fullPath)
                }
            }
        }

        for (const dir of dirs) walk(join(process.cwd(), dir))

        expect(violations).toEqual([])
    })

    it("keeps browser requests to Nominatim out of the finder and its client", () => {
        const finder = readFileSync(
            join(process.cwd(), "components/cafe/CafesPageClient.tsx"),
            "utf8",
        )
        const client = readFileSync(
            join(process.cwd(), "utils/api-client.ts"),
            "utf8",
        )
        expect(finder).not.toContain("nominatim.openstreetmap.org")
        expect(client).not.toContain("nominatim.openstreetmap.org")
    })
})

function readdir(path: string) {
    return readdirSync(path, { withFileTypes: true })
}
