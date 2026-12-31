import { apiBaseUrl } from "@/utils/api-base-url"
import {
    ApiValidationError,
    INVALID_RESPONSE_MESSAGE,
    isRecord,
    readCafeListPage,
    readNullableString,
    type CafeCoffeeStyle,
    type CafeListPage,
    type CafePriceLevel,
} from "@/utils/api-validation"

export type {
    CafeCoffeeStyle,
    CafeListPage,
    CafePriceLevel,
} from "@/utils/api-validation"
export { CAFE_LIST_RESPONSE_FIELDS } from "@/utils/api-validation"

export type CafeSort = "recommended" | "newest" | "rating" | "reviews" | "name"

export interface CafeNearMeParams {
    city?: string
    province?: string
    region?: string
}

export interface ListCafesParams {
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
    open_now?: boolean
    is_halal_certified?: boolean
    price_level?: CafePriceLevel
    coffee_style?: CafeCoffeeStyle
    region?: string
    near_me?: CafeNearMeParams
    tags?: string[]
    payment_methods?: string[]
    exclude_hidden_gems?: boolean
    include_chains?: boolean
    sort?: CafeSort
    limit?: number
    cursor?: string | null
    as_of?: string | null
}

export interface ListCafesRequestOptions {
    revalidateSeconds?: number
}

export interface ReverseGeocodeLocation {
    region: string | null
    province: string | null
    city: string | null
    area: string | null
    fullAddress: string
}

export type ApiClientErrorKind =
    | "http"
    | "network"
    | "invalid_response"
    | "api_failure"

export class ApiClientError extends Error {
    readonly kind: ApiClientErrorKind
    readonly status: number | null
    readonly code: string | null
    readonly retryable: boolean

    constructor(
        message: string,
        options: {
            kind: ApiClientErrorKind
            status?: number | null
            code?: string | null
            retryable?: boolean
        },
    ) {
        super(message)
        this.name = "ApiClientError"
        this.kind = options.kind
        this.status = options.status ?? null
        this.code = options.code ?? null
        this.retryable = options.retryable ?? false
        Object.setPrototypeOf(this, ApiClientError.prototype)
    }
}

export const REVERSE_GEOCODE_RESPONSE_FIELDS = {
    root: ["success", "data", "error"],
    data: ["region", "province", "city", "area", "fullAddress"],
} as const

const BOOLEAN_PARAMS = [
    "has_wifi",
    "has_smoking",
    "has_sockets",
    "has_parking",
    "has_aircon",
    "is_pet_friendly",
    "has_outdoor_seating",
    "has_indoor_seating",
    "has_restroom",
    "has_bidet",
    "has_non_dairy",
    "has_decaf",
    "is_work_friendly",
    "is_24_7",
    "open_now",
    "is_halal_certified",
    "exclude_hidden_gems",
    "include_chains",
] as const

function invalidResponse(
    message: string = INVALID_RESPONSE_MESSAGE,
): ApiClientError {
    return new ApiClientError(message, { kind: "invalid_response" })
}

function readWithInvalidResponse<T>(read: () => T): T {
    try {
        return read()
    } catch (error) {
        if (error instanceof ApiValidationError) {
            throw invalidResponse(error.message)
        }
        throw error
    }
}

function buildListSearchParams(params: ListCafesParams): URLSearchParams {
    const searchParams = new URLSearchParams()

    const search = params.search?.trim()
    if (search) searchParams.set("search", search)

    for (const key of BOOLEAN_PARAMS) {
        if (params[key] === true) searchParams.set(key, "true")
    }

    if (params.price_level) {
        searchParams.set("price_level", params.price_level)
    }
    if (params.coffee_style) {
        searchParams.set("coffee_style", params.coffee_style)
    }
    if (params.region) searchParams.set("region", params.region)

    if (params.near_me?.city) {
        searchParams.set("near_me_city", params.near_me.city)
    }
    if (params.near_me?.province) {
        searchParams.set("near_me_province", params.near_me.province)
    }
    if (params.near_me?.region) {
        searchParams.set("near_me_region", params.near_me.region)
    }

    for (const tag of params.tags ?? []) {
        if (tag) searchParams.append("tags", tag)
    }
    for (const method of params.payment_methods ?? []) {
        if (method) searchParams.append("payment_methods", method)
    }

    if (params.sort) searchParams.set("sort", params.sort)
    if (params.limit !== undefined) searchParams.set("limit", String(params.limit))
    if (params.cursor) searchParams.set("cursor", params.cursor)
    if (params.as_of) searchParams.set("as_of", params.as_of)

    return searchParams
}

async function requestJson(
    path: string,
    searchParams?: URLSearchParams,
    options: ListCafesRequestOptions = {},
): Promise<unknown> {
    const query = searchParams?.toString()
    const url = `${apiBaseUrl()}${path}${query ? `?${query}` : ""}`
    const init: RequestInit & { next?: { revalidate: number } } = {
        method: "GET",
        headers: { Accept: "application/json" },
        credentials: "omit",
    }
    if (options.revalidateSeconds !== undefined) {
        init.next = { revalidate: options.revalidateSeconds }
    }

    let response: Response
    try {
        response = await fetch(url, init)
    } catch {
        throw new ApiClientError("Could not reach the GroundsPH API.", {
            kind: "network",
            code: "network_error",
            retryable: true,
        })
    }

    let body: unknown = null
    try {
        body = await response.json()
    } catch {
        body = null
    }

    if (!response.ok) {
        const root = isRecord(body) ? body : null
        const envelope = root && isRecord(root.error) ? root.error : null
        const code =
            typeof envelope?.code === "string" ? envelope.code : "http_error"
        const message =
            typeof envelope?.message === "string"
                ? envelope.message
                : `Request failed with status ${response.status}.`
        const retryable =
            typeof envelope?.retryable === "boolean"
                ? envelope.retryable
                : response.status >= 500 || response.status === 429
        throw new ApiClientError(message, {
            kind: "http",
            status: response.status,
            code,
            retryable,
        })
    }

    if (body === null) throw invalidResponse()
    return body
}

export async function listCafes(
    params: ListCafesParams = {},
    options: ListCafesRequestOptions = {},
): Promise<CafeListPage> {
    const body = await requestJson(
        "/v1/cafes",
        buildListSearchParams(params),
        options,
    )
    return readWithInvalidResponse(() => readCafeListPage(body))
}

export async function reverseGeocode(
    lat: number,
    lng: number,
): Promise<ReverseGeocodeLocation> {
    const searchParams = new URLSearchParams({
        lat: String(lat),
        lng: String(lng),
    })
    const body = await requestJson(
        "/v1/explore/locations/reverse",
        searchParams,
    )
    return readWithInvalidResponse(() => {
        const root = isRecord(body) ? body : null
        if (!root) throw new ApiValidationError()

        if (root.success === false) {
            const message =
                typeof root.error === "string"
                    ? root.error
                    : "Reverse geocoding failed."
            throw new ApiClientError(message, {
                kind: "api_failure",
                code: "reverse_geocode_failed",
                retryable: true,
            })
        }
        if (root.success !== true) throw new ApiValidationError()

        const data = isRecord(root.data) ? root.data : null
        if (!data) throw new ApiValidationError()
        if (typeof data.fullAddress !== "string") {
            throw new ApiValidationError()
        }

        return {
            region: readNullableString(data.region, "region"),
            province: readNullableString(data.province, "province"),
            city: readNullableString(data.city, "city"),
            area: readNullableString(data.area, "area"),
            fullAddress: data.fullAddress,
        }
    })
}
