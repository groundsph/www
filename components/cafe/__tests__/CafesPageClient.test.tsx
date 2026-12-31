import { describe, it, expect, mock, beforeEach, afterEach } from "bun:test"
import { createElement, Fragment, type ReactNode } from "react"
import { render, fireEvent, waitFor, cleanup } from "@testing-library/react"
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

const getAllCafes = mock(async () => [CAFE])
const trigger = mock(() => {})

mock.module("@/app/api/actions/cafe", () => ({ getAllCafes }))
mock.module("@/hooks/useHaptics", () => ({
    useHaptics: () => ({ trigger }),
}))
mock.module("@/components/map/RandomCafeButton", () => ({
    default: () => null,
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
    getAllCafes.mockImplementation(async () => [CAFE])
})

afterEach(() => {
    cleanup()
})

describe("catalogue finder cafe cards", () => {
    it("keeps the entrance fade and the card click on the rendered cafe card", async () => {
        const { container, findByText } = render(createElement(CafesPageClient))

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
        getAllCafes.mockImplementation(async () => [alwaysOpen])
        const { container, findByText } = render(createElement(CafesPageClient))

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
