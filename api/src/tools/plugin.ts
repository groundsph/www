import { createHash } from "node:crypto"
import { ApiError } from "../contract"
import {
    TOOL_DEFAULT_LIMITS,
    TOOL_MAX_RESULTS,
    TOOL_RESPONSE_CEILINGS,
} from "./limits"
import {
    GROUNDS_INFO,
    KNOWN_FEATURES,
    compareMenuItems,
    findHiddenGems,
    findNearbyCafes,
    getCafeCompareView,
    getCafeHours,
    getCafeMenu,
    getCafeReviews,
    getCafeStats,
    getCafeSummary,
    getTopRatedCafes,
    isUuid,
    listCities,
    listUpcomingEvents,
    searchBlogs,
    searchCafes,
    searchCafesWithFeatures,
    searchMenuItems,
} from "./queries"

export const DEFAULT_SITE_BASE = "https://grounds.ph"
export const TOOL_CACHE_CONTROL =
    "public, max-age=300, stale-while-revalidate=86400"

export interface ToolsPluginOptions {
    databaseUrl?: string
    siteBase?: string
}

export interface ToolHandlerContext {
    query: unknown
    params: unknown
    request: Request
    set: { headers: Record<string, unknown> }
}

function asRecord(value: unknown): Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return {}
    }
    return value as Record<string, unknown>
}

function validationIssue(field: string, message: string): never {
    throw new ApiError("validation_failed", {
        details: { issues: [{ path: field, message }] },
    })
}

function queryString(query: Record<string, unknown>, key: string): string | undefined {
    const value = query[key]
    if (value === undefined || value === null) return undefined
    if (Array.isArray(value)) {
        return value.length > 0 ? String(value[0]) : undefined
    }
    return String(value)
}

function queryStringList(query: Record<string, unknown>, key: string): string[] {
    const value = query[key]
    if (value === undefined || value === null) return []
    const entries = Array.isArray(value) ? value : [value]
    const tokens: string[] = []
    for (const entry of entries) {
        for (const part of String(entry).split(",")) {
            const trimmed = part.trim()
            if (trimmed.length > 0) tokens.push(trimmed)
        }
    }
    return tokens
}

function parseLimit(
    raw: string | undefined,
    defaultLimit: number,
    field = "limit",
): number {
    if (raw === undefined || raw === "") return defaultLimit
    const trimmed = raw.trim()
    if (!/^\d+$/.test(trimmed)) {
        validationIssue(field, "Limit must be an integer.")
    }
    const parsed = Number(trimmed)
    if (!Number.isInteger(parsed) || parsed < 1) {
        validationIssue(field, "Limit must be a positive integer.")
    }
    return Math.min(parsed, TOOL_MAX_RESULTS)
}

function parseOptionalText(
    raw: string | undefined,
    field: string,
    maxLength = 100,
): string | undefined {
    if (raw === undefined) return undefined
    const trimmed = raw.trim()
    if (trimmed.length === 0) return undefined
    if (trimmed.length > maxLength) {
        validationIssue(field, `${field} must be at most ${maxLength} characters.`)
    }
    return trimmed
}

function parseRequiredSlug(raw: string | undefined, field: string): string {
    const value = raw?.trim() ?? ""
    if (value.length === 0) {
        validationIssue(field, `${field} is required.`)
    }
    if (value.length > 120) {
        validationIssue(field, `${field} must be at most 120 characters.`)
    }
    return value
}

function parseSearchQuery(
    raw: string | undefined,
    options: { required: boolean },
): string | undefined {
    if (raw === undefined) {
        if (options.required) validationIssue("q", "The q parameter is required.")
        return undefined
    }
    const trimmed = raw.trim()
    if (trimmed.length === 0) {
        if (options.required) validationIssue("q", "The q parameter is required.")
        return undefined
    }
    if (trimmed.length > 100) {
        validationIssue("q", "The q parameter must be at most 100 characters.")
    }
    return trimmed
}

function parseCoordinate(
    raw: string | undefined,
    field: "lat" | "lng",
): number | undefined {
    if (raw === undefined || raw === "") return undefined
    const trimmed = raw.trim()
    if (!/^-?\d+(\.\d+)?$/.test(trimmed)) {
        validationIssue(field, `${field} must be a number.`)
    }
    const value = Number(trimmed)
    if (!Number.isFinite(value)) {
        validationIssue(field, `${field} must be a finite number.`)
    }
    if (field === "lat" && (value < -90 || value > 90)) {
        validationIssue(field, "lat must be between -90 and 90.")
    }
    if (field === "lng" && (value < -180 || value > 180)) {
        validationIssue(field, "lng must be between -180 and 180.")
    }
    return value
}

function parseRadius(raw: string | undefined): number {
    if (raw === undefined || raw === "") return 1000
    const trimmed = raw.trim()
    if (!/^\d+(\.\d+)?$/.test(trimmed)) {
        validationIssue("radius", "radius must be a number of metres.")
    }
    const value = Number(trimmed)
    if (!Number.isFinite(value) || value < 1 || value > 50000) {
        validationIssue("radius", "radius must be between 1 and 50000 metres.")
    }
    return value
}

const PRICE_LEVELS = ["budget", "mid", "premium", "luxury"] as const
const COFFEE_STYLES = ["classic", "artisan"] as const

function parseChoice(
    raw: string | undefined,
    field: string,
    allowed: readonly string[],
): string | undefined {
    if (raw === undefined) return undefined
    const trimmed = raw.trim().toLowerCase()
    if (trimmed.length === 0) return undefined
    if (!allowed.includes(trimmed)) {
        validationIssue(
            field,
            `${field} must be one of ${allowed.join(", ")}.`,
        )
    }
    return trimmed
}

const FEATURE_ALIASES: Record<string, string> = {
    wifi: "wifi",
    "wi-fi": "wifi",
    "has-wifi": "wifi",
    socket: "sockets",
    sockets: "sockets",
    "power-sockets": "sockets",
    "has-sockets": "sockets",
    aircon: "aircon",
    "air-conditioning": "aircon",
    "has-aircon": "aircon",
    "pet-friendly": "pet-friendly",
    pets: "pet-friendly",
    "is-pet-friendly": "pet-friendly",
    "work-friendly": "work-friendly",
    "is-work-friendly": "work-friendly",
    food: "food",
    "serves-food": "food",
    outdoor: "outdoor",
    "outdoor-seating": "outdoor",
    "has-outdoor-seating": "outdoor",
    parking: "parking",
    "has-parking": "parking",
    halal: "halal",
    "is-halal-certified": "halal",
    decaf: "decaf",
    "has-decaf": "decaf",
    "non-dairy": "non-dairy",
    "has-non-dairy": "non-dairy",
    smoking: "smoking",
    "has-smoking": "smoking",
}

const DIRECT_FEATURE_PARAMS: Record<string, string> = {
    wifi: "wifi",
    hasWifi: "wifi",
    has_wifi: "wifi",
    sockets: "sockets",
    hasSockets: "sockets",
    has_sockets: "sockets",
    aircon: "aircon",
    hasAircon: "aircon",
    has_aircon: "aircon",
    parking: "parking",
    hasParking: "parking",
    has_parking: "parking",
    outdoor: "outdoor",
    hasOutdoorSeating: "outdoor",
    has_outdoor_seating: "outdoor",
    petFriendly: "pet-friendly",
    isPetFriendly: "pet-friendly",
    is_pet_friendly: "pet-friendly",
    workFriendly: "work-friendly",
    isWorkFriendly: "work-friendly",
    is_work_friendly: "work-friendly",
    servesFood: "food",
    serves_food: "food",
    halal: "halal",
    isHalalCertified: "halal",
    is_halal_certified: "halal",
    decaf: "decaf",
    hasDecaf: "decaf",
    has_decaf: "decaf",
    nonDairy: "non-dairy",
    hasNonDairy: "non-dairy",
    has_non_dairy: "non-dairy",
    smoking: "smoking",
    hasSmoking: "smoking",
    has_smoking: "smoking",
}

function normalizeFeatureToken(token: string): string {
    return token
        .trim()
        .toLowerCase()
        .replace(/[_\s]+/g, "-")
        .replace(/-+/g, "-")
}

function parseFeatureList(params: Record<string, unknown>): string[] {
    const rawTokens = [
        ...queryStringList(params, "features"),
        ...queryStringList(params, "feature"),
    ]
    const features = new Set<string>()
    for (const token of rawTokens) {
        const normalized = normalizeFeatureToken(token)
        const canonical = FEATURE_ALIASES[normalized]
        if (!canonical) {
            validationIssue(
                "features",
                `Unknown feature: ${token}. Available: ${KNOWN_FEATURES.join(", ")}`,
            )
        }
        features.add(canonical)
    }
    for (const [param, feature] of Object.entries(DIRECT_FEATURE_PARAMS)) {
        const raw = queryString(params, param)
        if (raw === undefined) continue
        const value = raw.trim().toLowerCase()
        if (["true", "1", "yes"].includes(value)) {
            features.add(feature)
        }
    }
    return [...features]
}

function etagFor(body: string): string {
    const digest = createHash("sha256").update(body, "utf8").digest("hex")
    return `"${digest}"`
}

function ifNoneMatchMatches(header: string | null, etag: string): boolean {
    if (!header) return false
    for (const rawCandidate of header.split(",")) {
        const candidate = rawCandidate.trim()
        if (candidate === "*") return true
        const normalized = candidate.startsWith("W/")
            ? candidate.slice(2).trim()
            : candidate
        if (normalized === etag) return true
    }
    return false
}

function fitListToCeiling<T>(
    items: T[],
    ceiling: number,
): { items: T[]; truncated: boolean } {
    const fitted = [...items]
    let truncated = false
    while (
        fitted.length > 0 &&
        Buffer.byteLength(JSON.stringify(fitted), "utf8") > ceiling
    ) {
        fitted.pop()
        truncated = true
    }
    return { items: fitted, truncated }
}

function trimListForLimit<T>(
    fetched: T[],
    limit: number,
    ceiling: number,
): { items: T[]; truncated: boolean } {
    const overLimit = fetched.length > limit
    const candidates = fetched.slice(0, limit)
    const fitted = fitListToCeiling(candidates, ceiling)
    return {
        items: fitted.items,
        truncated: overLimit || fitted.truncated,
    }
}

function setTruncatedHeader(
    set: { headers: Record<string, unknown> },
    truncated: boolean,
): void {
    set.headers["x-tool-truncated"] = truncated ? "true" : "false"
}

function fitItemsInPayload<T extends Record<string, unknown>>(
    payload: T,
    itemsKey: keyof T,
    ceiling: number,
): T {
    const items = payload[itemsKey]
    if (!Array.isArray(items)) return payload
    const hasTruncatedFlag = "truncated" in payload
    while (
        items.length > 0 &&
        Buffer.byteLength(JSON.stringify(payload), "utf8") > ceiling
    ) {
        items.pop()
        if (hasTruncatedFlag) {
            ;(payload as Record<string, unknown>).truncated = true
        }
    }
    return payload
}

function jsonToolResponse(
    set: { headers: Record<string, unknown> },
    request: Request,
    payload: unknown,
    ceiling: number,
): Response {
    const body = JSON.stringify(payload)
    if (Buffer.byteLength(body, "utf8") > ceiling) {
        throw new ApiError("internal_error")
    }
    const etag = etagFor(body)
    const headers = new Headers()
    for (const [key, value] of Object.entries(set.headers ?? {})) {
        if (value !== undefined) headers.set(key, String(value))
    }
    headers.set("content-type", "application/json; charset=utf-8")
    headers.set("etag", etag)
    headers.set("cache-control", TOOL_CACHE_CONTROL)

    if (ifNoneMatchMatches(request.headers.get("if-none-match"), etag)) {
        return new Response(null, { status: 304, headers })
    }
    return new Response(body, { status: 200, headers })
}

export function createToolsHandlers(options: ToolsPluginOptions = {}) {
    const databaseUrl = options.databaseUrl ?? process.env.DATABASE_URL
    const siteBase = options.siteBase ?? DEFAULT_SITE_BASE

    return {
        searchCafes: async ({
            query,
            request,
            set,
        }: ToolHandlerContext): Promise<Response> => {
            const params = asRecord(query)
            const q = parseSearchQuery(queryString(params, "q"), {
                required: false,
            })
            const lat = parseCoordinate(queryString(params, "lat"), "lat")
            const lng = parseCoordinate(queryString(params, "lng"), "lng")
            if ((lat === undefined) !== (lng === undefined)) {
                validationIssue(
                    lat === undefined ? "lat" : "lng",
                    "lat and lng must be provided together.",
                )
            }
            const limit = parseLimit(
                queryString(params, "limit"),
                TOOL_DEFAULT_LIMITS.cafe_search,
            )
            const fetched = await searchCafes({
                databaseUrl,
                q,
                lat,
                lng,
                limit: limit + 1,
                siteBase,
            })
            const { items, truncated } = trimListForLimit(
                fetched,
                limit,
                TOOL_RESPONSE_CEILINGS.cafe_search,
            )
            setTruncatedHeader(set, truncated)
            return jsonToolResponse(
                set,
                request,
                items,
                TOOL_RESPONSE_CEILINGS.cafe_search,
            )
        },

        getCafeSummary: async ({
            params,
            request,
            set,
        }: ToolHandlerContext): Promise<Response> => {
            const slug = String(asRecord(params).slug ?? "")
            const summary = await getCafeSummary({
                databaseUrl,
                slug,
                siteBase,
            })
            if (!summary) throw new ApiError("not_found")
            return jsonToolResponse(
                set,
                request,
                summary,
                TOOL_RESPONSE_CEILINGS.cafe_summary,
            )
        },

        searchMenuItems: async ({
            query,
            request,
            set,
        }: ToolHandlerContext): Promise<Response> => {
            const params = asRecord(query)
            const q = parseSearchQuery(queryString(params, "q"), {
                required: true,
            })!
            const limit = parseLimit(
                queryString(params, "limit"),
                TOOL_DEFAULT_LIMITS.menu_search,
            )
            const fetched = await searchMenuItems({
                databaseUrl,
                q,
                limit: limit + 1,
                siteBase,
            })
            const { items, truncated } = trimListForLimit(
                fetched,
                limit,
                TOOL_RESPONSE_CEILINGS.menu_search,
            )
            setTruncatedHeader(set, truncated)
            return jsonToolResponse(
                set,
                request,
                items,
                TOOL_RESPONSE_CEILINGS.menu_search,
            )
        },

        findNearbyCafes: async ({
            query,
            request,
            set,
        }: ToolHandlerContext): Promise<Response> => {
            const params = asRecord(query)
            const lat = parseCoordinate(queryString(params, "lat"), "lat")
            const lng = parseCoordinate(queryString(params, "lng"), "lng")
            if (lat === undefined) validationIssue("lat", "lat is required.")
            if (lng === undefined) validationIssue("lng", "lng is required.")
            const radiusM = parseRadius(queryString(params, "radius"))
            const limit = parseLimit(
                queryString(params, "limit"),
                TOOL_DEFAULT_LIMITS.nearby,
            )
            const fetched = await findNearbyCafes({
                databaseUrl,
                lat: lat!,
                lng: lng!,
                radiusM,
                limit: limit + 1,
                siteBase,
            })
            const { items, truncated } = trimListForLimit(
                fetched,
                limit,
                TOOL_RESPONSE_CEILINGS.nearby,
            )
            setTruncatedHeader(set, truncated)
            return jsonToolResponse(
                set,
                request,
                items,
                TOOL_RESPONSE_CEILINGS.nearby,
            )
        },

        searchBlogs: async ({
            query,
            request,
            set,
        }: ToolHandlerContext): Promise<Response> => {
            const params = asRecord(query)
            const q = parseSearchQuery(queryString(params, "q"), {
                required: true,
            })!
            const limit = parseLimit(
                queryString(params, "limit"),
                TOOL_DEFAULT_LIMITS.blog_search,
            )
            const fetched = await searchBlogs({
                databaseUrl,
                q,
                limit: limit + 1,
                siteBase,
            })
            const { items, truncated } = trimListForLimit(
                fetched,
                limit,
                TOOL_RESPONSE_CEILINGS.blog_search,
            )
            setTruncatedHeader(set, truncated)
            return jsonToolResponse(
                set,
                request,
                items,
                TOOL_RESPONSE_CEILINGS.blog_search,
            )
        },

        getCafeMenu: async ({
            params,
            query,
            request,
            set,
        }: ToolHandlerContext): Promise<Response> => {
            const slug = parseRequiredSlug(
                String(asRecord(params).slug ?? ""),
                "slug",
            )
            const queryParams = asRecord(query)
            const category = parseOptionalText(
                queryString(queryParams, "category"),
                "category",
                60,
            )
            const limit = parseLimit(
                queryString(queryParams, "limit"),
                TOOL_DEFAULT_LIMITS.cafe_menu,
            )
            const data = await getCafeMenu({
                databaseUrl,
                slug,
                category,
                limit: limit + 1,
            })
            if (!data) throw new ApiError("not_found")
            const overLimit = data.items.length > limit
            const items = data.items.slice(0, limit)
            const payload = fitItemsInPayload(
                {
                    slug: data.slug,
                    name: data.name,
                    category: category ?? null,
                    items,
                    truncated: overLimit,
                },
                "items",
                TOOL_RESPONSE_CEILINGS.cafe_menu,
            )
            return jsonToolResponse(
                set,
                request,
                payload,
                TOOL_RESPONSE_CEILINGS.cafe_menu,
            )
        },

        getCafeReviews: async ({
            params,
            query,
            request,
            set,
        }: ToolHandlerContext): Promise<Response> => {
            const slug = parseRequiredSlug(
                String(asRecord(params).slug ?? ""),
                "slug",
            )
            const queryParams = asRecord(query)
            const limit = parseLimit(
                queryString(queryParams, "limit"),
                TOOL_DEFAULT_LIMITS.cafe_reviews,
            )
            const data = await getCafeReviews({
                databaseUrl,
                slug,
                limit: limit + 1,
            })
            if (!data) throw new ApiError("not_found")
            const overLimit = data.reviews.length > limit
            const reviews = data.reviews.slice(0, limit)
            const payload = fitItemsInPayload(
                {
                    slug: data.slug,
                    name: data.name,
                    average_rating: data.average_rating,
                    total_reviews: data.total_reviews,
                    reviews,
                    truncated: overLimit,
                },
                "reviews",
                TOOL_RESPONSE_CEILINGS.cafe_reviews,
            )
            return jsonToolResponse(
                set,
                request,
                payload,
                TOOL_RESPONSE_CEILINGS.cafe_reviews,
            )
        },

        getCafeHours: async ({
            params,
            request,
            set,
        }: ToolHandlerContext): Promise<Response> => {
            const slug = parseRequiredSlug(
                String(asRecord(params).slug ?? ""),
                "slug",
            )
            const data = await getCafeHours({ databaseUrl, slug })
            if (!data) throw new ApiError("not_found")
            return jsonToolResponse(
                set,
                request,
                data,
                TOOL_RESPONSE_CEILINGS.cafe_hours,
            )
        },

        listUpcomingEvents: async ({
            query,
            request,
            set,
        }: ToolHandlerContext): Promise<Response> => {
            const params = asRecord(query)
            const city = parseOptionalText(
                queryString(params, "city"),
                "city",
                80,
            )
            const limit = parseLimit(
                queryString(params, "limit"),
                TOOL_DEFAULT_LIMITS.events,
            )
            const fetched = await listUpcomingEvents({
                databaseUrl,
                city,
                limit: limit + 1,
            })
            const { items, truncated } = trimListForLimit(
                fetched,
                limit,
                TOOL_RESPONSE_CEILINGS.events,
            )
            setTruncatedHeader(set, truncated)
            return jsonToolResponse(
                set,
                request,
                items,
                TOOL_RESPONSE_CEILINGS.events,
            )
        },

        findHiddenGems: async ({
            query,
            request,
            set,
        }: ToolHandlerContext): Promise<Response> => {
            const params = asRecord(query)
            const city = parseOptionalText(
                queryString(params, "city"),
                "city",
                80,
            )
            const limit = parseLimit(
                queryString(params, "limit"),
                TOOL_DEFAULT_LIMITS.hidden_gems,
            )
            const fetched = await findHiddenGems({
                databaseUrl,
                city,
                limit: limit + 1,
                siteBase,
            })
            const { items, truncated } = trimListForLimit(
                fetched,
                limit,
                TOOL_RESPONSE_CEILINGS.hidden_gems,
            )
            setTruncatedHeader(set, truncated)
            return jsonToolResponse(
                set,
                request,
                items,
                TOOL_RESPONSE_CEILINGS.hidden_gems,
            )
        },

        searchCafesWithFeatures: async ({
            query,
            request,
            set,
        }: ToolHandlerContext): Promise<Response> => {
            const params = asRecord(query)
            const city = parseOptionalText(
                queryString(params, "city"),
                "city",
                80,
            )
            const province = parseOptionalText(
                queryString(params, "province"),
                "province",
                80,
            )
            const features = parseFeatureList(params)
            const price = parseChoice(
                queryString(params, "price") ??
                    queryString(params, "price_level") ??
                    queryString(params, "priceLevel"),
                "price",
                PRICE_LEVELS,
            )
            const style = parseChoice(
                queryString(params, "style") ??
                    queryString(params, "coffee_style") ??
                    queryString(params, "coffeeStyle"),
                "style",
                COFFEE_STYLES,
            )
            if (
                features.length === 0 &&
                !city &&
                !province &&
                !price &&
                !style
            ) {
                validationIssue(
                    "filters",
                    "Provide at least one feature, price, style, city, or province filter.",
                )
            }
            const limit = parseLimit(
                queryString(params, "limit"),
                TOOL_DEFAULT_LIMITS.feature_search,
            )
            const fetched = await searchCafesWithFeatures({
                databaseUrl,
                city,
                province,
                features,
                price,
                style,
                limit: limit + 1,
                siteBase,
            })
            const { items, truncated } = trimListForLimit(
                fetched,
                limit,
                TOOL_RESPONSE_CEILINGS.feature_search,
            )
            setTruncatedHeader(set, truncated)
            return jsonToolResponse(
                set,
                request,
                items,
                TOOL_RESPONSE_CEILINGS.feature_search,
            )
        },

        getTopRated: async ({
            query,
            request,
            set,
        }: ToolHandlerContext): Promise<Response> => {
            const params = asRecord(query)
            const city = parseRequiredSlug(
                queryString(params, "city"),
                "city",
            )
            const limit = parseLimit(
                queryString(params, "limit"),
                TOOL_DEFAULT_LIMITS.top_rated,
            )
            const fetched = await getTopRatedCafes({
                databaseUrl,
                city,
                limit: limit + 1,
                siteBase,
            })
            const { items, truncated } = trimListForLimit(
                fetched,
                limit,
                TOOL_RESPONSE_CEILINGS.top_rated,
            )
            setTruncatedHeader(set, truncated)
            return jsonToolResponse(
                set,
                request,
                items,
                TOOL_RESPONSE_CEILINGS.top_rated,
            )
        },

        listCities: async ({
            query,
            request,
            set,
        }: ToolHandlerContext): Promise<Response> => {
            const params = asRecord(query)
            const limit = parseLimit(
                queryString(params, "limit"),
                TOOL_DEFAULT_LIMITS.cities,
            )
            const fetched = await listCities({
                databaseUrl,
                limit: limit + 1,
            })
            const { items, truncated } = trimListForLimit(
                fetched,
                limit,
                TOOL_RESPONSE_CEILINGS.cities,
            )
            setTruncatedHeader(set, truncated)
            return jsonToolResponse(
                set,
                request,
                items,
                TOOL_RESPONSE_CEILINGS.cities,
            )
        },

        getCafeStats: async ({
            query,
            request,
            set,
        }: ToolHandlerContext): Promise<Response> => {
            const params = asRecord(query)
            const city = parseOptionalText(
                queryString(params, "city"),
                "city",
                80,
            )
            const stats = await getCafeStats({ databaseUrl, city })
            return jsonToolResponse(
                set,
                request,
                stats,
                TOOL_RESPONSE_CEILINGS.cafe_stats,
            )
        },

        compareCafes: async ({
            query,
            request,
            set,
        }: ToolHandlerContext): Promise<Response> => {
            const params = asRecord(query)
            const slugA = parseRequiredSlug(
                queryString(params, "slugA") ?? queryString(params, "slug_a"),
                "slugA",
            )
            const slugB = parseRequiredSlug(
                queryString(params, "slugB") ?? queryString(params, "slug_b"),
                "slugB",
            )
            const [cafeA, cafeB] = await Promise.all([
                getCafeCompareView({ databaseUrl, slug: slugA, siteBase }),
                getCafeCompareView({ databaseUrl, slug: slugB, siteBase }),
            ])
            return jsonToolResponse(
                set,
                request,
                { cafe_a: cafeA, cafe_b: cafeB },
                TOOL_RESPONSE_CEILINGS.compare_cafes,
            )
        },

        compareMenuItems: async ({
            query,
            request,
            set,
        }: ToolHandlerContext): Promise<Response> => {
            const params = asRecord(query)
            const rawIds =
                params.itemIds !== undefined
                    ? queryStringList(params, "itemIds")
                    : queryStringList(params, "item_ids")
            if (rawIds.length < 2 || rawIds.length > 4) {
                validationIssue(
                    "itemIds",
                    "itemIds must contain between 2 and 4 menu item ids.",
                )
            }
            for (const id of rawIds) {
                if (!isUuid(id)) {
                    validationIssue(
                        "itemIds",
                        "Each item id must be a menu item UUID.",
                    )
                }
            }
            const result = await compareMenuItems({
                databaseUrl,
                itemIds: rawIds,
                siteBase,
            })
            return jsonToolResponse(
                set,
                request,
                result,
                TOOL_RESPONSE_CEILINGS.compare_menu_items,
            )
        },

        getGroundsInfo: async ({
            request,
            set,
        }: ToolHandlerContext): Promise<Response> => {
            return jsonToolResponse(
                set,
                request,
                GROUNDS_INFO,
                TOOL_RESPONSE_CEILINGS.grounds_info,
            )
        },
    }
}
