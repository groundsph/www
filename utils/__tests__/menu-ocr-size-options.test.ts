import { describe, it, expect } from "bun:test"
import {
    MENU_EXTRACTION_SYSTEM_PROMPT,
    parseOcrMenuItems,
} from "@/utils/ai/menu-ocr"
import { ocrItemToMenuItem } from "@/utils/menu-item-mapping"

const rawWithSizes = JSON.stringify([
    {
        name: "Latte",
        category: "Espresso Drinks",
        price: 190,
        description: "Smooth espresso with steamed milk",
        is_hot: true,
        is_cold: true,
        size_options: [
            { label: "Hot 12oz", price: 190 },
            { label: "Hot 16oz", price: "210" },
            { label: "Iced 16oz", price: 200 },
            { label: "Iced 22oz", price: 220 },
        ],
    },
])

describe("menu OCR size options", () => {
    it("tells the model to emit per-size prices as size_options, not description", () => {
        expect(MENU_EXTRACTION_SYSTEM_PROMPT).toContain("size_options")
        expect(MENU_EXTRACTION_SYSTEM_PROMPT).toMatch(/not.*description/i)
        expect(MENU_EXTRACTION_SYSTEM_PROMPT).toMatch(/label/)
        expect(MENU_EXTRACTION_SYSTEM_PROMPT).toMatch(/price/)
    })

    it("parses size_options from the model response, coercing string prices", () => {
        const [item] = parseOcrMenuItems(rawWithSizes)
        expect(item.size_options).toEqual([
            { label: "Hot 12oz", price: 190 },
            { label: "Hot 16oz", price: 210 },
            { label: "Iced 16oz", price: 200 },
            { label: "Iced 22oz", price: 220 },
        ])
        expect(item.description).toBe("Smooth espresso with steamed milk")
    })

    it("drops size options with no label or a non-numeric price", () => {
        const [item] = parseOcrMenuItems(
            JSON.stringify([
                {
                    name: "Odd",
                    category: "Coffee",
                    price: 100,
                    size_options: [
                        { label: "", price: 100 },
                        { label: "Large", price: "nope" },
                        { label: "Large", price: 120 },
                    ],
                },
            ]),
        )
        expect(item.size_options).toEqual([{ label: "Large", price: 120 }])
    })

    it("carries size options into the staged submission menu item", () => {
        const [item] = parseOcrMenuItems(rawWithSizes)
        const mapped = ocrItemToMenuItem(item)
        expect(mapped.sizeOptions).toEqual([
            { label: "Hot 12oz", price: 190 },
            { label: "Hot 16oz", price: 210 },
            { label: "Iced 16oz", price: 200 },
            { label: "Iced 22oz", price: 220 },
        ])
    })

    it("leaves sizeOptions empty when the scan had none", () => {
        const [item] = parseOcrMenuItems(
            JSON.stringify([
                { name: "Espresso", category: "Coffee", price: 100 },
            ]),
        )
        expect(ocrItemToMenuItem(item).sizeOptions).toEqual([])
    })
})
