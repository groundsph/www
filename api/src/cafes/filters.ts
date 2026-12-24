import { failValidation } from "../query"

export const PRICE_LEVELS = ["budget", "mid", "premium", "luxury"] as const
export type PriceLevelValue = (typeof PRICE_LEVELS)[number]

export const COFFEE_STYLES = ["classic", "artisan"] as const
export type CoffeeStyleValue = (typeof COFFEE_STYLES)[number]

const FILTERABLE_PAYMENT_METHODS = [
    "card",
    "gcash",
    "qr_ph",
    "google_pay",
    "apple_pay",
] as const

const PAYMENT_METHOD_ALIASES: Record<string, string> = {
    credit_card: "card",
    debit_card: "card",
    qrph: "qr_ph",
    bank_transfer: "qr_ph",
    bpi: "qr_ph",
}

export interface CafeNearMeFilter {
    city?: string
    province?: string
    region?: string
}

export interface CafeListFilters {
    search?: string
    has_wifi?: boolean
    has_smoking?: boolean
    has_sockets?: boolean
    has_parking?: boolean
    has_aircon?: boolean
    is_pet_friendly?: boolean
    has_outdoor_seating?: boolean
    has_indoor_seating?: boolean
    has_restroom?: boolean
    has_bidet?: boolean
    has_non_dairy?: boolean
    has_decaf?: boolean
    is_work_friendly?: boolean
    is_24_7?: boolean
    is_halal_certified?: boolean
    price_level?: PriceLevelValue
    coffee_style?: CoffeeStyleValue
    region?: string
    near_me?: CafeNearMeFilter
    tags?: string[]
    payment_methods?: string[]
    exclude_hidden_gems?: boolean
    include_chains?: boolean
}

export type CafeOpenNowSelection =
    | { readonly active: false; readonly asOf: null; readonly asOfIso: null }
    | { readonly active: true; readonly asOf: Date; readonly asOfIso: string }

// ISO 8601 with an explicit offset so the instant never depends on the host
// timezone.
const AS_OF_PATTERN =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/

function firstScalar(value: unknown, field: string): unknown {
    if (!Array.isArray(value)) return value
    if (value.length === 0) return undefined
    if (value.length > 1) {
        failValidation(field, "Provide a single value.")
    }
    return value[0]
}

function present(value: unknown): boolean {
    return value !== undefined && value !== null && value !== ""
}

export function parseOptionalString(
    value: unknown,
    field: string,
    maxLength = 200,
): string | undefined {
    const scalar = firstScalar(value, field)
    if (!present(scalar)) return undefined
    if (typeof scalar !== "string") {
        failValidation(field, "Must be a string.")
    }
    const trimmed = scalar.trim()
    if (trimmed.length === 0) return undefined
    if (trimmed.length > maxLength) {
        failValidation(field, `Must be at most ${maxLength} characters.`)
    }
    return trimmed
}

export function parseOptionalBoolean(
    value: unknown,
    field: string,
): boolean | undefined {
    const scalar = firstScalar(value, field)
    if (!present(scalar)) return undefined
    if (typeof scalar === "boolean") return scalar
    if (typeof scalar === "string") {
        const normalized = scalar.trim().toLowerCase()
        if (["true", "1", "yes", "on"].includes(normalized)) return true
        if (["false", "0", "no", "off"].includes(normalized)) return false
    }
    failValidation(field, "Must be true or false.")
}

function parseOptionalEnum<const T extends readonly string[]>(
    value: unknown,
    field: string,
    allowed: T,
): T[number] | undefined {
    const scalar = parseOptionalString(value, field, 32)
    if (scalar === undefined) return undefined
    if (!(allowed as readonly string[]).includes(scalar)) {
        failValidation(field, `Must be one of: ${allowed.join(", ")}.`)
    }
    return scalar as T[number]
}

function parseStringList(value: unknown): string[] {
    if (value === undefined || value === null || value === "") return []
    const entries = Array.isArray(value) ? value : [value]
    const result: string[] = []
    for (const entry of entries) {
        if (typeof entry !== "string") continue
        for (const part of entry.split(",")) {
            const token = part.trim()
            if (token.length > 0 && !result.includes(token)) result.push(token)
        }
    }
    return result
}

function normalizePaymentMethod(raw: string): string {
    const token = raw
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
    return PAYMENT_METHOD_ALIASES[token] ?? token
}

/** Mirrors the System's discovery filter taxonomy. */
export function parsePaymentMethodFilter(value: unknown): string[] {
    const allowed = FILTERABLE_PAYMENT_METHODS as readonly string[]
    const tokens: string[] = []
    for (const entry of parseStringList(value)) {
        const token = normalizePaymentMethod(entry)
        if (token && allowed.includes(token) && !tokens.includes(token)) {
            tokens.push(token)
        }
    }
    return tokens
}

function alias(
    query: Record<string, unknown>,
    ...keys: string[]
): unknown {
    for (const key of keys) {
        if (present(query[key])) return query[key]
    }
    return undefined
}

export function parseCafeOpenNow(
    query: Record<string, unknown>,
): CafeOpenNowSelection {
    const openNow =
        parseOptionalBoolean(alias(query, "open_now"), "open_now") === true
    const rawAsOf = parseOptionalString(
        alias(query, "as_of"),
        "as_of",
        64,
    )

    if (!openNow) {
        if (rawAsOf !== undefined) {
            failValidation("as_of", "as_of requires open_now=true.")
        }
        return { active: false, asOf: null, asOfIso: null }
    }

    let asOf: Date
    if (rawAsOf === undefined) {
        asOf = new Date()
    } else {
        if (!AS_OF_PATTERN.test(rawAsOf)) {
            failValidation(
                "as_of",
                "Must be an ISO 8601 timestamp with an explicit offset.",
            )
        }
        const parsed = Date.parse(rawAsOf)
        if (Number.isNaN(parsed)) {
            failValidation("as_of", "Must be a valid ISO 8601 timestamp.")
        }
        asOf = new Date(parsed)
    }

    return { active: true, asOf, asOfIso: asOf.toISOString() }
}

/** Stable serialisation of the applied filter set for cursor binding. */
export function cafeFilterBindingKey(filters: CafeListFilters): string {
    const canonical: Record<string, unknown> = {}
    for (const key of Object.keys(filters).sort()) {
        const value = (filters as Record<string, unknown>)[key]
        if (value === undefined) continue
        if (Array.isArray(value)) {
            canonical[key] = [...value].sort()
        } else if (value !== null && typeof value === "object") {
            const nested: Record<string, unknown> = {}
            for (const nestedKey of Object.keys(value).sort()) {
                const nestedValue = (value as Record<string, unknown>)[nestedKey]
                if (nestedValue !== undefined) nested[nestedKey] = nestedValue
            }
            canonical[key] = nested
        } else {
            canonical[key] = value
        }
    }
    return JSON.stringify(canonical)
}

export function parseCafeListFilters(
    query: Record<string, unknown>,
): CafeListFilters {
    const filters: CafeListFilters = {}

    const search = parseOptionalString(query.search, "search", 200)
    if (search !== undefined) filters.search = search

    const booleans: Array<[keyof CafeListFilters, string[]]> = [
        ["has_wifi", ["has_wifi"]],
        ["has_smoking", ["has_smoking"]],
        ["has_sockets", ["has_sockets"]],
        ["has_parking", ["has_parking"]],
        ["has_aircon", ["has_aircon"]],
        ["is_pet_friendly", ["is_pet_friendly"]],
        ["has_outdoor_seating", ["has_outdoor_seating"]],
        ["has_indoor_seating", ["has_indoor_seating"]],
        ["has_restroom", ["has_restroom"]],
        ["has_bidet", ["has_bidet"]],
        ["has_non_dairy", ["has_non_dairy"]],
        ["has_decaf", ["has_decaf"]],
        ["is_work_friendly", ["is_work_friendly"]],
        ["is_24_7", ["is_24_7"]],
        ["is_halal_certified", ["is_halal_certified", "isHalalCertified"]],
        ["exclude_hidden_gems", ["exclude_hidden_gems", "excludeHiddenGems"]],
        ["include_chains", ["include_chains", "includeChains"]],
    ]
    for (const [target, keys] of booleans) {
        const raw = alias(query, ...keys)
        const parsed = parseOptionalBoolean(raw, keys[0]!)
        if (parsed !== undefined) {
            ;(filters as Record<string, unknown>)[target] = parsed
        }
    }

    const priceLevel = parseOptionalEnum(
        alias(query, "price_level", "priceLevel"),
        "price_level",
        PRICE_LEVELS,
    )
    if (priceLevel !== undefined) filters.price_level = priceLevel

    const coffeeStyle = parseOptionalEnum(
        alias(query, "coffee_style", "coffeeStyle"),
        "coffee_style",
        COFFEE_STYLES,
    )
    if (coffeeStyle !== undefined) filters.coffee_style = coffeeStyle

    const region = parseOptionalString(alias(query, "region"), "region", 200)
    if (region !== undefined) filters.region = region

    const nearCity = parseOptionalString(
        alias(query, "near_me_city", "nearMeCity", "city"),
        "near_me_city",
        200,
    )
    const nearProvince = parseOptionalString(
        alias(query, "near_me_province", "nearMeProvince", "province"),
        "near_me_province",
        200,
    )
    const nearRegion = parseOptionalString(
        alias(query, "near_me_region", "nearMeRegion"),
        "near_me_region",
        200,
    )
    if (nearCity || nearProvince || nearRegion) {
        filters.near_me = {}
        if (nearCity) filters.near_me.city = nearCity
        if (nearProvince) filters.near_me.province = nearProvince
        if (nearRegion) filters.near_me.region = nearRegion
    }

    const tags = parseStringList(alias(query, "tags"))
    if (tags.length > 0) filters.tags = tags

    const paymentMethods = parsePaymentMethodFilter(
        alias(query, "payment_methods", "paymentMethods"),
    )
    if (paymentMethods.length > 0) filters.payment_methods = paymentMethods

    return filters
}
