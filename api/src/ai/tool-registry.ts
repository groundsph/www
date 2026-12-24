import { z } from "zod"
import { CHAT_TOOLS } from "@/utils/ai/tool-definitions"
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
    searchCafesWithFeatures,
    searchMenuItems,
} from "../tools/queries"
import { DEFAULT_SITE_BASE } from "../tools/plugin"

/**
 * The server chat loop's closed tool registry.
 *
 * The OpenAI function shapes come from the shared, dependency-free
 * `utils/ai/tool-definitions.ts` so the web and API advertise the same 17
 * tools. Execution lives here against the API's own query layer; the Next.js
 * executor is intentionally not imported.
 */
export const CHAT_TOOL_ROSTER = CHAT_TOOLS.map((tool) => tool.function.name)

export const CHAT_TOOL_NAMES = new Set(CHAT_TOOL_ROSTER)

export class ToolValidationError extends Error {
    readonly code = "validation_failed" as const
    readonly issues: Array<{ path: string; message: string }>

    constructor(
        message: string,
        issues: Array<{ path: string; message: string }> = [],
    ) {
        super(message)
        this.name = "ToolValidationError"
        this.issues = issues
    }
}

export interface ToolExecutionContext {
    databaseUrl?: string
    siteBase?: string
    now?: () => Date
    clientContext?: unknown
    message?: string
}

export interface ClientCoordinates {
    lat: number
    lng: number
}

function finiteCoordinate(value: unknown): number | null {
    if (typeof value === "number" && Number.isFinite(value)) return value
    if (typeof value === "string" && value.trim() !== "") {
        const parsed = Number(value)
        if (Number.isFinite(parsed)) return parsed
    }
    return null
}

function coordinatesFromRecord(
    record: Record<string, unknown>,
): ClientCoordinates | null {
    const nested =
        (record.location && typeof record.location === "object"
            ? (record.location as Record<string, unknown>)
            : null) ??
        (record.coordinates && typeof record.coordinates === "object"
            ? (record.coordinates as Record<string, unknown>)
            : null)
    for (const source of nested ? [record, nested] : [record]) {
        const lat = finiteCoordinate(
            source.lat ?? source.latitude,
        )
        const lng = finiteCoordinate(
            source.lng ?? source.lon ?? source.longitude,
        )
        if (lat === null || lng === null) continue
        if (lat < -90 || lat > 90) continue
        if (lng < -180 || lng > 180) continue
        return { lat, lng }
    }
    return null
}

/** Read authoritative coordinates from the honored `client_context`. */
export function readClientCoordinates(
    clientContext: unknown,
): ClientCoordinates | null {
    if (!clientContext || typeof clientContext !== "object") return null
    if (Array.isArray(clientContext)) return null
    return coordinatesFromRecord(clientContext as Record<string, unknown>)
}

export function isNearMeMessage(message: string | undefined): boolean {
    if (!message) return false
    const lower = message.toLowerCase()
    return [
        "near me",
        "nearby",
        "closest",
        "around me",
        "in my area",
        "near my location",
    ].some((keyword) => lower.includes(keyword))
}

const slugSchema = z.string().trim().min(1).max(120)
const optionalLabel = (max: number) =>
    z.string().trim().min(1).max(max).optional()
const optionalLimit = (max: number, min = 1) =>
    z.number().int().min(min).max(max).optional()

const coordinateSchema = z.strictObject({
    lat: z.number().finite().min(-90).max(90),
    lng: z.number().finite().min(-180).max(180),
    radiusKm: z.number().finite().gt(0).max(50),
})

const queryCafesSchema = z.strictObject({
    city: optionalLabel(100),
    province: optionalLabel(100),
    region: optionalLabel(100),
    area: optionalLabel(100),
    limit: optionalLimit(50),
    offset: z.number().int().min(0).optional(),
    sortBy: z.enum(["rating", "distance", "recent", "reviews"]).optional(),
    hasWifi: z.boolean().optional(),
    hasSockets: z.boolean().optional(),
    hasAircon: z.boolean().optional(),
    isPetFriendly: z.boolean().optional(),
    isWorkFriendly: z.boolean().optional(),
    servesFood: z.boolean().optional(),
    hasOutdoorSeating: z.boolean().optional(),
    priceLevel: z.enum(["budget", "mid", "premium", "luxury"]).optional(),
    coffeeStyle: z.enum(["classic", "artisan"]).optional(),
})

const TOOL_ARGUMENT_SCHEMAS: Record<string, z.ZodType<Record<string, unknown>>> = {
    query_cafes: queryCafesSchema,
    get_cafe_by_slug: z.strictObject({ slug: slugSchema }),
    compare_cafes: z.strictObject({ slugA: slugSchema, slugB: slugSchema }),
    list_cities: z.strictObject({}),
    get_nearby_cafes: coordinateSchema,
    get_top_rated: z.strictObject({
        city: slugSchema,
        limit: optionalLimit(50),
    }),
    get_grounds_info: z.strictObject({}),
    get_cafe_reviews: z.strictObject({
        slug: slugSchema,
        limit: optionalLimit(20),
    }),
    get_cafe_menu: z.strictObject({
        slug: slugSchema,
        category: optionalLabel(60),
    }),
    get_cafe_hours: z.strictObject({ slug: slugSchema }),
    search_blog_posts: z.strictObject({
        query: z.string().trim().min(1).max(100),
        limit: optionalLimit(20),
    }),
    get_upcoming_events: z.strictObject({
        city: optionalLabel(80),
        limit: optionalLimit(20),
    }),
    find_hidden_gems: z.strictObject({
        city: optionalLabel(80),
        limit: optionalLimit(20),
    }),
    find_cafes_with_feature: z.strictObject({
        city: optionalLabel(80),
        province: optionalLabel(80),
        features: z.array(z.string().trim().min(1).max(40)).min(1).max(12),
        limit: optionalLimit(50),
    }),
    get_cafe_stats: z.strictObject({ city: optionalLabel(80) }),
    search_menu_items: z.strictObject({
        query: z.string().trim().min(1).max(100),
        limit: optionalLimit(20),
    }),
    compare_menu_items: z.strictObject({
        itemIds: z
            .array(z.string().trim().min(1))
            .min(2)
            .max(4)
            .refine((ids) => ids.every((id) => isUuid(id)), {
                message: "Each item id must be a menu item UUID.",
            }),
    }),
}

const FEATURE_ALIASES: Record<string, string> = {
    wifi: "wifi",
    "wi-fi": "wifi",
    sockets: "sockets",
    socket: "sockets",
    "power-sockets": "sockets",
    aircon: "aircon",
    "air-conditioning": "aircon",
    parking: "parking",
    outdoor: "outdoor",
    "outdoor-seating": "outdoor",
    "pet-friendly": "pet-friendly",
    pets: "pet-friendly",
    "work-friendly": "work-friendly",
    food: "food",
    "serves-food": "food",
    halal: "halal",
    decaf: "decaf",
    "non-dairy": "non-dairy",
    smoking: "smoking",
}

function normalizeFeatureToken(token: string): string {
    return token
        .trim()
        .toLowerCase()
        .replace(/[_\s]+/g, "-")
        .replace(/-+/g, "-")
}

function normalizeFeatureList(features: string[]): string[] {
    const normalized = new Set<string>()
    for (const token of features) {
        const canonical = FEATURE_ALIASES[normalizeFeatureToken(token)]
        if (!canonical || !KNOWN_FEATURES.includes(canonical)) {
            throw new ToolValidationError(
                `Unknown feature: ${token}. Available: ${KNOWN_FEATURES.join(", ")}`,
                [{ path: "features", message: `Unknown feature: ${token}.` }],
            )
        }
        normalized.add(canonical)
    }
    return [...normalized]
}

function formatZodPath(path: PropertyKey[]): string {
    return path.map((part) => String(part)).join(".") || "arguments"
}

function parseJsonArguments(raw: unknown): Record<string, unknown> {
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        return raw as Record<string, unknown>
    }
    if (typeof raw !== "string") {
        throw new ToolValidationError("Tool arguments must be a JSON object.", [
            { path: "arguments", message: "Tool arguments must be a JSON object." },
        ])
    }
    const trimmed = raw.trim()
    if (trimmed.length === 0) return {}
    let parsed: unknown
    try {
        parsed = JSON.parse(trimmed)
    } catch {
        throw new ToolValidationError("Invalid tool arguments.", [
            { path: "arguments", message: "Tool arguments must be valid JSON." },
        ])
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new ToolValidationError("Tool arguments must be a JSON object.", [
            { path: "arguments", message: "Tool arguments must be a JSON object." },
        ])
    }
    return parsed as Record<string, unknown>
}

/**
 * Validate a tool call's name and arguments before any query executes.
 * Near-me requests always receive the honored `client_context` coordinates;
 * a missing location is rejected instead of guessing.
 */
export function parseToolArguments(
    toolName: string,
    rawArguments: unknown,
    context: ToolExecutionContext = {},
): Record<string, unknown> {
    if (!CHAT_TOOL_NAMES.has(toolName)) {
        throw new ToolValidationError(`Unknown tool: ${toolName}`, [
            { path: "name", message: `Unknown tool: ${toolName}` },
        ])
    }
    const schema = TOOL_ARGUMENT_SCHEMAS[toolName]
    if (!schema) {
        throw new ToolValidationError(`Unknown tool: ${toolName}`, [
            { path: "name", message: `Unknown tool: ${toolName}` },
        ])
    }
    let candidate = parseJsonArguments(rawArguments)

    if (toolName === "get_nearby_cafes") {
        const coords = readClientCoordinates(context.clientContext)
        const nearMe = isNearMeMessage(context.message)
        if (coords) {
            candidate = { ...candidate, lat: coords.lat, lng: coords.lng }
        } else if (nearMe) {
            throw new ToolValidationError(
                "Location is required for near-me cafe lookups.",
                [
                    {
                        path: "location",
                        message:
                            "client_context coordinates are required for near-me lookups.",
                    },
                ],
            )
        }
    }

    const parsed = schema.safeParse(candidate)
    if (!parsed.success) {
        const issues = parsed.error.issues.map((issue) => ({
            path: formatZodPath(issue.path),
            message: issue.message,
        }))
        throw new ToolValidationError(
            issues[0]?.message ?? "Invalid tool arguments.",
            issues,
        )
    }
    return parsed.data as Record<string, unknown>
}

function asString(record: Record<string, unknown>, key: string): string | undefined {
    const value = record[key]
    return typeof value === "string" ? value : undefined
}

function asNumber(record: Record<string, unknown>, key: string): number | undefined {
    const value = record[key]
    return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

function queryFeaturesFromArgs(args: Record<string, unknown>): string[] {
    const mapping: Array<[string, string]> = [
        ["hasWifi", "wifi"],
        ["hasSockets", "sockets"],
        ["hasAircon", "aircon"],
        ["isPetFriendly", "pet-friendly"],
        ["isWorkFriendly", "work-friendly"],
        ["servesFood", "food"],
        ["hasOutdoorSeating", "outdoor"],
    ]
    return mapping
        .filter(([key]) => args[key] === true)
        .map(([, feature]) => feature)
}

export interface ToolExecutionOutcome {
    params: Record<string, unknown>
    result: unknown
}

export async function executeTool(
    toolName: string,
    rawArguments: unknown,
    context: ToolExecutionContext = {},
): Promise<ToolExecutionOutcome> {
    const args = parseToolArguments(toolName, rawArguments, context)
    const databaseUrl = context.databaseUrl ?? process.env.DATABASE_URL
    const siteBase = context.siteBase ?? DEFAULT_SITE_BASE
    const now = context.now?.() ?? new Date()
    const limitOr = (key: string, fallback: number) =>
        asNumber(args, key) ?? fallback

    switch (toolName) {
        case "query_cafes": {
            const cafes = await searchCafesWithFeatures({
                databaseUrl,
                city: asString(args, "city"),
                province: asString(args, "province"),
                region: asString(args, "region"),
                area: asString(args, "area"),
                features: queryFeaturesFromArgs(args),
                price: asString(args, "priceLevel"),
                style: asString(args, "coffeeStyle"),
                limit: limitOr("limit", 10),
                offset: asNumber(args, "offset") ?? 0,
                sortBy: asString(args, "sortBy") as
                    | "rating"
                    | "distance"
                    | "recent"
                    | "reviews"
                    | undefined,
                siteBase,
                now,
            })
            return {
                params: args,
                result: { cafes, total: cafes.length },
            }
        }
        case "get_cafe_by_slug": {
            const summary = await getCafeSummary({
                databaseUrl,
                slug: asString(args, "slug")!,
                siteBase,
                now,
            })
            return { params: args, result: summary }
        }
        case "compare_cafes": {
            const [cafeA, cafeB] = await Promise.all([
                getCafeCompareView({
                    databaseUrl,
                    slug: asString(args, "slugA")!,
                    siteBase,
                    now,
                }),
                getCafeCompareView({
                    databaseUrl,
                    slug: asString(args, "slugB")!,
                    siteBase,
                    now,
                }),
            ])
            return { params: args, result: { cafeA, cafeB } }
        }
        case "list_cities": {
            const cities = await listCities({ databaseUrl, limit: 50 })
            return { params: args, result: cities }
        }
        case "get_nearby_cafes": {
            const nearby = await findNearbyCafes({
                databaseUrl,
                lat: asNumber(args, "lat")!,
                lng: asNumber(args, "lng")!,
                radiusM: Math.round(asNumber(args, "radiusKm")! * 1000),
                limit: 10,
                siteBase,
            })
            return { params: args, result: nearby }
        }
        case "get_top_rated": {
            const top = await getTopRatedCafes({
                databaseUrl,
                city: asString(args, "city")!,
                limit: limitOr("limit", 10),
                siteBase,
                now,
            })
            return { params: args, result: top }
        }
        case "get_grounds_info": {
            return { params: args, result: GROUNDS_INFO }
        }
        case "get_cafe_reviews": {
            const reviews = await getCafeReviews({
                databaseUrl,
                slug: asString(args, "slug")!,
                limit: limitOr("limit", 5),
            })
            return { params: args, result: reviews }
        }
        case "get_cafe_menu": {
            const menu = await getCafeMenu({
                databaseUrl,
                slug: asString(args, "slug")!,
                category: asString(args, "category"),
                limit: 50,
            })
            return { params: args, result: menu }
        }
        case "get_cafe_hours": {
            const hours = await getCafeHours({
                databaseUrl,
                slug: asString(args, "slug")!,
                now,
            })
            return { params: args, result: hours }
        }
        case "search_blog_posts": {
            const posts = await searchBlogs({
                databaseUrl,
                q: asString(args, "query")!,
                limit: limitOr("limit", 5),
                siteBase,
            })
            return { params: args, result: posts }
        }
        case "get_upcoming_events": {
            const events = await listUpcomingEvents({
                databaseUrl,
                city: asString(args, "city"),
                limit: limitOr("limit", 10),
                now,
            })
            return { params: args, result: events }
        }
        case "find_hidden_gems": {
            const gems = await findHiddenGems({
                databaseUrl,
                city: asString(args, "city"),
                limit: limitOr("limit", 10),
                siteBase,
            })
            return { params: args, result: gems }
        }
        case "find_cafes_with_feature": {
            const features = normalizeFeatureList(
                args.features as string[],
            )
            const cafes = await searchCafesWithFeatures({
                databaseUrl,
                city: asString(args, "city"),
                province: asString(args, "province"),
                features,
                limit: limitOr("limit", 20),
                siteBase,
                now,
            })
            return {
                params: { ...args, features },
                result: { cafes, total: cafes.length },
            }
        }
        case "get_cafe_stats": {
            const stats = await getCafeStats({
                databaseUrl,
                city: asString(args, "city"),
            })
            return { params: args, result: stats }
        }
        case "search_menu_items": {
            const items = await searchMenuItems({
                databaseUrl,
                q: asString(args, "query")!,
                limit: limitOr("limit", 10),
                siteBase,
            })
            return { params: args, result: items }
        }
        case "compare_menu_items": {
            const comparison = await compareMenuItems({
                databaseUrl,
                itemIds: args.itemIds as string[],
                siteBase,
            })
            return { params: args, result: comparison }
        }
        default:
            throw new ToolValidationError(`Unknown tool: ${toolName}`, [
                { path: "name", message: `Unknown tool: ${toolName}` },
            ])
    }
}
