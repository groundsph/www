import { describe, it, expect, mock, afterEach } from "bun:test"
import { render, cleanup, screen } from "@testing-library/react"

mock.module("@/components/layout/AuthProvider", () => ({
    useAuth: () => ({ user: null, loading: false }),
}))
mock.module("@/components/suggestions/SuggestMenuItemButton", () => ({
    default: () => null,
}))
mock.module("@/components/suggestions/MenuOcrScanButton", () => ({
    default: () => null,
}))

import MenuContent from "@/components/menu/MenuContent"

function item(overrides: Record<string, unknown> = {}) {
    return {
        id: "item-1",
        name: "Latte",
        description: "House latte",
        price: 150,
        category: "Espresso Drinks",
        imageUrl: null,
        isSignature: false,
        isAvailable: true,
        isFood: false,
        isHot: true,
        isCold: false,
        calories: null,
        isVegan: false,
        isVegetarian: false,
        allergens: null,
        sizeOptions: null,
        communitySubmitted: false,
        ...overrides,
    } as never
}

function renderMenu(menuItems: unknown[], userAllergens: string[] = []) {
    return render(
        <MenuContent
            menuItems={menuItems as never}
            categories={[...new Set(menuItems.map((i) => (i as { category: string }).category))]}
            cafeId='cafe-1'
            cafeName='Kapi Corner'
            cafeSlug='kapi-corner'
            userAllergens={userAllergens}
        />,
    )
}

describe("MenuContent — allergens and beginner picks", () => {
    afterEach(() => cleanup())

    it("labels allergens declared on a menu item", () => {
        renderMenu([item({ allergens: ["milk", "peanuts"] })])

        expect(screen.getAllByText(/Contains: Milk, Peanuts/).length).toBeGreaterThan(0)
    })

    it("flags an item containing one of the visitor's tracked allergens", () => {
        renderMenu([item({ allergens: ["milk"] })], ["milk"])

        expect(
            screen.getAllByText(/Contains your allergen: Milk/).length,
        ).toBeGreaterThan(0)
    })

    it("does not flag a tracked allergen the item does not carry", () => {
        renderMenu([item({ allergens: ["milk"] })], ["peanuts"])

        expect(screen.queryByText(/Contains your allergen/)).toBeNull()
    })

    it("renders per-size totals from the item's size options", () => {
        renderMenu([
            item({
                name: "Latte",
                sizeOptions: [
                    { label: "Hot 12oz", price: 190 },
                    { label: "Iced 16oz", price: 200 },
                ],
            }),
        ])

        expect(
            screen.getAllByText("Hot 12oz ₱190 · Iced 16oz ₱200").length,
        ).toBeGreaterThan(0)
    })

    it("marks the owner's showcased item as Featured", () => {
        renderMenu([item({ name: "Ube Latte", isShowcased: true })])

        expect(screen.getAllByText("Featured").length).toBeGreaterThan(0)
    })

    it("shows a New to coffee card with mild picks, and hides it otherwise", () => {
        renderMenu([item({ name: "Latte" })])
        expect(screen.getByText("New to coffee?")).toBeTruthy()
    })

    it("omits the New to coffee card when the menu has no mild candidates", () => {
        renderMenu([
            item({ name: "Espresso", category: "Coffee" }),
            item({ name: "Americano", category: "Coffee" }),
        ])
        expect(screen.queryByText("New to coffee?")).toBeNull()
    })
})
