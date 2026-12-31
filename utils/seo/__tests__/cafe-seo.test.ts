import { describe, it, expect } from "bun:test"
import {
    buildCafeJsonLd,
    buildCafeMenuJsonLd,
    buildCafeMetaDescription,
    buildCafeTitle,
    buildMenuMetadata,
} from "@/utils/seo/cafe-seo"

const SITE = "https://grounds.ph"

function cafe(overrides: Record<string, unknown> = {}) {
    return {
        name: "Common Ground",
        slug: "common-ground",
        description: "A calm specialty coffee bar in the heart of the city.",
        city_municipality: "Cebu City",
        province: "Cebu",
        address_display: "12 Gorordo Ave, Cebu City",
        thumbnail: "https://cdn.grounds.ph/cafe.jpg",
        lat: 10.3157,
        lng: 123.8854,
        phone: "+63 32 555 0100",
        email: "hello@commonground.ph",
        website_url: "https://commonground.ph",
        socials: [{ title: "Instagram", url: "https://instagram.com/commonground" }],
        price_level: "mid",
        operating_hours: [
            { day: "mon", open: "08:00", close: "22:00" },
            { day: "tue", open: "08:00", close: "22:00", is_closed: true },
            { day: "wed", open: "08:00", close: "22:00" },
        ],
        average_rating: 4.6,
        total_reviews: 12,
        specialty: ["Pour Over", "Espresso"],
        has_wifi: true,
        has_sockets: true,
        has_parking: false,
        has_aircon: true,
        is_pet_friendly: false,
        has_outdoor_seating: false,
        is_work_friendly: true,
        ...overrides,
    } as never
}

describe("buildCafeTitle", () => {
    it("puts the city and the search intent into the title without a brand suffix", () => {
        const title = buildCafeTitle({ name: "Common Ground", city: "Cebu City" })
        expect(title).toBe("Common Ground, Cebu City — Menu, Hours & Reviews")
        expect(title).not.toContain("| GroundsPH")
    })

    it("drops the city when the name already contains it", () => {
        expect(buildCafeTitle({ name: "Man Apsol Baguio", city: "Baguio" })).toBe(
            "Man Apsol Baguio — Menu, Hours & Reviews",
        )
    })

    it("keeps the city when the title stays inside the length budget", () => {
        expect(
            buildCafeTitle({
                name: "Kamp Craft Coffee and Roastery",
                city: "Cebu City",
            }),
        ).toBe("Kamp Craft Coffee and Roastery, Cebu City — Menu, Hours & Reviews")
    })

    it("drops the city when adding it would overflow a mobile snippet", () => {
        const title = buildCafeTitle({
            name: "Kamp Craft Coffee and Roastery East",
            city: "Cebu City",
        })
        expect(title).toBe(
            "Kamp Craft Coffee and Roastery East — Menu, Hours & Reviews",
        )
        expect(title.length).toBeLessThanOrEqual(65)
    })

    it("works without a city", () => {
        expect(buildCafeTitle({ name: "Hana Coffee" })).toBe(
            "Hana Coffee — Menu, Hours & Reviews",
        )
    })
})

describe("buildCafeMetaDescription", () => {
    it("leads with the search intent and appends the cafe description", () => {
        const description = buildCafeMetaDescription(cafe())
        expect(description).toContain("Common Ground")
        expect(description).toContain("Cebu City, Cebu")
        expect(description).toContain("menu")
        expect(description).toContain("opening hours")
        expect(description).toContain("reviews")
        expect(description).toContain("calm specialty coffee bar")
    })

    it("stays inside a snippet-length budget for a long description", () => {
        const description = buildCafeMetaDescription(
            cafe({ description: "word ".repeat(200) }),
        )
        expect(description.length).toBeLessThanOrEqual(165)
    })

    it("falls back to amenities and rating when the cafe has no description", () => {
        const description = buildCafeMetaDescription(
            cafe({ description: null, average_rating: 4.6, total_reviews: 12 }),
        )
        expect(description).toContain("WiFi")
        expect(description).toContain("4.6")
        expect(description).toContain("12 reviews")
    })

    it("still reads well when there is no city, province or flags", () => {
        const description = buildCafeMetaDescription(
            cafe({
                city_municipality: null,
                province: null,
                description: null,
                has_wifi: false,
                has_sockets: false,
                is_work_friendly: false,
                is_pet_friendly: false,
                average_rating: null,
                total_reviews: null,
            }),
        )
        expect(description).toContain("Common Ground")
        expect(description).toContain("menu")
        expect(description).not.toContain("null")
    })
})

describe("buildCafeJsonLd", () => {
    it("points url at the GroundsPH page and keeps external profiles in sameAs", () => {
        const jsonLd = buildCafeJsonLd(cafe(), SITE)
        expect(jsonLd["@type"]).toBe("CafeOrCoffeeShop")
        expect(jsonLd.url).toBe(`${SITE}/cafes/common-ground`)
        expect(jsonLd["@id"]).toBe(`${SITE}/cafes/common-ground#cafe`)
        expect(jsonLd.sameAs).toEqual([
            "https://commonground.ph",
            "https://instagram.com/commonground",
        ])
    })

    it("emits a full postal address and a menu link when items are available", () => {
        const jsonLd = buildCafeJsonLd(cafe({ has_available_menu_items: true }), SITE)
        expect(jsonLd.address).toEqual({
            "@type": "PostalAddress",
            streetAddress: "12 Gorordo Ave, Cebu City",
            addressLocality: "Cebu City",
            addressRegion: "Cebu",
            addressCountry: "PH",
        })
        expect(jsonLd.hasMenu).toBe(`${SITE}/cafes/common-ground/menu`)
    })

    it("omits hasMenu when no menu item is available", () => {
        expect(
            buildCafeJsonLd(cafe({ has_available_menu_items: false }), SITE).hasMenu,
        ).toBeUndefined()
        expect(buildCafeJsonLd(cafe(), SITE).hasMenu).toBeUndefined()
    })

    it("serialises amenityFeature as objects only, never false or null", () => {
        const jsonLd = buildCafeJsonLd(
            cafe({
                has_wifi: true,
                has_sockets: false,
                has_parking: null,
                has_aircon: true,
                is_pet_friendly: false,
                has_outdoor_seating: null,
            }),
            SITE,
        )
        expect(jsonLd.amenityFeature).toEqual([
            {
                "@type": "LocationFeatureSpecification",
                name: "WiFi",
                value: true,
            },
            {
                "@type": "LocationFeatureSpecification",
                name: "Air Conditioning",
                value: true,
            },
        ])
        expect(
            jsonLd.amenityFeature.every(
                (feature: unknown) =>
                    typeof feature === "object" && feature !== null,
            ),
        ).toBe(true)
        expect(JSON.stringify(jsonLd.amenityFeature)).not.toMatch(/false|null/)
    })

    it("makes the rating eligible for rich results on the 5-point scale", () => {
        const jsonLd = buildCafeJsonLd(cafe(), SITE)
        expect(jsonLd.aggregateRating).toEqual({
            "@type": "AggregateRating",
            ratingValue: 4.6,
            reviewCount: 12,
            bestRating: 5,
            worstRating: 1,
        })
    })

    it("omits aggregateRating when the cafe has no reviews", () => {
        const jsonLd = buildCafeJsonLd(
            cafe({ average_rating: null, total_reviews: 0 }),
            SITE,
        )
        expect(jsonLd.aggregateRating).toBeUndefined()
    })

    it("omits priceRange when the cafe has no price level", () => {
        expect(buildCafeJsonLd(cafe({ price_level: null }), SITE).priceRange).toBeUndefined()
        expect(buildCafeJsonLd(cafe({ price_level: "budget" }), SITE).priceRange).toBe("₱")
        expect(buildCafeJsonLd(cafe({ price_level: "mid" }), SITE).priceRange).toBe("₱₱")
        expect(buildCafeJsonLd(cafe({ price_level: "premium" }), SITE).priceRange).toBe("₱₱₱")
    })

    it("lists open days as openingHoursSpecification and skips closed days", () => {
        const jsonLd = buildCafeJsonLd(cafe(), SITE)
        expect(jsonLd.openingHoursSpecification).toEqual([
            {
                "@type": "OpeningHoursSpecification",
                dayOfWeek: "Monday",
                opens: "08:00",
                closes: "22:00",
            },
            {
                "@type": "OpeningHoursSpecification",
                dayOfWeek: "Wednesday",
                opens: "08:00",
                closes: "22:00",
            },
        ])
    })

    it("falls back to the site card when the cafe has only a placeholder image", () => {
        const jsonLd = buildCafeJsonLd(cafe({ thumbnail: "placeholder" }), SITE)
        expect(jsonLd.image).toBe(`${SITE}/og-image.jpg`)
    })
})

describe("buildCafeMenuJsonLd", () => {
    const items = [
        {
            name: "Spanish Latte",
            description: "Double shot with condensed milk",
            price: 160,
            category: "Coffee",
            imageUrl: "https://cdn.grounds.ph/latte.jpg",
        },
        {
            name: "Croissant",
            description: null,
            price: 120,
            category: "Food",
            imageUrl: null,
        },
        {
            name: "Pour Over",
            description: "Single origin",
            price: 150,
            category: "Coffee",
            imageUrl: null,
        },
    ]

    it("groups the menu by real category, including food", () => {
        const jsonLd = buildCafeMenuJsonLd(
            { name: "Common Ground", slug: "common-ground", city: "Cebu City" },
            items,
            SITE,
        )
        expect(jsonLd["@type"]).toBe("Menu")
        expect(jsonLd["@id"]).toBe(`${SITE}/cafes/common-ground/menu#menu`)
        expect(jsonLd.hasMenuSection.map((section: { name: string }) => section.name)).toEqual([
            "Coffee",
            "Food",
        ])
        expect(jsonLd.hasMenuSection[0].hasMenuItem.map((i: { name: string }) => i.name)).toEqual([
            "Spanish Latte",
            "Pour Over",
        ])
    })

    it("prices items in pesos with offers and keeps optional fields optional", () => {
        const jsonLd = buildCafeMenuJsonLd(
            { name: "Common Ground", slug: "common-ground", city: "Cebu City" },
            items,
            SITE,
        )
        const latte = jsonLd.hasMenuSection[0].hasMenuItem[0]
        expect(latte.offers).toEqual({
            "@type": "Offer",
            price: 160,
            priceCurrency: "PHP",
        })
        expect(latte.image).toBe("https://cdn.grounds.ph/latte.jpg")

        const croissant = jsonLd.hasMenuSection[1].hasMenuItem[0]
        expect(croissant.description).toBeUndefined()
        expect(croissant.image).toBeUndefined()
    })
})

describe("buildMenuMetadata", () => {
    it("titles the page for menu intent with an absolute title", () => {
        const metadata = buildMenuMetadata({
            cafe: {
                name: "Common Ground",
                slug: "common-ground",
                description: "Calm specialty bar",
                city: "Cebu City",
                province: "Cebu",
            },
            hasItems: true,
            siteUrl: SITE,
            thumbnailUrl: "https://cdn.grounds.ph/cafe.jpg",
        })

        expect(metadata.title).toEqual({
            absolute:
                "Common Ground Menu — Prices & Items in Cebu City | GroundsPH",
        })
        expect(metadata.description).toContain("Cebu City, Cebu")
        expect(metadata.description).toContain("prices")
        expect(metadata.alternates?.canonical).toBe(
            `${SITE}/cafes/common-ground/menu`,
        )
        expect(metadata.robots).toBeUndefined()
    })

    it("noindexes an empty menu so thin pages stay out of the index", () => {
        const metadata = buildMenuMetadata({
            cafe: { name: "Common Ground", slug: "common-ground" },
            hasItems: false,
            siteUrl: SITE,
        })
        expect(metadata.robots).toEqual({ index: false, follow: false })
    })
})
