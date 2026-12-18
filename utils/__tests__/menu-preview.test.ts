import { describe, it, expect } from "bun:test"
import { sortMenuPreviewItems } from "@/utils/menu-preview"

type Item = {
    name: string
    category: string
    is_signature?: boolean | null
    is_showcased?: boolean | null
    is_available?: boolean | null
}

const make = (overrides: Item): Item => ({
    name: overrides.name,
    category: overrides.category,
    is_signature: false,
    is_showcased: false,
    is_available: true,
    ...overrides,
})

describe("sortMenuPreviewItems", () => {
    it("puts the showcased item first, ahead of specialty and signature items", () => {
        const items = [
            make({ name: "Specialty Barako", category: "Specialty Drinks", is_signature: true }),
            make({ name: "Ube Latte", category: "Milk Drinks", is_showcased: true }),
            make({ name: "Plain Latte", category: "Milk Drinks" }),
        ]
        expect(sortMenuPreviewItems(items).map((i) => i.name)).toEqual([
            "Ube Latte",
            "Specialty Barako",
            "Plain Latte",
        ])
    })

    it("keeps specialty above signature, and is stable otherwise", () => {
        const items = [
            make({ name: "Plain Latte", category: "Milk Drinks" }),
            make({ name: "Signature Mocha", category: "Milk Drinks", is_signature: true }),
            make({ name: "Specialty Pour Over", category: "Specialty Drinks" }),
            make({ name: "Plain Americano", category: "Coffee" }),
        ]
        expect(sortMenuPreviewItems(items).map((i) => i.name)).toEqual([
            "Specialty Pour Over",
            "Signature Mocha",
            "Plain Latte",
            "Plain Americano",
        ])
    })
})
