import { afterEach, describe, expect, it, mock } from "bun:test"
import { NextRequest } from "next/server"

const originalFetch = globalThis.fetch

function cityCafeRow(overrides: {
    id: string
    slug: string
    name: string
    city_municipality: string
}) {
    return {
        id: overrides.id,
        slug: overrides.slug,
        name: overrides.name,
        thumbnail: "https://cdn.grounds.ph/cafes/placeholder.webp",
        description: null,
        address_display: "1 Main Street, Cagayan de Oro",
        city_municipality: overrides.city_municipality,
        province: "Misamis Oriental",
        price_level: "premium",
        coffee_style: null,
        roaster: null,
        average_rating: 4.5,
        total_reviews: 10,
        operating_hours: [],
        specialty: null,
        tags: null,
        has_wifi: true,
        has_smoking: false,
        has_sockets: false,
        has_parking: false,
        has_aircon: false,
        is_pet_friendly: false,
        has_outdoor_seating: false,
        has_indoor_seating: false,
        has_restroom: false,
        has_bidet: false,
        has_non_dairy: false,
        has_decaf: false,
        is_work_friendly: false,
        is_verified: true,
        is_hidden_gem: false,
        is_chain: false,
    }
}

const CANONICAL_ROWS = [
    cityCafeRow({
        id: "11111111-1111-4111-8111-111111111111",
        slug: "alpha-roast",
        name: "Alpha Roast",
        city_municipality: "Cagayan de Oro",
    }),
    cityCafeRow({
        id: "22222222-2222-4222-8222-222222222222",
        slug: "beta-brew",
        name: "Beta Brew",
        city_municipality: "Cagayan de Oro City",
    }),
]

function mockCityListing(rows: unknown[] = CANONICAL_ROWS) {
    const fetchMock = mock((input: RequestInfo | URL) => {
        const url = new URL(String(input))
        if (url.pathname.startsWith("/v1/cafes/locations/")) {
            return Promise.resolve(
                new Response(JSON.stringify(rows), {
                    status: 200,
                    headers: { "content-type": "application/json" },
                }),
            )
        }
        return Promise.reject(new Error(`Unexpected fetch: ${url}`))
    })
    globalThis.fetch = fetchMock as unknown as typeof fetch
    return fetchMock
}

function requestFor(pathname: string): NextRequest {
    return new NextRequest(`https://localhost:3000${pathname}`)
}

import { proxy } from "@/proxy"

afterEach(() => {
    globalThis.fetch = originalFetch
})

describe("canonical city redirect", () => {
    it("permanently redirects a variant city slug to the canonical slug with 301", async () => {
        mockCityListing()

        const response = await proxy(
            requestFor(
                "/cafes/location/misamis-oriental/cagayan-de-oro-city",
            ),
        )

        expect(response.status).toBe(301)
        const location = response.headers.get("location")
        expect(location).not.toBeNull()
        expect(new URL(location!).pathname).toBe(
            "/cafes/location/misamis-oriental/cagayan-de-oro",
        )
    })

    it("leaves the canonical city URL alone", async () => {
        mockCityListing()

        const response = await proxy(
            requestFor("/cafes/location/misamis-oriental/cagayan-de-oro"),
        )

        expect(response.status).toBe(200)
        expect(response.headers.get("location")).toBeNull()
    })

    it("lets the page answer an unknown city instead of redirecting it", async () => {
        mockCityListing([])

        const response = await proxy(
            requestFor("/cafes/location/misamis-oriental/nowhere"),
        )

        expect(response.status).toBe(200)
        expect(response.headers.get("location")).toBeNull()
    })

    it("never redirects an unmatched city slug to another city returned by the API", async () => {
        mockCityListing()

        const response = await proxy(
            requestFor("/cafes/location/misamis-oriental/nowhere"),
        )

        expect(response.status).toBe(200)
        expect(response.headers.get("location")).toBeNull()
    })

    it("lets the page render its error state when the API is unreachable", async () => {
        globalThis.fetch = mock(() =>
            Promise.reject(new Error("connection refused")),
        ) as unknown as typeof fetch

        const response = await proxy(
            requestFor(
                "/cafes/location/misamis-oriental/cagayan-de-oro-city",
            ),
        )

        expect(response.status).toBe(200)
        expect(response.headers.get("location")).toBeNull()
    })
})
