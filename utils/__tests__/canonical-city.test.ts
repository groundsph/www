import { describe, expect, it } from "bun:test"
import {
    canonicalCityName,
    canonicalCityPairKey,
    canonicalCitySlug,
    groupCanonicalCities,
    isSameCity,
    isSameProvince,
    normalizeCityName,
    normalizeProvinceName,
    toCitySlug,
} from "@/utils/canonical-city"

describe("canonical city rule", () => {
    it("ignores case, punctuation, diacritics and a trailing City", () => {
        expect(normalizeCityName("Cagayan de Oro")).toBe("cagayan de oro")
        expect(normalizeCityName("CAGAYAN-DE-ORO")).toBe("cagayan de oro")
        expect(normalizeCityName("  Cagayan de Oro City  ")).toBe(
            "cagayan de oro",
        )
        expect(normalizeCityName("Cagayan de Oro, City")).toBe(
            "cagayan de oro",
        )
        expect(normalizeCityName("Parañaque City")).toBe("paranaque")
        expect(isSameCity("Cagayan de Oro", "Cagayan de Oro City")).toBe(true)
        expect(isSameCity("cagayan-de-oro-city", "CAGAYAN DE ORO")).toBe(true)
    })

    it("never merges a city whose name only contains another as a substring", () => {
        expect(isSameCity("Bago", "Bagong")).toBe(false)
        expect(isSameCity("San Juan", "San Juanico")).toBe(false)
        expect(isSameCity("Cagayan de Oro", "Cagayan de Oro Heights")).toBe(
            false,
        )
    })

    it("resolves the canonical spelling and slug without changing single-spelling URLs", () => {
        expect(
            canonicalCitySlug(["Cagayan de Oro", "Cagayan de Oro City"]),
        ).toBe("cagayan-de-oro")
        expect(canonicalCitySlug(["Cagayan de Oro City", "Cagayan de Oro"])).toBe(
            "cagayan-de-oro",
        )
        expect(canonicalCityName(["Cagayan de Oro", "Cagayan de Oro City"])).toBe(
            "Cagayan de Oro",
        )
        expect(canonicalCitySlug(["Cebu City"])).toBe("cebu-city")
        expect(canonicalCitySlug(["Cebu", "Cebu City"])).toBe("cebu")
        expect(toCitySlug("Cebu City")).toBe("cebu-city")
    })

    it("normalizes provinces by case and punctuation without stripping City", () => {
        expect(normalizeProvinceName("Misamis Oriental")).toBe(
            "misamis oriental",
        )
        expect(isSameProvince("misamis-oriental", "MISAMIS ORIENTAL")).toBe(true)
        expect(isSameProvince("Misamis Oriental", "Misamis Occidental")).toBe(
            false,
        )
        expect(canonicalCityPairKey("Misamis Oriental", "Cagayan de Oro City")).toBe(
            "misamis oriental\u0000cagayan de oro",
        )
    })

    it("groups every spelling of one city under the same canonical pair", () => {
        const groups = groupCanonicalCities([
            {
                province: "Misamis Oriental",
                city: "Cagayan de Oro City",
                updatedAt: "2026-12-02T00:00:00Z",
            },
            {
                province: "misamis-oriental",
                city: "Cagayan de Oro",
                updatedAt: "2026-12-01T00:00:00Z",
            },
            {
                province: "Misamis Oriental",
                city: "Cagayan de Oro Heights",
                updatedAt: "2026-12-03T00:00:00Z",
            },
            {
                province: "Cebu",
                city: "Cagayan de Oro",
                updatedAt: "2026-12-04T00:00:00Z",
            },
        ])

        expect(groups).toHaveLength(3)
        const cdo = groups.find(
            (group) =>
                group.province === "Misamis Oriental" &&
                group.city === "Cagayan de Oro",
        )
        expect(cdo).toBeDefined()
        expect(cdo?.citySlug).toBe("cagayan-de-oro")
        expect(cdo?.provinceSlug).toBe("misamis-oriental")
        expect(cdo?.entries).toHaveLength(2)
        expect(
            cdo?.entries.map((entry) => entry.city).sort(),
        ).toEqual(["Cagayan de Oro", "Cagayan de Oro City"])
        expect(
            groups.some((group) => group.city === "Cagayan de Oro Heights"),
        ).toBe(true)
        expect(
            groups.some(
                (group) =>
                    group.province === "Cebu" &&
                    group.city === "Cagayan de Oro",
            ),
        ).toBe(true)
    })
})
