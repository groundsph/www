import { describe, it, expect } from "bun:test"
import { cityLandingPath } from "@/utils/seo/location-query"

describe("city landing path", () => {
    it("builds the canonical path from the province and city names", () => {
        expect(cityLandingPath("Misamis Oriental", "Cagayan de Oro")).toBe(
            "/cafes/location/misamis-oriental/cagayan-de-oro",
        )
        expect(cityLandingPath("Benguet", "Baguio")).toBe(
            "/cafes/location/benguet/baguio",
        )
    })

    it("keeps the stored spelling's slug for a single-spelling city", () => {
        expect(cityLandingPath("Misamis Oriental", "Cagayan de Oro City")).toBe(
            "/cafes/location/misamis-oriental/cagayan-de-oro-city",
        )
        expect(cityLandingPath("Misamis Oriental", "Cagayan de Oro")).toBe(
            "/cafes/location/misamis-oriental/cagayan-de-oro",
        )
        expect(cityLandingPath("  Benguet  ", "La  Trinidad")).toBe(
            "/cafes/location/benguet/la-trinidad",
        )
    })
})
