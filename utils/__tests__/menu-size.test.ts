import { describe, it, expect } from "bun:test"
import {
    formatSizeOptionsSummary,
    parseSizeOptionsFromDescription,
} from "@/utils/menu-size"

describe("parseSizeOptionsFromDescription — temperature and size pricing", () => {
    it("splits hot/iced by size into labelled size options", () => {
        const parsed = parseSizeOptionsFromDescription(
            "Hot 12oz 190 / 16oz 210; Iced 16oz 200 / 22oz 220",
            190,
        )
        expect(parsed).toEqual({
            sizeOptions: [
                { label: "Hot 12oz", price: 190 },
                { label: "Hot 16oz", price: 210 },
                { label: "Iced 16oz", price: 200 },
                { label: "Iced 22oz", price: 220 },
            ],
            description: null,
        })
    })

    it("handles a size-only line with the base price", () => {
        expect(parseSizeOptionsFromDescription("Hot 12oz only", 185)).toEqual({
            sizeOptions: [{ label: "Hot 12oz", price: 185 }],
            description: null,
        })
    })

    it("handles hot/iced prices without a stated size", () => {
        expect(parseSizeOptionsFromDescription("Hot 130; Iced 150", 130)).toEqual({
            sizeOptions: [
                { label: "Hot", price: 130 },
                { label: "Iced", price: 150 },
            ],
            description: null,
        })
    })
})

describe("parseSizeOptionsFromDescription — parenthesised sizes", () => {
    it("reads two sizes and clears the description", () => {
        expect(
            parseSizeOptionsFromDescription(
                "Available in 16oz (220.00) and 22oz (240.00)",
                220,
            ),
        ).toEqual({
            sizeOptions: [
                { label: "16oz", price: 220 },
                { label: "22oz", price: 240 },
            ],
            description: null,
        })
    })

    it("keeps the descriptive lead-in and drops only the pricing clause", () => {
        expect(
            parseSizeOptionsFromDescription(
                "Cooler, available in 16oz (155.00) and 22oz (170.00)",
                155,
            ),
        ).toEqual({
            sizeOptions: [
                { label: "16oz", price: 155 },
                { label: "22oz", price: 170 },
            ],
            description: "Cooler",
        })
    })
})

describe("parseSizeOptionsFromDescription — non-matches", () => {
    it("returns null for ordinary descriptions", () => {
        expect(
            parseSizeOptionsFromDescription(
                "Classic white sauce with mushroom, cheese and ham",
                220,
            ),
        ).toBeNull()
        expect(parseSizeOptionsFromDescription("2pcs. Classic pancakes", 120)).toBeNull()
        expect(
            parseSizeOptionsFromDescription("1:2.5 Coffee to Milk", 190),
        ).toBeNull()
        expect(parseSizeOptionsFromDescription("Seasonal Flavored Hot Tea", 90)).toBeNull()
        expect(parseSizeOptionsFromDescription("", 100)).toBeNull()
    })
})

describe("formatSizeOptionsSummary", () => {
    it("renders a compact one-line summary of sizes and totals", () => {
        expect(
            formatSizeOptionsSummary([
                { label: "Hot 12oz", price: 190 },
                { label: "Iced 16oz", price: 200 },
            ]),
        ).toBe("Hot 12oz ₱190 · Iced 16oz ₱200")
    })

    it("returns an empty string for no sizes", () => {
        expect(formatSizeOptionsSummary([])).toBe("")
        expect(formatSizeOptionsSummary(null)).toBe("")
    })
})
