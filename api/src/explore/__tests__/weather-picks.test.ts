import { describe, expect, test } from "bun:test"
import {
    classifyWeather,
    isRainyWeather,
    rankMenuItemsForWeather,
    rollMenuPick,
    weatherLabel,
    type RankableMenuItem,
    type WeatherSummary,
} from "../weather-picks"

function weather(overrides: Partial<WeatherSummary> = {}): WeatherSummary {
    return {
        tempC: 30,
        feelsLikeC: 30,
        humidity: 60,
        precipMM: 0,
        condition: "Clear",
        weatherCode: 113,
        ...overrides,
    }
}

function item(overrides: Partial<RankableMenuItem> = {}): RankableMenuItem {
    return {
        id: overrides.id ?? `item-${overrides.name ?? "x"}`,
        name: overrides.name ?? "Latte",
        price: overrides.price ?? 150,
        isSignature: false,
        isShowcased: false,
        isAvailable: true,
        isFood: false,
        isHot: false,
        isCold: false,
        sortOrder: 0,
        ...overrides,
    }
}

describe("weather classification and labels", () => {
    test("rain, heat, humidity, cool and mild classes match the roll's inputs", () => {
        expect(isRainyWeather(weather({ precipMM: 0.2 }))).toBe(true)
        expect(isRainyWeather(weather({ weatherCode: 296 }))).toBe(true)
        expect(isRainyWeather(weather({ weatherCode: 113, precipMM: 0 }))).toBe(false)
        expect(classifyWeather(weather({ precipMM: 1, feelsLikeC: 40 }))).toBe("rainy")
        expect(classifyWeather(weather({ feelsLikeC: 32 }))).toBe("hot")
        expect(classifyWeather(weather({ humidity: 80, feelsLikeC: 28 }))).toBe("humid")
        expect(classifyWeather(weather({ tempC: 22 }))).toBe("cool")
        expect(classifyWeather(weather({ tempC: 26, feelsLikeC: 26, humidity: 50 }))).toBe("mild")
    })

    test("label quotes the station temperature and condition", () => {
        expect(weatherLabel(weather({ tempC: 32.4, condition: "Humid" }))).toBe("32°C · Humid")
        expect(weatherLabel(weather({ tempC: 32, condition: "" }))).toBe("32°C")
    })
})

describe("rankMenuItemsForWeather", () => {
    test("prefers a weather-matching signature drink", () => {
        const hotDay = weather({ tempC: 35, feelsLikeC: 38 })
        const pick = rankMenuItemsForWeather(
            [
                item({ name: "Hot Latte", isHot: true, isSignature: true }),
                item({ name: "Iced Latte", isCold: true }),
            ],
            hotDay,
        )
        expect(pick?.item.name).toBe("Iced Latte")
    })
})

describe("rollMenuPick", () => {
    const hotDay = weather({ tempC: 35, feelsLikeC: 38, humidity: 55 })

    test("returns null for a cafe with no menu", () => {
        expect(rollMenuPick([], hotDay, () => 0)).toBeNull()
    })

    test("prefers the manually showcased item over signatures and drinks", () => {
        const items = [
            item({ name: "Spanish Latte", isCold: true, isSignature: true }),
            item({ name: "New Ube Latte", isShowcased: true }),
            item({ name: "Barako", isHot: true }),
        ]
        expect(rollMenuPick(items, hotDay, () => 0)?.item.name).toBe("New Ube Latte")
        expect(rollMenuPick(items, hotDay, () => 0.999)?.item.name).toBe("New Ube Latte")
    })

    test("weather still weights the odds when several items are showcased", () => {
        const items = [
            item({ name: "Hot Showcase", isHot: true, isShowcased: true }),
            item({ name: "Cold Showcase", isCold: true, isShowcased: true }),
        ]
        expect(rollMenuPick(items, hotDay, () => 0.2)?.item.name).toBe("Cold Showcase")
        expect(rollMenuPick(items, hotDay, () => 0.95)?.item.name).toBe("Hot Showcase")
    })

    test("falls back to signatures when no item is showcased, and ignores sold-out signatures", () => {
        const items = [
            item({ name: "Americano", isCold: true }),
            item({ name: "Sold Out Signature", isCold: true, isSignature: true, isAvailable: false }),
            item({ name: "Signature Mocha", isCold: true, isSignature: true }),
        ]
        expect(rollMenuPick(items, hotDay, () => 0.999)?.item.name).toBe("Signature Mocha")
    })

    test("rolls from drinks when there are no signatures and food only when there are no drinks", () => {
        const drinksAndFood = [
            item({ name: "Croissant", isFood: true }),
            item({ name: "Iced Latte", isCold: true }),
            item({ name: "Hot Latte", isHot: true }),
        ]
        expect(rollMenuPick(drinksAndFood, hotDay, () => 0.999)?.item.name).not.toBe("Croissant")
        expect(rollMenuPick([item({ name: "Croissant", isFood: true })], hotDay, () => 0)?.item.name).toBe(
            "Croissant",
        )
    })

    test("carries the weather reason alongside the rolled item", () => {
        const pick = rollMenuPick([item({ name: "Iced Latte", isCold: true })], hotDay, () => 0)
        expect(pick?.reason).toContain("35°C")
    })

    test("a cafe with no weather still answers and still prefers its showcased item", () => {
        const items = [
            item({ name: "Signature", isSignature: true }),
            item({ name: "Showcased", isShowcased: true }),
        ]
        const pick = rollMenuPick(items, null, () => 0.99)
        expect(pick?.item.name).toBe("Showcased")
        expect(pick?.reason).toBeNull()
    })
})
