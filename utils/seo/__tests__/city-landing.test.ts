import { describe, expect, it } from "bun:test"
import { isCafeCard, type CityCafeCard } from "@/utils/api-validation"
import { canonicalCityFromCafes } from "@/utils/seo/city-landing"

const CITY_CAFE_CARD: CityCafeCard = {
    id: "11111111-1111-4111-8111-111111111111",
    slug: "alpha-roast",
    name: "Alpha Roast",
    thumbnail: "https://cdn.grounds.ph/cafes/alpha.webp",
    description: "A neighbourhood cafe.",
    address_display: "1 Main Street, Baguio",
    city_municipality: "Baguio",
    province: "Benguet",
    price_level: "premium",
    coffee_style: "artisan",
    roaster: null,
    average_rating: 4.6,
    total_reviews: 42,
    operating_hours: [{ day: "mon", open: "08:00", close: "19:00" }],
    specialty: ["specialty_coffee"],
    tags: ["cozy"],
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
    is_verified: true,
    is_hidden_gem: false,
    is_chain: false,
}

describe("isCafeCard", () => {
    it("accepts a card carrying every field the city page reads", () => {
        expect(isCafeCard(CITY_CAFE_CARD)).toBe(true)
    })

    it("accepts a card whose is_verified is null", () => {
        expect(isCafeCard({ ...CITY_CAFE_CARD, is_verified: null })).toBe(true)
    })

    it("rejects a card whose is_verified is not a boolean or null", () => {
        expect(isCafeCard({ ...CITY_CAFE_CARD, is_verified: "true" })).toBe(false)
    })

    it("rejects a card whose is_hidden_gem is null", () => {
        expect(isCafeCard({ ...CITY_CAFE_CARD, is_hidden_gem: null })).toBe(false)
    })

    it("rejects a card whose is_chain is null", () => {
        expect(isCafeCard({ ...CITY_CAFE_CARD, is_chain: null })).toBe(false)
    })

    it("rejects a card missing any validated field", () => {
        for (const field of Object.keys(CITY_CAFE_CARD)) {
            const incomplete: Record<string, unknown> = {
                ...CITY_CAFE_CARD,
            }
            delete incomplete[field]
            expect(isCafeCard(incomplete)).toBe(false)
        }
    })
})

describe("canonicalCityFromCafes", () => {
    it("keeps the requested province and city when no returned cafe group matches", () => {
        const canonical = canonicalCityFromCafes(
            [
                {
                    province: "Misamis Oriental",
                    city_municipality: "Cagayan de Oro",
                },
            ],
            "misamis-oriental",
            "nowhere",
        )

        expect(canonical).toEqual({
            province: "Misamis Oriental",
            city: "Nowhere",
            provinceSlug: "misamis-oriental",
            citySlug: "nowhere",
        })
    })

    it("resolves a variant spelling to the canonical city pair", () => {
        const canonical = canonicalCityFromCafes(
            [
                {
                    province: "Misamis Oriental",
                    city_municipality: "Cagayan de Oro City",
                },
                {
                    province: "Misamis Oriental",
                    city_municipality: "Cagayan de Oro",
                },
            ],
            "misamis-oriental",
            "cagayan-de-oro-city",
        )

        expect(canonical).toEqual({
            province: "Misamis Oriental",
            city: "Cagayan de Oro",
            provinceSlug: "misamis-oriental",
            citySlug: "cagayan-de-oro",
        })
    })
})
