import { weatherLabel, type WeatherSummary } from "./weather-picks"

const WTTR_ENDPOINT = "https://wttr.in"
const FETCH_TIMEOUT_MS = 6000
const COORD_GRID = 0.05

export interface WeatherResult {
    weather: WeatherSummary
    label: string
}

export interface WeatherFetchOptions {
    fetchImpl?: typeof fetch
    timeoutMs?: number
    endpoint?: string
}

const inFlight = new Map<string, Promise<WeatherResult | null>>()

function snap(value: number): number {
    return Math.round(value / COORD_GRID) * COORD_GRID
}

function isFiniteCoordinate(lat: unknown, lng: unknown): boolean {
    return (
        typeof lat === "number" &&
        typeof lng === "number" &&
        Number.isFinite(lat) &&
        Number.isFinite(lng) &&
        lat >= -90 &&
        lat <= 90 &&
        lng >= -180 &&
        lng <= 180
    )
}

function toNumber(value: unknown, fallback: number): number {
    const parsed =
        typeof value === "number" ? value : Number.parseFloat(String(value ?? ""))
    return Number.isFinite(parsed) ? parsed : fallback
}

function parseCondition(
    condition: Record<string, unknown> | undefined,
): WeatherSummary | null {
    if (!condition || typeof condition !== "object") return null
    const tempC = toNumber(condition.temp_C, Number.NaN)
    if (!Number.isFinite(tempC)) return null

    const weatherDesc = condition.weatherDesc
    const description =
        Array.isArray(weatherDesc) && weatherDesc.length > 0
            ? String((weatherDesc[0] as Record<string, unknown>)?.value ?? "")
            : ""

    return {
        tempC,
        feelsLikeC: toNumber(condition.FeelsLikeC, tempC),
        humidity: toNumber(condition.humidity, 0),
        precipMM: toNumber(condition.precipMM, 0),
        condition: description.trim(),
        weatherCode: toNumber(condition.weatherCode, 0),
    }
}

async function requestWeather(
    requestLat: string,
    requestLng: string,
    options: WeatherFetchOptions,
): Promise<WeatherResult | null> {
    const fetchImpl = options.fetchImpl ?? globalThis.fetch
    const endpoint = options.endpoint ?? WTTR_ENDPOINT
    const timeoutMs = options.timeoutMs ?? FETCH_TIMEOUT_MS
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs)

    try {
        const response = await fetchImpl(
            `${endpoint}/${requestLat},${requestLng}?format=j1`,
            {
                signal: controller.signal,
                headers: { "User-Agent": "GroundsPH/1.0 (+https://grounds.ph)" },
                cache: "no-store",
            },
        )
        if (!response.ok) return null

        const data = (await response.json()) as {
            current_condition?: Record<string, unknown>[]
        }
        const weather = parseCondition(data?.current_condition?.[0])
        if (!weather) return null

        return { weather, label: weatherLabel(weather) }
    } catch {
        return null
    } finally {
        clearTimeout(timeoutId)
    }
}

/**
 * Current conditions at a coordinate from wttr.in, snapped to a ~5km grid.
 * Returns null on any failure so callers degrade to no weather context.
 */
export async function getCurrentWeather(
    lat: number,
    lng: number,
    options: WeatherFetchOptions = {},
): Promise<WeatherResult | null> {
    if (!isFiniteCoordinate(lat, lng)) return null

    const requestLat = snap(lat).toFixed(4)
    const requestLng = snap(lng).toFixed(4)
    const key = `${requestLat},${requestLng}`
    const usingDefaultFetch = options.fetchImpl === undefined && options.endpoint === undefined

    if (usingDefaultFetch) {
        const existing = inFlight.get(key)
        if (existing) return existing
    }

    const request = requestWeather(requestLat, requestLng, options).finally(() => {
        if (usingDefaultFetch) inFlight.delete(key)
    })

    if (usingDefaultFetch) inFlight.set(key, request)
    return request
}
