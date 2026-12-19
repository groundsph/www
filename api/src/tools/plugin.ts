import { createHash } from "node:crypto"
import { ApiError } from "../contract"
import {
    TOOL_DEFAULT_LIMITS,
    TOOL_MAX_RESULTS,
    TOOL_RESPONSE_CEILINGS,
} from "./limits"
import {
    findNearbyCafes,
    getCafeSummary,
    searchBlogs,
    searchCafes,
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

function parseLimit(raw: string | undefined, defaultLimit: number): number {
    if (raw === undefined || raw === "") return defaultLimit
    const trimmed = raw.trim()
    if (!/^\d+$/.test(trimmed)) {
        validationIssue("limit", "Limit must be an integer.")
    }
    const parsed = Number(trimmed)
    if (!Number.isInteger(parsed) || parsed < 1) {
        validationIssue("limit", "Limit must be a positive integer.")
    }
    return Math.min(parsed, TOOL_MAX_RESULTS)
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

function fitListToCeiling<T>(items: T[], ceiling: number): T[] {
    const fitted = [...items]
    while (
        fitted.length > 0 &&
        Buffer.byteLength(JSON.stringify(fitted), "utf8") > ceiling
    ) {
        fitted.pop()
    }
    return fitted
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
            const results = await searchCafes({
                databaseUrl,
                q,
                lat,
                lng,
                limit,
                siteBase,
            })
            return jsonToolResponse(
                set,
                request,
                fitListToCeiling(results, TOOL_RESPONSE_CEILINGS.cafe_search),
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
            const results = await searchMenuItems({
                databaseUrl,
                q,
                limit,
                siteBase,
            })
            return jsonToolResponse(
                set,
                request,
                fitListToCeiling(results, TOOL_RESPONSE_CEILINGS.menu_search),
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
            const results = await findNearbyCafes({
                databaseUrl,
                lat: lat!,
                lng: lng!,
                radiusM,
                limit,
                siteBase,
            })
            return jsonToolResponse(
                set,
                request,
                fitListToCeiling(results, TOOL_RESPONSE_CEILINGS.nearby),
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
            const results = await searchBlogs({
                databaseUrl,
                q,
                limit,
                siteBase,
            })
            return jsonToolResponse(
                set,
                request,
                fitListToCeiling(results, TOOL_RESPONSE_CEILINGS.blog_search),
                TOOL_RESPONSE_CEILINGS.blog_search,
            )
        },
    }
}
