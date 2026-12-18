import { describe, it, expect } from "bun:test"
import { suggestBeginnerDrinks } from "@/utils/new-to-coffee"

function drink(overrides: {
    name: string
    category?: string
    price?: number
    isFood?: boolean
    isAvailable?: boolean
    isSignature?: boolean
}) {
    return {
        id: overrides.name,
        name: overrides.name,
        price: overrides.price ?? 150,
        category: overrides.category ?? "Espresso Drinks",
        isFood: overrides.isFood ?? false,
        isAvailable: overrides.isAvailable ?? true,
        isSignature: overrides.isSignature ?? false,
    }
}

describe("suggestBeginnerDrinks", () => {
    it("picks milk-based espresso drinks first and explains why", () => {
        const picks = suggestBeginnerDrinks([
            drink({ name: "Espresso", category: "Coffee" }),
            drink({ name: "Latte", category: "Espresso Drinks" }),
            drink({ name: "Pour Over", category: "Coffee" }),
        ])

        expect(picks[0]?.item.name).toBe("Latte")
        expect(picks[0]?.reason).toMatch(/milk/i)
    })

    it("never picks black coffee, cold brew or pour over when a mild drink exists", () => {
        const picks = suggestBeginnerDrinks([
            drink({ name: "Americano", category: "Coffee" }),
            drink({ name: "Cold Brew", category: "Cold Brew" }),
            drink({ name: "Pour Over", category: "Coffee" }),
            drink({ name: "Hot Chocolate", category: "Non-Coffee" }),
        ])

        const names = picks.map((pick) => pick.item.name)
        expect(names).toContain("Hot Chocolate")
        expect(names).not.toContain("Americano")
        expect(names).not.toContain("Cold Brew")
        expect(names).not.toContain("Pour Over")
    })

    it("skips food, unavailable items and items with no beginner signal", () => {
        const picks = suggestBeginnerDrinks([
            drink({ name: "Croissant", category: "Pastries", isFood: true }),
            drink({ name: "Latte", category: "Espresso Drinks", isAvailable: false }),
            drink({ name: "Mystery Brew", category: "Other" }),
        ])

        expect(picks).toEqual([])
    })

    it("caps the list and orders stronger signals first", () => {
        const picks = suggestBeginnerDrinks([
            drink({ name: "House Latte", category: "Espresso Drinks" }),
            drink({ name: "Cappuccino", category: "Espresso Drinks" }),
            drink({ name: "Chocolate", category: "Non-Coffee" }),
            drink({ name: "Milk Tea", category: "Milk Drinks" }),
        ], 3)

        expect(picks).toHaveLength(3)
        expect(picks.map((pick) => pick.item.name)).toContain("House Latte")
    })
})
