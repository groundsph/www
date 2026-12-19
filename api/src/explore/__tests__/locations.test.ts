import { describe, expect, test } from "bun:test"
import { matchNominatimToLocation } from "../location-matcher"
import { PHILIPPINES_LOCATIONS } from "../philippines"

describe("Philippine location tree", () => {
    test("lists regions, provinces and cities with the expected names", () => {
        expect(PHILIPPINES_LOCATIONS.regions.length).toBeGreaterThan(10)
        const ncr = PHILIPPINES_LOCATIONS.regions.find((region) =>
            region.name.includes("National Capital Region"),
        )
        expect(ncr).toBeDefined()
        expect(ncr!.provinces[0]?.name).toBe("Metro Manila")
        expect(ncr!.provinces[0]?.cities).toContain("Makati")
        expect(ncr!.provinces[0]?.cities).toContain("Quezon City")

        const regionVII = PHILIPPINES_LOCATIONS.regions.find((region) =>
            region.name.includes("Central Visayas"),
        )
        expect(regionVII?.provinces.some((province) => province.name === "Cebu")).toBe(true)
        expect(
            regionVII?.provinces
                .find((province) => province.name === "Cebu")
                ?.cities.includes("Cebu City"),
        ).toBe(true)
    })
})

describe("Nominatim reverse-geocode matching", () => {
    test("matches a city with its province and region", () => {
        const result = matchNominatimToLocation({
            display_name: "Makati, Metro Manila, Philippines",
            address: {
                city: "Makati",
                state: "Metro Manila",
                country: "Philippines",
            },
        })
        expect(result.region).toBe("NCR - National Capital Region")
        expect(result.province).toBe("Metro Manila")
        expect(result.city).toBe("Makati")
        expect(result.fullAddress).toBe("Makati, Metro Manila, Philippines")
    })

    test("matches accented and provincial cities", () => {
        expect(
            matchNominatimToLocation({
                display_name: "Los Baños, Laguna, Philippines",
                address: { city: "Los Baños", state: "Laguna" },
            }),
        ).toMatchObject({
            region: "Region IV-A - CALABARZON",
            province: "Laguna",
            city: "Los Baños",
        })

        expect(
            matchNominatimToLocation({
                display_name: "Cebu City, Cebu, Philippines",
                address: { city: "Cebu City", state: "Cebu" },
            }),
        ).toMatchObject({
            region: "Region VII - Central Visayas",
            province: "Cebu",
            city: "Cebu City",
        })
    })
})
