import { describe, it, expect, mock, setSystemTime, afterEach } from "bun:test"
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

import CafeCard from "@/components/cafe/CafeCard"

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

const OPEN = { isOpen: true, closesAt: "7:00 PM" }

afterEach(() => {
    setSystemTime(new Date())
})

describe("server-rendered CafeCard", () => {
    it("renders visible markup with the name, address, price, rating, open state, amenities and cafe link", () => {
        const html = renderToStaticMarkup(
            createElement(CafeCard, { cafe: CAFE, openStatus: OPEN })
        )

        expect(html).not.toMatch(/opacity\s*:\s*0\b/)
        expect(html).toContain('href="/cafes/manapsol-baguio"')
        expect(html).toContain('data-cafe-slug="manapsol-baguio"')
        expect(html).toContain("Man•apsol - Baguio")
        expect(html).toContain("23 Brent Rd, Baguio, 2600 Benguet")
        expect(html).toContain("₱ ₱ ₱")
        expect(html).toContain("4.6")
        expect(html).toContain("(42 reviews)")
        expect(html).toContain("Open | Closes at 7:00 PM")
        expect(html).toContain('title="WiFi"')
        expect(html).toContain('title="Power Outlets"')
        expect(html).toContain('title="Parking"')
        expect(html).toContain('title="Work Friendly"')
    })

    it("renders the visual target classes: card radius, border, shadow and image radius", () => {
        const html = renderToStaticMarkup(
            createElement(CafeCard, { cafe: CAFE, openStatus: OPEN })
        )

        expect(html).toContain("rounded-xl border-2 border-text/5")
        expect(html).toContain("shadow-lg shadow-black/10")
        expect(html).toContain("object-cover rounded-2xl")
        expect(html).toContain("flex-col-reverse md:flex-row")
    })

    it("keeps the open state out of the clock so server markup does not drift from hydration", () => {
        setSystemTime(new Date("2026-07-01T02:00:00Z"))
        const morning = renderToStaticMarkup(
            createElement(CafeCard, { cafe: CAFE, openStatus: OPEN })
        )

        setSystemTime(new Date("2026-07-01T15:00:00Z"))
        const evening = renderToStaticMarkup(
            createElement(CafeCard, { cafe: CAFE, openStatus: OPEN })
        )

        expect(evening).toBe(morning)
        expect(morning).toContain("Open | Closes at 7:00 PM")
    })
})
