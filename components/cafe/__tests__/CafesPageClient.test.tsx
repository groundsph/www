import { describe, it, expect, mock, beforeEach, afterEach } from "bun:test"
import { createElement, Fragment, type ReactNode } from "react"
import { act, render, fireEvent, waitFor, cleanup } from "@testing-library/react"
import type { CafeWithRatings } from "@/utils/types/extra"

interface MotionDivProps extends React.HTMLAttributes<HTMLDivElement> {
    children?: ReactNode
    initial?: unknown
    animate?: unknown
    exit?: unknown
    transition?: unknown
    layout?: boolean | string
}

const motionDivs: Array<Record<string, unknown>> = []

mock.module("motion/react", () => ({
    motion: {
        div: ({ children, initial, animate, exit, transition, layout, ...rest }: MotionDivProps) => {
            motionDivs.push({ initial, animate, exit, transition, layout })
            return createElement("div", rest, children)
        },
    },
    AnimatePresence: ({ children }: { children?: ReactNode }) =>
        createElement(Fragment, null, children),
}))

const trigger = mock(() => {})
const listCafes = mock(async () => ({
    cafes: [] as CafeWithRatings[],
    nextCursor: null as string | null,
    hasMore: false,
    limit: 10,
    asOf: null as string | null,
}))
const reverseGeocode = mock(async () => ({
    region: "Cordillera Administrative Region",
    province: "Benguet",
    city: "Baguio",
    area: null,
    fullAddress: "Baguio, Benguet, Philippines",
}))

const getLocationFromIP = mock(async () => null)
const getCafeMenuItems = mock(async () => [])
const getCurrentWeather = mock(async () => null)
const getAllCafes = mock(async () => [])

mock.module("@/utils/api-client", () => ({
    listCafes,
    reverseGeocode,
    ApiClientError: class ApiClientError extends Error {},
}))
mock.module("@/hooks/useHaptics", () => ({
    useHaptics: () => ({ trigger }),
}))
mock.module("@/app/api/actions/location", () => ({
    getLocationFromIP,
}))
mock.module("@/app/api/actions/weather", () => ({
    getCafeMenuItems,
    getCurrentWeather,
}))
mock.module("@/app/api/actions/cafe", () => ({
    getAllCafes,
}))
mock.module("@/components/ui/MiniSubmitCafeBanner", () => ({
    default: () => null,
}))
mock.module("next/image", () => ({
    default: ({ src, alt }: Record<string, unknown>) =>
        createElement("img", { src: String(src), alt: String(alt) }),
}))

import CafesPageClient from "@/components/cafe/CafesPageClient"

const CAFE: CafeWithRatings = {
    id: "11111111-1111-4111-8111-111111111111",
    name: "Man•apsol - Baguio",
    slug: "manapsol-baguio",
    description:
        "A cafe with great environment away from traffic and hugged by nature. Man•apsol serves more than just coffee, they serve yogurt, pastries, and great dishes.",
    address_display: "23 Brent Rd, Baguio, 2600 Benguet",
    city_municipality: "Baguio",
    province: "Benguet",
    region: "Cordillera Administrative Region",
    area: null,
    lat: 16.4,
    lng: 120.6,
    thumbnail: "https://cdn.grounds.ph/cafes/815ab6ca-d543-4573-bb14-14e9a9c9c911/1767607220633-4r10bs.webp",
    gallery: null,
    operating_hours: [
        { day: "mon", open: "08:00", close: "19:00" },
        { day: "tue", open: "08:00", close: "19:00" },
        { day: "wed", open: "08:00", close: "19:00" },
        { day: "thu", open: "08:00", close: "19:00" },
        { day: "fri", open: "08:00", close: "19:00" },
        { day: "sat", open: "08:00", close: "19:00" },
        { day: "sun", open: "08:00", close: "19:00" },
    ],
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
    has_parking: true,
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
    specialty: ["specialty_coffee", "pastries"],
    tags: ["cozy", "minimalist"],
    website_url: null,
    average_rating: 4.6,
    total_reviews: 42,
}

const originalFetch = globalThis.fetch
const originalGeolocation = Object.getOwnPropertyDescriptor(
    navigator,
    "geolocation"
)
const originalIntersectionObserver = globalThis.IntersectionObserver

function listPage(
    cafes: CafeWithRatings[],
    options: {
        nextCursor?: string | null
        hasMore?: boolean
        limit?: number
        asOf?: string | null
    } = {}
) {
    return {
        cafes,
        nextCursor: options.nextCursor ?? null,
        hasMore: options.hasMore ?? false,
        limit: options.limit ?? 10,
        asOf: options.asOf ?? null,
    }
}

function renderFinder(
    initialPage = listPage([CAFE]),
    cities: Array<{ name: string; href: string }> = []
) {
    return render(
        createElement(CafesPageClient, {
            initialPage,
            cities,
        })
    )
}

function restoreGeolocation() {
    if (originalGeolocation) {
        Object.defineProperty(navigator, "geolocation", originalGeolocation)
    } else {
        delete (navigator as unknown as Record<string, unknown>).geolocation
    }
}

function setGeolocationSuccess(latitude: number, longitude: number) {
    Object.defineProperty(navigator, "geolocation", {
        configurable: true,
        value: {
            getCurrentPosition: (success: (position: {
                coords: { latitude: number; longitude: number }
            }) => void) => {
                success({ coords: { latitude, longitude } })
            },
        },
    })
}

beforeEach(() => {
    motionDivs.length = 0
    if (!("sessionStorage" in globalThis)) {
        Object.defineProperty(globalThis, "sessionStorage", {
            value: window.sessionStorage,
            configurable: true,
        })
    }
    sessionStorage.clear()
    window.localStorage.clear()
    window.scrollTo = () => {}
    mock.clearAllMocks()
    listCafes.mockImplementation(async () => listPage([CAFE]))
    reverseGeocode.mockImplementation(async () => ({
        region: "Cordillera Administrative Region",
        province: "Benguet",
        city: "Baguio",
        area: null,
        fullAddress: "Baguio, Benguet, Philippines",
    }))
})

afterEach(() => {
    cleanup()
    restoreGeolocation()
    globalThis.fetch = originalFetch
    if (originalIntersectionObserver === undefined) {
        delete (globalThis as unknown as Record<string, unknown>)
            .IntersectionObserver
    } else {
        globalThis.IntersectionObserver = originalIntersectionObserver
    }
})

describe("catalogue finder cafe cards", () => {
    it("keeps the entrance fade and the card click on the rendered cafe card", async () => {
        const { container, findByText } = renderFinder()

        await findByText("Man•apsol - Baguio")

        const link = container.querySelector('a[href="/cafes/manapsol-baguio"]')
        expect(link).toBeTruthy()
        expect(link?.textContent).toContain("23 Brent Rd, Baguio, 2600 Benguet")

        const entrance = motionDivs.find(
            (props) =>
                JSON.stringify(props.initial) === JSON.stringify({ opacity: 0 }) &&
                typeof props.animate === "object" &&
                props.animate !== null &&
                (props.animate as { opacity?: number }).opacity === 1
        )
        expect(entrance).toBeTruthy()

        const anchor = link as HTMLAnchorElement
        anchor.addEventListener("click", (event) => event.preventDefault())
        fireEvent.click(anchor)
        await waitFor(() => expect(trigger).toHaveBeenCalledWith("light"))
    })

    it("does not re-render cards when unrelated finder state changes and keeps the open state", async () => {
        const alwaysOpen: CafeWithRatings = {
            ...CAFE,
            operating_hours: (CAFE.operating_hours ?? []).map((hours) => ({
                ...hours,
                is_24_hours: true,
            })),
        }
        listCafes.mockImplementation(async () => listPage([alwaysOpen]))
        const { container, findByText } = renderFinder()

        await findByText("Open 24 Hours")

        const cardRenders = () =>
            motionDivs.filter(
                (props) =>
                    JSON.stringify(props.initial) === JSON.stringify({ opacity: 0 }) &&
                    typeof props.animate === "object" &&
                    props.animate !== null &&
                    (props.animate as { opacity?: number }).opacity === 1
            ).length

        const rendersBefore = cardRenders()
        expect(rendersBefore).toBeGreaterThan(0)

        const filtersButton = Array.from(
            container.querySelectorAll("button")
        ).find((button) => button.textContent?.trim() === "Filters")
        expect(filtersButton).toBeTruthy()
        fireEvent.click(filtersButton!)

        expect(cardRenders()).toBe(rendersBefore)
        expect(container.textContent).toContain("Open 24 Hours")
    })
})

describe("catalogue finder on the browser API client", () => {
    const CAFE_TWO: CafeWithRatings = {
        ...CAFE,
        id: "22222222-2222-4222-8222-222222222222",
        name: "Cafe Two",
        slug: "cafe-two",
    }
    const STALE_CAFE: CafeWithRatings = {
        ...CAFE,
        id: "33333333-3333-4333-8333-333333333333",
        name: "Stale Cafe",
        slug: "stale-cafe",
    }

    it("maps near-me, sort, open_now and filters to the API client request", async () => {
        sessionStorage.setItem(
            "grounds_location",
            JSON.stringify({
                city: "Baguio",
                region: "Cordillera Administrative Region",
            })
        )

        const { container, findByText } = renderFinder()
        await findByText(CAFE.name)

        await waitFor(() => expect(listCafes).toHaveBeenCalled())
        expect(listCafes.mock.calls[0]?.[0]).toMatchObject({
            near_me: {
                city: "Baguio",
                region: "Cordillera Administrative Region",
            },
            sort: "recommended",
            limit: 10,
        })

        const sortSelect = container.querySelector("select")
        expect(sortSelect).toBeTruthy()
        fireEvent.change(sortSelect!, { target: { value: "rating" } })
        await waitFor(() => {
            const requests = listCafes.mock.calls.map((call) => call[0])
            expect(requests.some((request) => request?.sort === "rating")).toBe(
                true
            )
        })

        const filtersButton = Array.from(
            container.querySelectorAll("button")
        ).find((button) => button.textContent?.includes("Filters"))
        fireEvent.click(filtersButton!)
        const openNowButton = await findByText("Open Now")
        fireEvent.click(openNowButton)

        await waitFor(() => {
            const requests = listCafes.mock.calls.map((call) => call[0])
            expect(
                requests.some(
                    (request) =>
                        request?.open_now === true &&
                        request?.sort === "rating" &&
                        request?.near_me?.city === "Baguio"
                )
            ).toBe(true)
        })
    })

    it("pages through the API cursor without duplicate or skipped cafes", async () => {
        const observed: Array<(entries: Array<{ isIntersecting: boolean }>) => void> = []
        class FakeIntersectionObserver {
            constructor(
                callback: (entries: Array<{ isIntersecting: boolean }>) => void
            ) {
                observed.push(callback)
            }
            observe() {
                const callback = observed[observed.length - 1]
                callback?.([{ isIntersecting: true }])
            }
            disconnect() {}
        }
        globalThis.IntersectionObserver =
            FakeIntersectionObserver as unknown as typeof IntersectionObserver

        listCafes.mockImplementation(async (params) =>
            params?.cursor === "cursor-1"
                ? listPage([CAFE, CAFE_TWO])
                : listPage([CAFE], {
                      nextCursor: "cursor-1",
                      hasMore: true,
                  })
        )

        const { container, findByText } = renderFinder()
        await findByText(CAFE.name)
        await findByText(CAFE_TWO.name)

        await waitFor(() => expect(listCafes).toHaveBeenCalledTimes(2))
        expect(listCafes.mock.calls[1]?.[0]).toMatchObject({
            cursor: "cursor-1",
            limit: 10,
        })
        expect(
            container.querySelectorAll('a[href="/cafes/manapsol-baguio"]')
                .length
        ).toBe(1)
        expect(
            container.querySelectorAll('a[href="/cafes/cafe-two"]').length
        ).toBe(1)
    })

    it("reuses the open_now as_of instant on cursor pages", async () => {
        const observed: Array<(entries: Array<{ isIntersecting: boolean }>) => void> = []
        class FakeIntersectionObserver {
            constructor(
                callback: (entries: Array<{ isIntersecting: boolean }>) => void
            ) {
                observed.push(callback)
            }
            observe() {
                const callback = observed[observed.length - 1]
                callback?.([{ isIntersecting: true }])
            }
            disconnect() {}
        }
        globalThis.IntersectionObserver =
            FakeIntersectionObserver as unknown as typeof IntersectionObserver

        listCafes.mockImplementation(async (params) => {
            if (params?.cursor === "open-cursor") {
                return listPage([CAFE_TWO], {
                    asOf: "2026-01-05T12:00:00.000Z",
                })
            }
            if (params?.open_now) {
                return listPage([CAFE], {
                    nextCursor: "open-cursor",
                    hasMore: true,
                    asOf: "2026-01-05T12:00:00.000Z",
                })
            }
            return listPage([CAFE])
        })

        const { container, findByText } = renderFinder()
        await findByText(CAFE.name)

        const filtersButton = Array.from(
            container.querySelectorAll("button")
        ).find((button) => button.textContent?.includes("Filters"))
        fireEvent.click(filtersButton!)
        fireEvent.click(await findByText("Open Now"))
        await findByText(CAFE_TWO.name)

        const cursorCall = listCafes.mock.calls
            .map((call) => call[0])
            .find((request) => request?.cursor === "open-cursor")
        expect(cursorCall).toMatchObject({
            open_now: true,
            as_of: "2026-01-05T12:00:00.000Z",
        })
    })

    it("never lets a stale response replace a newer filter's results", async () => {
        let resolveRating: ((page: ReturnType<typeof listPage>) => void) | null =
            null
        let resolveReviews: ((page: ReturnType<typeof listPage>) => void) | null =
            null

        listCafes.mockImplementation((params) => {
            if (params?.sort === "rating") {
                return new Promise((resolve) => {
                    resolveRating = resolve
                })
            }
            if (params?.sort === "reviews") {
                return new Promise((resolve) => {
                    resolveReviews = resolve
                })
            }
            return Promise.resolve(listPage([CAFE]))
        })

        const { container, findByText, queryByText } = renderFinder()
        await findByText(CAFE.name)

        const sortSelect = container.querySelector("select")!
        fireEvent.change(sortSelect, { target: { value: "rating" } })
        await waitFor(() => expect(resolveRating).toBeTruthy())
        fireEvent.change(sortSelect, { target: { value: "reviews" } })
        await waitFor(() => expect(resolveReviews).toBeTruthy())

        await act(async () => {
            resolveReviews!(listPage([CAFE_TWO]))
        })
        await findByText(CAFE_TWO.name)

        await act(async () => {
            resolveRating!(listPage([STALE_CAFE]))
        })

        await waitFor(() => {
            expect(queryByText(STALE_CAFE.name)).toBeNull()
            expect(queryByText(CAFE_TWO.name)).toBeTruthy()
        })
    })

    it("shows the finder's existing load-error state when the API fails", async () => {
        listCafes.mockImplementation((params) => {
            if (params?.sort === "rating") {
                return Promise.reject(new Error("API unavailable"))
            }
            return Promise.resolve(listPage([CAFE]))
        })

        const { container, findByText } = renderFinder()
        await findByText(CAFE.name)

        const sortSelect = container.querySelector("select")!
        fireEvent.change(sortSelect, { target: { value: "rating" } })

        await findByText("Failed to load more cafes")
        expect(container.textContent).toContain("Try again")
    })

    it("calls the API reverse endpoint once for a location and keeps near-me as the default", async () => {
        setGeolocationSuccess(16.4023, 120.596)
        const fetchSpy = mock(async () => new Response("{}"))
        globalThis.fetch = fetchSpy as unknown as typeof fetch

        const { findByText } = renderFinder()
        await findByText(CAFE.name)

        expect(reverseGeocode).toHaveBeenCalledWith(16.4023, 120.596)
        await waitFor(() => {
            const requests = listCafes.mock.calls.map((call) => call[0])
            expect(
                requests.some(
                    (request) =>
                        request?.near_me?.city === "Baguio" &&
                        request?.near_me?.region ===
                            "Cordillera Administrative Region"
                )
            ).toBe(true)
        })
        expect(await findByText("Near Baguio")).toBeTruthy()
        for (const call of fetchSpy.mock.calls) {
            expect(String(call[0])).not.toContain("nominatim")
        }
    })

    it("never requests Nominatim or the IP action while resolving location or rolling Surprise Me", async () => {
        setGeolocationSuccess(16.4023, 120.596)
        const fetchSpy = mock(async () => new Response("{}"))
        globalThis.fetch = fetchSpy as unknown as typeof fetch

        const { findByText, findByTitle } = renderFinder()
        await findByText(CAFE.name)
        await findByText("Near Baguio")

        fireEvent.click(await findByTitle("Pick a random cafe nearby"))
        await findByText("Random Cafe")

        await waitFor(() => expect(getLocationFromIP).not.toHaveBeenCalled())
        for (const call of fetchSpy.mock.calls) {
            expect(String(call[0])).not.toContain("nominatim")
        }
    })

    async function expectReverseFailureKeepsUnfilteredList(error: Error) {
        setGeolocationSuccess(16.4023, 120.596)
        reverseGeocode.mockImplementationOnce(async () => {
            throw error
        })

        const { findByText, queryByText } = renderFinder()
        await findByText(CAFE.name)

        expect(reverseGeocode).toHaveBeenCalledTimes(1)
        await waitFor(() => expect(listCafes).toHaveBeenCalled())
        expect(listCafes.mock.calls[0]?.[0]?.near_me).toBeUndefined()
        expect(queryByText("Failed to load more cafes")).toBeNull()
        expect(queryByText("Near Baguio")).toBeNull()
    }

    it("keeps the unfiltered list usable when reverse geocoding fails", async () => {
        await expectReverseFailureKeepsUnfilteredList(
            new Error("provider unavailable")
        )
    })

    it("keeps the unfiltered list usable when reverse geocoding is rate-limited", async () => {
        const error = Object.assign(new Error("Too many requests."), {
            status: 429,
            code: "rate_limited",
        })
        await expectReverseFailureKeepsUnfilteredList(error)
    })
})

describe("catalogue finder first paint and location states", () => {
    const LOCAL_CAFE: CafeWithRatings = {
        ...CAFE,
        id: "44444444-4444-4444-8444-444444444444",
        name: "Local Baguio Cafe",
        slug: "local-baguio-cafe",
    }
    const NATIONAL_CAFE: CafeWithRatings = {
        ...CAFE,
        id: "55555555-5555-4555-8555-555555555555",
        name: "National Cafe",
        slug: "national-cafe",
        city_municipality: "Cebu City",
        province: "Cebu",
    }
    const SEARCH_CAFE: CafeWithRatings = {
        ...CAFE,
        id: "66666666-6666-4666-8666-666666666666",
        name: "Matcha Cafe",
        slug: "matcha-cafe",
    }
    const RATED_CAFE: CafeWithRatings = {
        ...CAFE,
        id: "77777777-7777-4777-8777-777777777777",
        name: "Rated Cafe",
        slug: "rated-cafe",
    }

    it("hides the server-rendered national list and shows the loading state until near-me results arrive", async () => {
        sessionStorage.setItem(
            "grounds_location",
            JSON.stringify({
                city: "Baguio",
                region: "Cordillera Administrative Region",
            })
        )
        let resolveNearMe:
            | ((page: ReturnType<typeof listPage>) => void)
            | null = null
        listCafes.mockImplementation(
            () =>
                new Promise((resolve) => {
                    resolveNearMe = resolve
                })
        )

        const { container, queryByText, findByText } = renderFinder(
            listPage([ NATIONAL_CAFE ])
        )

        await waitFor(() =>
            expect(container.querySelector('[data-cafes-server-loading]')?.classList.contains("hidden")).toBe(false)
        )
        expect(queryByText(NATIONAL_CAFE.name)).toBeNull()
        await waitFor(() => expect(resolveNearMe).toBeTruthy())
        expect(listCafes.mock.calls[0]?.[0]).toMatchObject({
            near_me: {
                city: "Baguio",
                region: "Cordillera Administrative Region",
            },
            limit: 10,
        })

        await act(async () => {
            resolveNearMe!(listPage([LOCAL_CAFE]))
        })
        await findByText(LOCAL_CAFE.name)
        expect(queryByText(NATIONAL_CAFE.name)).toBeNull()
    })

    it("shows the server list immediately with no saved location and filters to the city once location resolves", async () => {
        let geolocationSuccess:
            | ((position: { coords: { latitude: number; longitude: number } }) => void)
            | null = null
        Object.defineProperty(navigator, "geolocation", {
            configurable: true,
            value: {
                getCurrentPosition: (
                    success: (position: {
                        coords: { latitude: number; longitude: number }
                    }) => void
                ) => {
                    geolocationSuccess = success
                },
            },
        })
        let resolveNearMe:
            | ((page: ReturnType<typeof listPage>) => void)
            | null = null
        listCafes.mockImplementation((params) => {
            if (params?.near_me) {
                return new Promise((resolve) => {
                    resolveNearMe = resolve
                })
            }
            return Promise.resolve(listPage([NATIONAL_CAFE]))
        })

        const { container, findByText, queryByText } = renderFinder(
            listPage([NATIONAL_CAFE])
        )

        expect(await findByText(NATIONAL_CAFE.name)).toBeTruthy()
        expect(listCafes).not.toHaveBeenCalled()
        expect(
            container
                .querySelector('[data-cafes-server-loading]')
                ?.classList.contains("hidden")
        ).toBe(true)
        expect(geolocationSuccess).toBeTruthy()

        await act(async () => {
            geolocationSuccess!({
                coords: { latitude: 16.4023, longitude: 120.596 },
            })
        })
        await waitFor(() => expect(resolveNearMe).toBeTruthy())
        expect(reverseGeocode).toHaveBeenCalledWith(16.4023, 120.596)
        expect(listCafes.mock.calls[0]?.[0]).toMatchObject({
            near_me: {
                city: "Baguio",
                region: "Cordillera Administrative Region",
            },
        })

        await act(async () => {
            resolveNearMe!(listPage([LOCAL_CAFE]))
        })
        await findByText(LOCAL_CAFE.name)
        expect(queryByText(NATIONAL_CAFE.name)).toBeNull()
    })

    it("keeps the list and search and sort usable when location is denied or unavailable", async () => {
        Object.defineProperty(navigator, "geolocation", {
            configurable: true,
            value: {
                getCurrentPosition: (
                    _success: unknown,
                    error?: (failure: unknown) => void
                ) => {
                    error?.({ code: 1 })
                },
            },
        })
        listCafes.mockImplementation(async (params) => {
            if (params?.sort === "rating") return listPage([RATED_CAFE])
            if (params?.search) return listPage([SEARCH_CAFE])
            return listPage([NATIONAL_CAFE])
        })

        const { container, findByText } = renderFinder(
            listPage([NATIONAL_CAFE])
        )

        expect(await findByText(NATIONAL_CAFE.name)).toBeTruthy()
        await waitFor(() => expect(listCafes).toHaveBeenCalled())
        expect(listCafes.mock.calls[0]?.[0]?.near_me).toBeUndefined()
        expect(await findByText(NATIONAL_CAFE.name)).toBeTruthy()

        const searchInput = container.querySelector('input[type="text"]')
        expect(searchInput).toBeTruthy()
        fireEvent.change(searchInput!, { target: { value: "matcha" } })
        await findByText(SEARCH_CAFE.name)
        expect(
            listCafes.mock.calls
                .map((call) => call[0])
                .some((request) => request?.search === "matcha")
        ).toBe(true)

        const sortSelect = container.querySelector("select")
        expect(sortSelect).toBeTruthy()
        fireEvent.change(sortSelect!, { target: { value: "rating" } })
        await findByText(RATED_CAFE.name)
        expect(
            listCafes.mock.calls
                .map((call) => call[0])
                .some((request) => request?.sort === "rating")
        ).toBe(true)
    })

    it("lets a located visitor switch from near-me back to the national list", async () => {
        sessionStorage.setItem(
            "grounds_location",
            JSON.stringify({
                city: "Baguio",
                region: "Cordillera Administrative Region",
            })
        )
        listCafes.mockImplementation(async (params) =>
            params?.near_me
                ? listPage([LOCAL_CAFE])
                : listPage([NATIONAL_CAFE])
        )

        const { findByText } = renderFinder(listPage([NATIONAL_CAFE]))

        await findByText(LOCAL_CAFE.name)
        fireEvent.click(await findByText("Near Baguio"))
        await findByText(NATIONAL_CAFE.name)
        expect(
            listCafes.mock.calls
                .map((call) => call[0])
                .some((request) => request?.near_me === undefined)
        ).toBe(true)
    })
})
