/**
 * Weather-driven drink recommendations for the API.
 *
 * The API duplicates the System's pure ranking logic (ADR 0004) so it can
 * answer the Surprise Me roll without importing the frozen application's
 * helpers. The rules mirror `utils/weather-picks.ts`: showcased items lead
 * signatures, signatures lead drinks, food is a last resort, and the weather
 * score is the draw weight.
 */

export interface WeatherSummary {
    tempC: number
    feelsLikeC: number
    humidity: number
    precipMM: number
    condition: string
    weatherCode: number
}

export type WeatherClass = "rainy" | "hot" | "humid" | "cool" | "mild"

export interface RankableMenuItem {
    id: string
    name: string
    price: number
    isSignature?: boolean | null
    isShowcased?: boolean | null
    isAvailable?: boolean | null
    isFood?: boolean | null
    isHot?: boolean | null
    isCold?: boolean | null
    sortOrder?: number | null
}

export interface WeatherPick<T extends RankableMenuItem = RankableMenuItem> {
    item: T
    reason: string | null
}

const RAIN_CODES = new Set([
    176, 185, 263, 266, 281, 284, 293, 296, 299, 302, 305, 308, 311, 314, 317,
    320, 350, 353, 356, 359, 362, 365, 368, 371, 374, 377, 386, 389, 392, 395,
])

const HOT_FELT_C = 32
const COOL_TEMP_C = 22
const HUMID_PERCENT = 75
const HUMID_FELT_C = 28

export function isRainyWeather(weather: WeatherSummary): boolean {
    return weather.precipMM > 0 || RAIN_CODES.has(weather.weatherCode)
}

export function classifyWeather(weather: WeatherSummary): WeatherClass {
    if (isRainyWeather(weather)) return "rainy"
    if (weather.feelsLikeC >= HOT_FELT_C) return "hot"
    if (weather.humidity >= HUMID_PERCENT && weather.feelsLikeC >= HUMID_FELT_C) {
        return "humid"
    }
    if (weather.tempC <= COOL_TEMP_C) return "cool"
    return "mild"
}

const WANTS_COLD: Record<WeatherClass, boolean> = {
    hot: true,
    humid: true,
    rainy: false,
    cool: false,
    mild: false,
}

function formatTemperature(weather: WeatherSummary): string {
    return `${Math.round(weather.tempC)}°C`
}

export function weatherReason(weather: WeatherSummary): string {
    const temperature = formatTemperature(weather)

    switch (classifyWeather(weather)) {
        case "rainy":
            return `${temperature} and rainy — something warm`
        case "hot":
            return `${temperature} out — go cold`
        case "humid":
            return `${temperature} and ${Math.round(weather.humidity)}% humidity — go cold`
        case "cool":
            return `Cool at ${temperature} — a hot cup fits`
        default:
            return `${temperature} and mild — take your pick`
    }
}

function scoreItem(
    item: RankableMenuItem,
    weatherClass: WeatherClass,
    allowFood: boolean,
): number {
    let score = 0

    if (item.isFood && !allowFood) return Number.NEGATIVE_INFINITY

    const wantsCold = WANTS_COLD[weatherClass]
    if (item.isCold && wantsCold) score += 3
    if (item.isHot && !wantsCold) score += 3
    if (item.isCold && !wantsCold) score -= 2
    if (item.isHot && wantsCold) score -= 2

    if (item.isSignature) score += 2
    score += item.isAvailable === false ? -5 : 2

    return score
}

export function rankMenuItemsForWeather<T extends RankableMenuItem>(
    items: readonly T[],
    weather: WeatherSummary,
): WeatherPick<T> | null {
    if (items.length === 0) return null

    const weatherClass = classifyWeather(weather)
    const drinks = items.filter((item) => !item.isFood)
    const pool = drinks.length > 0 ? drinks : items
    const allowFood = drinks.length === 0

    const ranked = pool
        .map((item) => ({ item, score: scoreItem(item, weatherClass, allowFood) }))
        .filter((entry) => Number.isFinite(entry.score))
        .sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score
            const orderA = a.item.sortOrder ?? 0
            const orderB = b.item.sortOrder ?? 0
            if (orderA !== orderB) return orderA - orderB
            return a.item.name.localeCompare(b.item.name)
        })

    if (ranked.length === 0) return null

    return { item: ranked[0].item, reason: weatherReason(weather) }
}

function sortWeighted<T extends RankableMenuItem>(
    weighted: Array<{ item: T; weight: number }>,
): Array<{ item: T; weight: number }> {
    return weighted.sort((a, b) => {
        if (b.weight !== a.weight) return b.weight - a.weight
        const orderA = a.item.sortOrder ?? 0
        const orderB = b.item.sortOrder ?? 0
        if (orderA !== orderB) return orderA - orderB
        return a.item.name.localeCompare(b.item.name)
    })
}

/**
 * Roll a menu item for a cafe, weighted by the weather.
 *
 * When weather is unavailable the roll still answers: the same preference
 * order applies (showcased, signatures, drinks, food) with uniform odds, and
 * no reason is attached. Weather-aware clients pass the observation from
 * `GET /v1/explore/weather`.
 */
export function rollMenuPick<T extends RankableMenuItem>(
    items: readonly T[],
    weather: WeatherSummary | null | undefined,
    random: () => number = Math.random,
): WeatherPick<T> | null {
    if (items.length === 0) return null

    const available = items.filter((item) => item.isAvailable !== false)
    const source = available.length > 0 ? available : items

    const showcased = source.filter((item) => item.isShowcased)
    const signatures = source.filter((item) => item.isSignature)
    const drinks = source.filter((item) => !item.isFood)
    const pool =
        showcased.length > 0
            ? showcased
            : signatures.length > 0
              ? signatures
              : drinks.length > 0
                ? drinks
                : source

    const weighted = sortWeighted(
        pool.map((item) => ({
            item,
            weight: weather
                ? Math.max(1, scoreItem(item, classifyWeather(weather), true))
                : 1,
        })),
    )

    const total = weighted.reduce((sum, entry) => sum + entry.weight, 0)
    let target = random() * total

    for (const entry of weighted) {
        target -= entry.weight
        if (target < 0) {
            return {
                item: entry.item,
                reason: weather ? weatherReason(weather) : null,
            }
        }
    }

    const last = weighted[weighted.length - 1]
    return {
        item: last.item,
        reason: weather ? weatherReason(weather) : null,
    }
}

export function weatherLabel(weather: WeatherSummary): string {
    const temperature = `${Math.round(weather.tempC)}°C`
    const condition = weather.condition?.trim()
    if (!condition) return temperature
    return `${temperature} · ${condition}`
}
