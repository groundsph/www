import { afterEach, describe, expect, it, mock, setSystemTime } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { runInNewContext } from "node:vm"
import { createElement, Fragment, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import type { CafeWithRatings } from "@/utils/types/extra"
import { CAFES_SAVED_LOCATION_SCRIPT } from "@/components/cafe/cafes-saved-location"

mock.module("next/image", () => ({
    default: ({ src, alt, className, loading }: Record<string, unknown>) =>
        createElement("img", {
            src: String(src),
            alt: String(alt),
            className,
            loading,
        }),
}))

mock.module("motion/react", () => ({
    motion: {
        div: ({
            children,
            initial,
            animate,
            exit,
            transition,
            layout,
            ...rest
        }: React.HTMLAttributes<HTMLDivElement> & {
            children?: ReactNode
            initial?: unknown
            animate?: unknown
            exit?: unknown
            transition?: unknown
            layout?: boolean | string
        }) => {
            void initial
            void animate
            void exit
            void transition
            void layout
            return createElement("div", rest, children)
        },
    },
    AnimatePresence: ({ children }: { children?: ReactNode }) =>
        createElement(Fragment, null, children),
}))

mock.module("@/hooks/useHaptics", () => ({
    useHaptics: () => ({ trigger: () => {} }),
}))

mock.module("@/components/map/RandomCafeButton", () => ({
    default: () => null,
}))

mock.module("@/components/ui/MiniSubmitCafeBanner", () => ({
    default: () => null,
}))

import CafesPage, { revalidate } from "@/app/cafes/page"

const HOURS_24: CafeWithRatings["operating_hours"] = [
    { day: "mon", open: "00:00", close: "00:00", is_24_hours: true },
    { day: "tue", open: "00:00", close: "00:00", is_24_hours: true },
    { day: "wed", open: "00:00", close: "00:00", is_24_hours: true },
    { day: "thu", open: "00:00", close: "00:00", is_24_hours: true },
    { day: "fri", open: "00:00", close: "00:00", is_24_hours: true },
    { day: "sat", open: "00:00", close: "00:00", is_24_hours: true },
    { day: "sun", open: "00:00", close: "00:00", is_24_hours: true },
]

function apiCafe(
    overrides: Partial<CafeWithRatings> & { name: string; slug: string; id: string },
): CafeWithRatings {
    return {
        description: "A neighbourhood cafe.",
        address_display: "1 Main Street, Baguio, 2600 Benguet",
        area: null,
        city_municipality: "Baguio",
        province: "Benguet",
        region: "Cordillera Administrative Region",
        lat: 16.4,
        lng: 120.6,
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
        has_wifi: true,
        has_smoking: false,
        has_sockets: true,
        has_parking: false,
        has_aircon: false,
        is_pet_friendly: false,
        has_outdoor_seating: false,
        has_indoor_seating: false,
        has_restroom: false,
        has_bidet: false,
        has_non_dairy: false,
        has_decaf: false,
        is_work_friendly: true,
        serves_food: true,
        is_hidden_gem: false,
        finding_hint: null,
        is_chain: false,
        is_halal_certified: false,
        straw_type: "",
        straw_type_other: "",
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
        specialty: ["specialty_coffee", "pastries"],
        tags: ["cozy"],
        website_url: null,
        average_rating: 4.6,
        total_reviews: 42,
        ...overrides,
    }
}

const CAFES: CafeWithRatings[] = [
    apiCafe({
        id: "11111111-1111-4111-8111-111111111111",
        slug: "alpha-roast",
        name: "Alpha Roast",
        thumbnail: "https://cdn.grounds.ph/cafes/alpha.webp",
        address_display: "1 Main Street, Baguio, 2600 Benguet",
    }),
    apiCafe({
        id: "22222222-2222-4222-8222-222222222222",
        slug: "beta-brew",
        name: "Beta Brew",
        thumbnail: "https://cdn.grounds.ph/cafes/beta.webp",
        address_display: "9 Side Street, Cebu City, 6000 Cebu",
        city_municipality: "Cebu City",
        province: "Cebu",
        region: "Central Visayas",
        price_level: "budget",
        average_rating: 4.1,
        total_reviews: 8,
    }),
]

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
    cafes?: CafeWithRatings[]
    failCafes?: boolean
    failSitemap?: boolean
    reject?: boolean
}

function mockApi(options: MockApiOptions = {}) {
    const { cafes = CAFES, failCafes = false, failSitemap = false, reject = false } =
        options
    const fetchMock = mock((input: RequestInfo | URL) => {
        if (reject) return Promise.reject(new Error("connection refused"))
        const url = new URL(String(input))
        if (url.pathname === "/v1/cafes") {
            if (failCafes) {
                return Promise.resolve(
                    new Response("service unavailable", { status: 503 }),
                )
            }
            return Promise.resolve(
                new Response(
                    JSON.stringify({
                        data: cafes,
                        page: {
                            next_cursor: "cursor-1",
                            has_more: true,
                            limit: 10,
                        },
                    }),
                    {
                        status: 200,
                        headers: { "content-type": "application/json" },
                    },
                ),
            )
        }
        if (url.pathname === "/v1/sitemap") {
            if (failSitemap) {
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
    return fetchMock
}

async function renderCataloguePage(): Promise<string> {
    const element = await CafesPage()
    return renderToStaticMarkup(element)
}

afterEach(() => {
    setSystemTime()
    globalThis.fetch = originalFetch
    console.error = originalConsoleError
})

describe("catalogue page — cookieless HTML", () => {
    it("renders the first page of cafe links, card fields and the city chip row in the server HTML", async () => {
        console.error = mock(() => {})
        mockApi()

        const html = await renderCataloguePage()

        for (const cafe of CAFES) {
            expect(html).toContain(`href="/cafes/${cafe.slug}"`)
            expect(html).toContain(`data-cafe-slug="${cafe.slug}"`)
            expect(html).toContain(cafe.name)
            expect(html).toContain(cafe.address_display)
        }
        expect(html).toContain("Alpha Roast")
        expect(html).toContain("₱ ₱ ₱")
        expect(html).toContain("₱")
        expect(html).toContain("4.6")
        expect(html).toContain("(42 reviews)")
        expect(html).toContain("Open 24 Hours")
        expect(html).toContain('title="WiFi"')
        expect(html).toContain('title="Power Outlets"')
        expect(html).toContain('title="Work Friendly"')
        expect(html).toContain(
            'src="https://cdn.grounds.ph/cafes/alpha.webp"',
        )
        expect(html).not.toMatch(/opacity\s*:\s*0\b/)
        expect(html).not.toMatch(/href="\/cafes\/[^"]+\/menu"/)

        expect(html).toContain("Browse by city")
        expect(html).toContain("text-lg sm:text-xl font-semibold mb-3")
        expect(html).toContain("flex flex-row gap-2 flex-wrap")
        expect(html).toContain(
            "px-3 py-1 rounded-full text-xs font-medium transition-all border bg-transparent text-text/70 border-text/20 hover:border-text/50",
        )
        expect(html).toContain('href="/cafes/location/benguet/baguio"')
        expect(html).toContain('href="/cafes/location/benguet/la-trinidad"')
        expect(html).toContain('href="/cafes/location/cebu/cebu-city"')
        expect(html).toContain("La Trinidad")
        expect(html).toContain("Cebu City")
        expect(html.indexOf('href="/cafes/alpha-roast"')).toBeLessThan(
            html.indexOf("Browse by city"),
        )
    })

    it("hides the server list and shows the loading state before first paint when a location is saved", async () => {
        console.error = mock(() => {})
        mockApi()

        const html = await renderCataloguePage()

        const scriptIndex = html.indexOf("sessionStorage.getItem")
        const listIndex = html.indexOf("data-cafes-server-list")
        expect(scriptIndex).toBeGreaterThan(-1)
        expect(listIndex).toBeGreaterThan(-1)
        expect(scriptIndex).toBeLessThan(listIndex)
        expect(scriptIndex).toBeLessThan(html.indexOf('href="/cafes/alpha-roast"'))
        expect(html).toContain("cafes-saved-location-style")
        expect(html).toContain("grounds_location")
        expect(html).toContain(
            "[data-cafes-server-list]{display:none!important}",
        )
        expect(html).toContain(
            "[data-cafes-server-loading]{display:block!important}",
        )
        expect(html).toContain("data-cafes-server-loading")
        expect(html).toMatch(
            /<div[^>]*data-cafes-server-loading[^>]*class="hidden"|<div[^>]*class="hidden"[^>]*data-cafes-server-loading/,
        )
        expect(html).toContain('id="cafes-list"')
        expect(html).toContain("animate-pulse")
    })

    it("appends the first-paint style only when a saved location is valid", () => {
        function runScript(sessionValue: string | null) {
            const appended: Array<{ id: string; textContent: string }> = []
            const document = {
                createElement: () => ({ id: "", textContent: "" }),
                head: {
                    appendChild: (node: {
                        id: string
                        textContent: string
                    }) => {
                        appended.push(node)
                    },
                },
            }
            runInNewContext(CAFES_SAVED_LOCATION_SCRIPT, {
                sessionStorage: { getItem: () => sessionValue },
                document,
            })
            return appended
        }

        expect(runScript(null)).toEqual([])
        expect(runScript("not-json")).toEqual([])
        expect(runScript(JSON.stringify({ city: null, region: null }))).toEqual([])

        const saved = runScript(JSON.stringify({ city: "Baguio", region: "CAR" }))
        expect(saved).toHaveLength(1)
        expect(saved[0]?.id).toBe("cafes-saved-location-style")
        expect(saved[0]?.textContent).toContain(
            "[data-cafes-server-list]{display:none!important}",
        )
        expect(saved[0]?.textContent).toContain(
            "[data-cafes-server-loading]{display:block!important}",
        )
    })
})

describe("catalogue page — API failure", () => {
    it("renders the error state instead of an empty list or fallback when the first page fails", async () => {
        console.error = mock(() => {})
        mockApi({ failCafes: true })

        const html = await renderCataloguePage()

        expect(html).toContain('id="cafes-error"')
        expect(html).toContain("This page did not load")
        expect(html).toContain("Try again")
        expect(html).not.toContain("No cafes found")
        expect(html).not.toContain("data-cafe-slug")
        expect(html).not.toContain("Browse by city")
    })

    it("renders the error state when the city list fails", async () => {
        console.error = mock(() => {})
        mockApi({ failSitemap: true })

        const html = await renderCataloguePage()

        expect(html).toContain('id="cafes-error"')
        expect(html).not.toContain("data-cafe-slug")
    })

    it("renders the error state when the API request rejects", async () => {
        console.error = mock(() => {})
        globalThis.fetch = mock(() =>
            Promise.reject(new Error("connection refused")),
        ) as unknown as typeof fetch

        const html = await renderCataloguePage()

        expect(html).toContain('id="cafes-error"')
        expect(html).not.toContain("data-cafe-slug")
    })
})

describe("catalogue page — render contract", () => {
    it("stays dynamic and lets the first-page request opt into a short cache", () => {
        expect(revalidate).toBe(0)
        const source = readFileSync(
            path.join(process.cwd(), "app/cafes/page.tsx"),
            "utf8",
        )
        expect(source).not.toContain('dynamic = "force-dynamic"')
    })

    it("computes the server-rendered open badge in Manila time", async () => {
        console.error = mock(() => {})
        const previousTz = process.env.TZ
        process.env.TZ = "UTC"
        setSystemTime(new Date("2026-07-01T02:00:00.000Z"))
        try {
            mockApi({
                cafes: [
                    apiCafe({
                        id: "44444444-4444-4444-8444-444444444444",
                        slug: "early-wednesday",
                        name: "Early Wednesday",
                        operating_hours: [
                            { day: "wed", open: "00:00", close: "03:00" },
                        ],
                    }),
                ],
            })

            const html = await renderCataloguePage()

            expect(html).toContain("Closed")
            expect(html).not.toContain("Open |")
            expect(html).not.toContain("Open 24 Hours")
        } finally {
            setSystemTime()
            if (previousTz === undefined) delete process.env.TZ
            else process.env.TZ = previousTz
        }
    })

    it("keeps the finder's controls and composition with the new city row below the list", async () => {
        console.error = mock(() => {})
        mockApi()

        const html = await renderCataloguePage()

        expect(html).toContain("Search cafes...")
        expect(html).toContain("Recommended")
        expect(html).toContain("Filters")
        expect(html).toContain("id=\"cafes-list\"")
        expect(html.indexOf("id=\"cafes-list\"")).toBeLessThan(
            html.indexOf("Browse by city"),
        )
    })
})
