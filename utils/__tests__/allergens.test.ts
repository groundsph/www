import { describe, it, expect } from "bun:test"
import {
    ALLERGENS,
    allergenLabels,
    hasUserAllergen,
    isAllergen,
    normalizeAllergens,
} from "@/utils/allergens"

describe("allergen vocabulary", () => {
    it("covers the nine major allergens", () => {
        expect(ALLERGENS).toEqual([
            "milk",
            "eggs",
            "peanuts",
            "tree_nuts",
            "wheat_gluten",
            "soy",
            "fish",
            "shellfish",
            "sesame",
        ])
    })

    it("validates tokens against the vocabulary", () => {
        expect(isAllergen("peanuts")).toBe(true)
        expect(isAllergen("Peanuts")).toBe(false)
        expect(isAllergen("gluten")).toBe(false)
    })
})

describe("normalizeAllergens", () => {
    it("keeps known tokens, drops unknown ones, dedupes and orders canonically", () => {
        expect(
            normalizeAllergens(["sesame", "milk", "milk", "unicorn_dust"]),
        ).toEqual(["milk", "sesame"])
    })

    it("handles null, undefined and empty input", () => {
        expect(normalizeAllergens(null)).toEqual([])
        expect(normalizeAllergens(undefined)).toEqual([])
        expect(normalizeAllergens([])).toEqual([])
    })
})

describe("allergenLabels", () => {
    it("returns human labels in canonical order", () => {
        expect(allergenLabels(["sesame", "milk"])).toEqual(["Milk", "Sesame"])
    })

    it("ignores unknown tokens", () => {
        expect(allergenLabels(["nope"])).toEqual([])
    })
})

describe("hasUserAllergen", () => {
    it("is true only when an item carries an allergen the user tracks", () => {
        expect(hasUserAllergen(["milk", "peanuts"], ["peanuts"])).toBe(true)
        expect(hasUserAllergen(["milk"], ["peanuts"])).toBe(false)
        expect(hasUserAllergen(["milk"], [])).toBe(false)
        expect(hasUserAllergen(null, ["milk"])).toBe(false)
    })
})
