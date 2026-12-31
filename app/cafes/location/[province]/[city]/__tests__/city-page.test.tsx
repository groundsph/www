import { afterEach, describe, expect, it, mock, setSystemTime } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import type { CafeWithRatings } from "@/utils/types/extra"

mock.module("next/image", () => ({
    default: ({ src, alt, className, loading }: Record<string, unknown>) =>
        createElement("img", {
            src: String(src),
            alt: String(alt),
            className,
            loading,
        }),
}))

mock.module("next/navigation", () => ({
    notFound: () => {
        throw new Error("NEXT_HTTP_ERROR_FALLBACK;404")
    },
    permanentRedirect: (url: string) => {
        throw new Error(`NEXT_REDIRECT;replace;${url};308`)
    },
}))

import CityLandingPage, {
    generateMetadata,
} from "@/app/cafes/location/[province]/[city]/page"

const HOURS_24: CafeWithRatings["operating_hours"] = [
    { day: "mon", open: "00:00", close: "00:00", is_24_hours: true },
    { day: "tue", open: "00:00", close: "00:00", is_24_hours: true },
    { day: "wed", open: "00:00", close: "00:00", is_24_hours: true },
    { day: "thu", open: "00:00", close: "00:00", is_24_hours: true },
    { day: "fri", open: "00:00", close: "00:00", is_24_hours: true },
    { day: "sat", open: "00:00", close: "00:00", is_24_hours: true },
    { day: "sun", open: "00:00", close: "00:00", is_24_hours: true },
]

function apiCafe(overrides: Partial<CafeWithRatings> & { name: string; slug: string; id: string }): CafeWithRatings {
    return {
        description: "A neighbourhood cafe.",
        address_display: "1 Main Street, Cagayan de Oro",
        area: null,
        city_municipality: "Cagayan de Oro",
        province: "Misamis Oriental",
        region: "Northern Mindanao",
        lat: 8.48,
        lng: 124.65,
        thumbnail: "https://cdn.grounds.ph/cafes/placeholder.webp",
        gallery: null,
        operating_hours: HOURS_24,
        socials: [],
        is_active: true,
        is_published: true,
        is_verified: true,
        is_claimed: false,
        owner_ids: null,
        contributor_id: null,
        price_level: "premium",
        coffee_style: "artisan",
        has_wifi: false,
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
        serves_food: true,
        is_hidden_gem: false,
        finding_hint: null,
        is_chain: false,
        is_halal_certified: false,
        straw_type: null,
        straw_type_other: null,
        badge_stamp_url: null,
        brew_methods: null,
        created_at: null,
        updated_at: null,
        email: null,
        featured_until: null,
        milk_options: null,
        payment_methods: null,
        phone: null,
        roaster: null,
        specialty: null,
        tags: null,
        website_url: null,
        average_rating: 4.5,
        total_reviews: 10,
        ...overrides,
    }
}

const CAFES: CafeWithRatings[] = [
    apiCafe({
        id: "11111111-1111-4111-8111-111111111111",
        slug: "alpha-roast",
        name: "Alpha Roast",
        thumbnail: "https://cdn.grounds.ph/cafes/alpha.webp",
        has_wifi: true,
        has_sockets: true,
        is_work_friendly: true,
        is_pet_friendly: false,
        price_level: "premium",
        average_rating: 4.6,
        total_reviews: 42,
    }),
    apiCafe({
        id: "22222222-2222-4222-8222-222222222222",
        slug: "beta-brew",
        name: "Beta Brew",
        city_municipality: "Cagayan de Oro City",
        thumbnail: "https://cdn.grounds.ph/cafes/beta.webp",
        has_wifi: true,
        has_sockets: false,
        is_work_friendly: false,
        is_pet_friendly: true,
        price_level: "budget",
    }),
    apiCafe({
        id: "33333333-3333-4333-8333-333333333333",
        slug: "gamma-cup",
        name: "Gamma Cup",
        thumbnail: "https://cdn.grounds.ph/cafes/gamma.webp",
        has_wifi: false,
        has_sockets: true,
        is_work_friendly: false,
        is_pet_friendly: true,
        price_level: "mid",
    }),
]

const LOCATIONS = [
    {
        province: "Misamis Oriental",
        city: "Cagayan de Oro",
        provinceSlug: "misamis-oriental",
        citySlug: "cagayan-de-oro",
        updatedAt: "2026-12-01T00:00:00.000Z",
    },
    {
        province: "Misamis Oriental",
        city: "Tagoloan",
        provinceSlug: "misamis-oriental",
        citySlug: "tagoloan",
        updatedAt: "2026-12-01T00:00:00.000Z",
    },
    {
        province: "Misamis Oriental",
        city: "Opol",
        provinceSlug: "misamis-oriental",
        citySlug: "opol",
        updatedAt: "2026-12-01T00:00:00.000Z",
    },
    {
        province: "Cebu",
        city: "Cebu City",
        provinceSlug: "cebu",
        citySlug: "cebu-city",
        updatedAt: "2026-12-01T00:00:00.000Z",
    },
]

const originalFetch = globalThis.fetch
const originalConsoleError = console.error

interface MockApiOptions {
    cafes?: unknown[]
    locations?: typeof LOCATIONS
    failCafes?: boolean
    failSitemap?: boolean
}

function mockApi(options: MockApiOptions = {}) {
    const {
        cafes = CAFES,
        locations = LOCATIONS,
        failCafes = false,
        failSitemap = false,
    } = options

    const fetchMock = mock((input: RequestInfo | URL) => {
        const url = new URL(String(input))
        if (url.pathname.startsWith("/v1/cafes/locations/")) {
            if (failCafes) {
                return Promise.resolve(new Response("service unavailable", { status: 503 }))
            }
            return Promise.resolve(
                new Response(JSON.stringify(cafes), {
                    status: 200,
                    headers: { "content-type": "application/json" },
                }),
            )
        }
        if (url.pathname === "/v1/sitemap") {
            if (failSitemap) {
                return Promise.resolve(new Response("service unavailable", { status: 503 }))
            }
            return Promise.resolve(
                new Response(JSON.stringify({ locations }), {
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

async function renderCityPage(
    province = "misamis-oriental",
    city = "cagayan-de-oro",
): Promise<string> {
    const element = await CityLandingPage({
        params: Promise.resolve({ province, city }),
    })
    return renderToStaticMarkup(element)
}

afterEach(() => {
    setSystemTime()
    globalThis.fetch = originalFetch
    console.error = originalConsoleError
})

describe("city landing page — cookieless HTML", () => {
    it("lists every cafe of the canonical city as a full card linking to the cafe", async () => {
        console.error = mock(() => {})
        mockApi()

        const html = await renderCityPage()

        for (const cafe of CAFES) {
            expect(html).toContain(`href="/cafes/${cafe.slug}"`)
            expect(html).toContain(`data-cafe-slug="${cafe.slug}"`)
            expect(html).toContain(cafe.name)
        }
        expect(html).toContain(
            'src="https://cdn.grounds.ph/cafes/alpha.webp"',
        )
        expect(html).toContain("₱ ₱ ₱")
        expect(html).toContain("4.6")
        expect(html).toContain("(42 reviews)")
        expect(html).toContain("Open 24 Hours")
        expect(html).toContain('title="WiFi"')
        expect(html).toContain('title="Power Outlets"')
        expect(html).toContain('title="Work Friendly"')
        expect(html).toContain('title="Pet Friendly"')
        expect(html).toContain("rounded-xl border-2 border-text/5")
        expect(html).toContain("flex flex-col-reverse md:flex-row")
    })

    it("lists a cafe whose is_verified is null without the verified badge", async () => {
        console.error = mock(() => {})
        const unverified = apiCafe({
            id: "44444444-4444-4444-8444-444444444444",
            slug: "unverified-roast",
            name: "Unverified Roast",
            is_verified: null,
            thumbnail: "https://cdn.grounds.ph/cafes/unverified.webp",
        })
        mockApi({ cafes: [unverified, CAFES[0]] })

        const html = await renderCityPage()

        expect(html).not.toContain('id="city-error"')
        expect(html).toContain('data-cafe-slug="unverified-roast"')
        expect(html).toContain("Unverified Roast")
        expect(html.match(/lucide-badge-check/g)?.length).toBe(1)
    })

    it("renders the server markup without any client script dependency", async () => {
        console.error = mock(() => {})
        mockApi()

        const html = await renderCityPage()

        expect(html).not.toContain("<script src=")
        expect(html).not.toContain('type="module"')
        expect(html).toContain('type="application/ld+json"')
    })

    it("writes the accurate WiFi, outlet, work and pet counts into the lede", async () => {
        console.error = mock(() => {})
        mockApi()

        const html = await renderCityPage()

        expect(html).toContain(
            "Looking for a cafe in Cagayan de Oro? GroundsPH lists 3 cafes in Cagayan de Oro, Misamis Oriental, including 2 with WiFi, 2 with power outlets, 1 that is work-friendly and 2 that are pet-friendly.",
        )
    })

    it("links every other city in the province and omits the current city and other provinces", async () => {
        console.error = mock(() => {})
        mockApi()

        const html = await renderCityPage()

        expect(html).toContain("Other cities in Misamis Oriental")
        expect(html).toContain(
            'href="/cafes/location/misamis-oriental/tagoloan"',
        )
        expect(html).toContain('href="/cafes/location/misamis-oriental/opol"')
        expect(html).toContain("Tagoloan")
        expect(html).toContain("Opol")
        expect(html).not.toContain(
            'href="/cafes/location/misamis-oriental/cagayan-de-oro"',
        )
        expect(html).not.toContain('href="/cafes/location/cebu/cebu-city"')
        expect(html).toContain(
            "px-3 py-1 rounded-full text-xs font-medium transition-all border bg-transparent text-text/70 border-text/20 hover:border-text/50",
        )
    })

    it("omits the chip row when there is no other city in the province", async () => {
        console.error = mock(() => {})
        mockApi({
            locations: [LOCATIONS[0], LOCATIONS[3]],
        })

        const html = await renderCityPage()

        expect(html).not.toContain("Other cities in")
        expect(html).not.toContain('href="/cafes/location/cebu/cebu-city"')
    })
})

describe("city landing page — metadata and missing city", () => {
    it("keeps a one-cafe city noindex and indexes a city with two or more cafes", async () => {
        console.error = mock(() => {})
        mockApi({ cafes: [CAFES[0]] })

        const oneCafe = await generateMetadata({
            params: Promise.resolve({
                province: "misamis-oriental",
                city: "cagayan-de-oro",
            }),
        })
        expect(oneCafe.robots).toEqual({ index: false, follow: false })

        mockApi({ cafes: CAFES.slice(0, 2) })
        const twoCafes = await generateMetadata({
            params: Promise.resolve({
                province: "misamis-oriental",
                city: "cagayan-de-oro",
            }),
        })
        expect(twoCafes.robots).toBeUndefined()
        expect(twoCafes.title).toBe(
            "Best Cafes in Cagayan de Oro, Misamis Oriental",
        )
    })

    it("answers an unknown city with a 404", async () => {
        console.error = mock(() => {})
        mockApi({ cafes: [] })

        await expect(
            renderCityPage("misamis-oriental", "nowhere"),
        ).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK;404/)
    })

    it("renders the error state when a cafe response omits a field the card reads", async () => {
        console.error = mock(() => {})
        const incomplete: Record<string, unknown> = { ...CAFES[0] }
        delete incomplete.operating_hours
        mockApi({ cafes: [incomplete] })

        const html = await renderCityPage()

        expect(html).toContain('id="city-error"')
        expect(html).not.toContain("data-cafe-slug")
    })

    it("computes the server-rendered open badge in Manila time", async () => {
        console.error = mock(() => {})
        const previousTz = process.env.TZ
        process.env.TZ = "UTC"
        setSystemTime(new Date("2026-07-01T02:00:00.000Z"))
        try {
            const earlyWednesday = apiCafe({
                id: "44444444-4444-4444-8444-444444444444",
                slug: "early-wednesday",
                name: "Early Wednesday",
                operating_hours: [
                    { day: "wed", open: "00:00", close: "03:00" },
                ],
            })
            mockApi({ cafes: [earlyWednesday] })

            const html = await renderCityPage()

            expect(html).toContain("Closed")
            expect(html).not.toContain("Open |")
        } finally {
            setSystemTime()
            if (previousTz === undefined) delete process.env.TZ
            else process.env.TZ = previousTz
        }
    })
})

describe("city landing page — API failure", () => {
    it("renders the error state instead of an empty list or 404 when the city listing fails", async () => {
        console.error = mock(() => {})
        mockApi({ failCafes: true })

        const html = await renderCityPage()

        expect(html).toContain('id="city-error"')
        expect(html).toContain("This city page did not load")
        expect(html).toContain("Try again")
        expect(html).toContain("Browse cafes")
        expect(html).not.toContain("No cafes found")
        expect(html).not.toContain("data-cafe-slug")
        expect(html).not.toContain("Other cities in")
    })

    it("renders the error state when the province lookup (sitemap feed) fails", async () => {
        console.error = mock(() => {})
        mockApi({ failSitemap: true })

        const html = await renderCityPage()

        expect(html).toContain('id="city-error"')
        expect(html).not.toContain("data-cafe-slug")
    })

    it("renders the error state when the request rejects", async () => {
        console.error = mock(() => {})
        globalThis.fetch = mock(() =>
            Promise.reject(new Error("connection refused")),
        ) as unknown as typeof fetch

        const html = await renderCityPage()

        expect(html).toContain('id="city-error"')
        expect(html).not.toContain("data-cafe-slug")
    })

    it("keeps metadata non-throwing and noindexed when the API fails", async () => {
        console.error = mock(() => {})
        mockApi({ failCafes: true })

        const metadata = await generateMetadata({
            params: Promise.resolve({
                province: "misamis-oriental",
                city: "cagayan-de-oro",
            }),
        })

        expect(metadata.robots).toEqual({ index: false, follow: false })
    })
})

describe("city landing page — data source boundary", () => {
    it("no longer imports the database or the old DB query from the page or its data helper", () => {
        const pageSource = readFileSync(
            path.join(
                process.cwd(),
                "app/cafes/location/[province]/[city]/page.tsx",
            ),
            "utf8",
        )
        const helperSource = readFileSync(
            path.join(process.cwd(), "utils/seo/city-landing.ts"),
            "utf8",
        )
        const locationQuerySource = readFileSync(
            path.join(process.cwd(), "utils/seo/location-query.ts"),
            "utf8",
        )

        for (const source of [pageSource, helperSource, locationQuerySource]) {
            expect(source).not.toContain('@/db')
            expect(source).not.toContain("drizzle-orm")
            expect(source).not.toContain("cityLandingConditions")
        }
    })
})
