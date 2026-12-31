import type { OperatingHour, OperatingHours } from "@/utils/types/cafe"
import type { CafeWithRatings } from "@/utils/types/extra"

export const INVALID_RESPONSE_MESSAGE =
    "The GroundsPH API returned an invalid response."

export class ApiValidationError extends Error {
    constructor(message: string = INVALID_RESPONSE_MESSAGE) {
        super(message)
        this.name = "ApiValidationError"
        Object.setPrototypeOf(this, ApiValidationError.prototype)
    }
}

function fail(message: string = INVALID_RESPONSE_MESSAGE): never {
    throw new ApiValidationError(message)
}

export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value)
}

export const PRICE_LEVELS: readonly CafePriceLevel[] = [
    "budget",
    "mid",
    "premium",
    "luxury",
]
export type CafePriceLevel = "budget" | "mid" | "premium" | "luxury"

export const COFFEE_STYLES: readonly CafeCoffeeStyle[] = ["classic", "artisan"]
export type CafeCoffeeStyle = "classic" | "artisan"

export type OperatingDay = OperatingHour["day"]

export const WEEKDAYS: readonly OperatingDay[] = [
    "sun",
    "mon",
    "tue",
    "wed",
    "thu",
    "fri",
    "sat",
]

const PRICE_LEVEL_SET: ReadonlySet<string> = new Set<string>(PRICE_LEVELS)
const COFFEE_STYLE_SET: ReadonlySet<string> = new Set<string>(COFFEE_STYLES)
const WEEKDAY_SET: ReadonlySet<string> = new Set<string>(WEEKDAYS)

export function isPriceLevel(value: unknown): value is CafePriceLevel {
    return typeof value === "string" && PRICE_LEVEL_SET.has(value)
}

export function isCoffeeStyle(value: unknown): value is CafeCoffeeStyle {
    return typeof value === "string" && COFFEE_STYLE_SET.has(value)
}

export function isOperatingDay(value: unknown): value is OperatingDay {
    return typeof value === "string" && WEEKDAY_SET.has(value)
}

export function isTimestamp(value: unknown): value is string | null {
    return value === null || typeof value === "string"
}

export function isNullableString(value: unknown): value is string | null {
    return value === null || typeof value === "string"
}

export function isNullableBoolean(value: unknown): value is boolean | null {
    return value === null || typeof value === "boolean"
}

export function isNullableNumber(value: unknown): value is number | null {
    return (
        value === null ||
        (typeof value === "number" && Number.isFinite(value))
    )
}

export function isNullableStringArray(
    value: unknown,
): value is string[] | null {
    return (
        value === null ||
        (Array.isArray(value) &&
            value.every((entry) => typeof entry === "string"))
    )
}

export function isOperatingHours(
    value: unknown,
): value is OperatingHours | null {
    if (value === null) return true
    if (!Array.isArray(value)) return false
    return value.every((entry) => {
        if (!isRecord(entry)) return false
        if (!isOperatingDay(entry.day)) return false
        if (typeof entry.open !== "string") return false
        if (typeof entry.close !== "string") return false
        if (
            entry.is_closed !== undefined &&
            typeof entry.is_closed !== "boolean"
        ) {
            return false
        }
        if (
            entry.is_24_hours !== undefined &&
            typeof entry.is_24_hours !== "boolean"
        ) {
            return false
        }
        return true
    })
}

export function readString(value: unknown): string {
    if (typeof value === "string") return value
    fail()
}

export function readBoolean(value: unknown): boolean {
    if (typeof value === "boolean") return value
    fail()
}

export function readNullableBoolean(value: unknown): boolean | null {
    if (isNullableBoolean(value)) return value
    fail()
}

export function readNullableNumber(value: unknown): number | null {
    if (isNullableNumber(value)) return value
    fail()
}

export function readNullableStringArray(value: unknown): string[] | null {
    if (value === null) return null
    if (!Array.isArray(value)) fail()
    return value.map((entry) => readString(entry))
}

export function readNullableString(
    value: unknown,
    field: string,
): string | null {
    if (value === null) return null
    if (typeof value === "string") return value
    fail(`The GroundsPH API returned an invalid ${field} field.`)
}

export function readPageCursor(value: unknown): string | null {
    if (value === null) return null
    if (typeof value === "string") return value
    fail()
}

export function readPriceLevel(value: unknown): CafePriceLevel {
    if (!isPriceLevel(value)) fail()
    return value
}

export function readCoffeeStyle(value: unknown): CafeCoffeeStyle | null {
    if (value === null) return null
    if (!isCoffeeStyle(value)) fail()
    return value
}

export function readOperatingDay(value: unknown): OperatingDay {
    if (!isOperatingDay(value)) fail()
    return value
}

export function readOperatingHours(value: unknown): OperatingHours | null {
    if (value === null) return null
    if (!Array.isArray(value)) fail()
    return value.map((entry): OperatingHour => {
        if (!isRecord(entry)) fail()
        const hour: OperatingHour = {
            day: readOperatingDay(entry.day),
            open: readString(entry.open),
            close: readString(entry.close),
        }
        if (entry.is_closed !== undefined) {
            hour.is_closed = readBoolean(entry.is_closed)
        }
        if (entry.is_24_hours !== undefined) {
            hour.is_24_hours = readBoolean(entry.is_24_hours)
        }
        return hour
    })
}

export function readSocials(value: unknown): CafeWithRatings["socials"] {
    if (value === null) return null
    if (!Array.isArray(value)) fail()
    return value.map((entry) => {
        if (!isRecord(entry)) fail()
        if (typeof entry.title !== "string") fail()
        if (typeof entry.url !== "string") fail()
        return { title: entry.title, url: entry.url }
    })
}

export interface CityCafeCard {
    id: string
    slug: string
    name: string
    thumbnail: string
    description: string | null
    address_display: string
    city_municipality: string
    province: string
    price_level: CafeWithRatings["price_level"]
    coffee_style: CafeWithRatings["coffee_style"] | null
    roaster: string | null
    average_rating: number | null
    total_reviews: number | null
    operating_hours: OperatingHours | null
    specialty: string[] | null
    tags: string[] | null
    has_wifi: boolean | null
    has_smoking: boolean | null
    has_sockets: boolean | null
    has_parking: boolean | null
    has_aircon: boolean | null
    is_pet_friendly: boolean | null
    has_outdoor_seating: boolean | null
    has_indoor_seating: boolean | null
    has_restroom: boolean | null
    has_bidet: boolean | null
    has_non_dairy: boolean | null
    has_decaf: boolean | null
    is_work_friendly: boolean | null
    is_verified: boolean | null
    is_hidden_gem: boolean
    is_chain: boolean
}

export function isCafeCard(value: unknown): value is CityCafeCard {
    if (!isRecord(value)) return false
    if (
        typeof value.id !== "string" ||
        typeof value.slug !== "string" ||
        typeof value.name !== "string" ||
        typeof value.thumbnail !== "string" ||
        typeof value.address_display !== "string" ||
        typeof value.city_municipality !== "string" ||
        typeof value.province !== "string"
    ) {
        return false
    }
    if (
        !isNullableString(value.description) ||
        !isNullableString(value.roaster)
    ) {
        return false
    }
    if (!isPriceLevel(value.price_level)) return false
    if (
        value.coffee_style !== null &&
        !isCoffeeStyle(value.coffee_style)
    ) {
        return false
    }
    if (
        !isNullableNumber(value.average_rating) ||
        !isNullableNumber(value.total_reviews)
    ) {
        return false
    }
    if (
        !isOperatingHours(value.operating_hours) ||
        !isNullableStringArray(value.specialty) ||
        !isNullableStringArray(value.tags)
    ) {
        return false
    }
    const nullableFlags = [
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
        "is_verified",
    ] as const
    for (const flag of nullableFlags) {
        if (!isNullableBoolean(value[flag])) return false
    }
    const requiredFlags = ["is_hidden_gem", "is_chain"] as const
    for (const flag of requiredFlags) {
        if (typeof value[flag] !== "boolean") return false
    }
    return true
}

export interface CityLocation {
    province: string
    city: string
    provinceSlug: string
    citySlug: string
    updatedAt: string | null
}

export function isCityLocation(value: unknown): value is CityLocation {
    return (
        isRecord(value) &&
        typeof value.province === "string" &&
        typeof value.city === "string" &&
        typeof value.provinceSlug === "string" &&
        typeof value.citySlug === "string" &&
        isTimestamp(value.updatedAt)
    )
}

export interface SitemapSlugEntry {
    slug: string
    updatedAt: string | null
}

export interface SitemapProfileEntry {
    username: string
    updatedAt: string | null
}

export interface SitemapFeed {
    cafes: SitemapSlugEntry[]
    menus: SitemapSlugEntry[]
    blogs: SitemapSlugEntry[]
    collections: SitemapSlugEntry[]
    crawls: SitemapSlugEntry[]
    profiles: SitemapProfileEntry[]
    locations: CityLocation[]
}

function isEntryArray<T>(
    value: unknown,
    guard: (entry: unknown) => entry is T,
): value is T[] {
    return Array.isArray(value) && value.every(guard)
}

function isSlugEntry(value: unknown): value is SitemapSlugEntry {
    return (
        isRecord(value) &&
        typeof value.slug === "string" &&
        isTimestamp(value.updatedAt)
    )
}

function isProfileEntry(value: unknown): value is SitemapProfileEntry {
    return (
        isRecord(value) &&
        typeof value.username === "string" &&
        isTimestamp(value.updatedAt)
    )
}

export function isSitemapFeed(value: unknown): value is SitemapFeed {
    return (
        isRecord(value) &&
        isEntryArray(value.cafes, isSlugEntry) &&
        isEntryArray(value.menus, isSlugEntry) &&
        isEntryArray(value.blogs, isSlugEntry) &&
        isEntryArray(value.collections, isSlugEntry) &&
        isEntryArray(value.crawls, isSlugEntry) &&
        isEntryArray(value.profiles, isProfileEntry) &&
        isEntryArray(value.locations, isCityLocation)
    )
}

export const CAFE_LIST_RESPONSE_FIELDS = {
    root: ["data", "page", "as_of"],
    page: ["next_cursor", "has_more", "limit"],
    cafe: [
        "id",
        "name",
        "slug",
        "thumbnail",
        "description",
        "address_display",
        "area",
        "city_municipality",
        "province",
        "region",
        "lat",
        "lng",
        "price_level",
        "coffee_style",
        "roaster",
        "brew_methods",
        "specialty",
        "milk_options",
        "tags",
        "operating_hours",
        "socials",
        "phone",
        "email",
        "website_url",
        "payment_methods",
        "has_wifi",
        "has_smoking",
        "has_sockets",
        "has_aircon",
        "has_parking",
        "has_outdoor_seating",
        "has_indoor_seating",
        "has_restroom",
        "has_bidet",
        "has_non_dairy",
        "has_decaf",
        "is_pet_friendly",
        "is_work_friendly",
        "serves_food",
        "is_active",
        "is_published",
        "is_verified",
        "is_claimed",
        "owner_ids",
        "contributor_id",
        "featured_until",
        "is_hidden_gem",
        "finding_hint",
        "is_chain",
        "is_halal_certified",
        "straw_type",
        "straw_type_other",
        "created_at",
        "updated_at",
        "average_rating",
        "total_reviews",
    ],
} as const

export interface CafeListPage {
    cafes: CafeWithRatings[]
    nextCursor: string | null
    hasMore: boolean
    limit: number
    asOf: string | null
}

interface ApiCafeListItem {
    id: string
    name: string
    slug: string
    thumbnail: string
    description: string | null
    address_display: string
    area: string | null
    city_municipality: string
    province: string
    region: string
    lat: number | null
    lng: number | null
    price_level: CafeWithRatings["price_level"]
    coffee_style: CafeWithRatings["coffee_style"] | null
    roaster: string | null
    brew_methods: string[] | null
    specialty: string[] | null
    milk_options: string[] | null
    tags: string[] | null
    operating_hours: CafeWithRatings["operating_hours"]
    socials: CafeWithRatings["socials"]
    phone: string | null
    email: string | null
    website_url: string | null
    payment_methods: string | null
    has_wifi: boolean | null
    has_smoking: boolean | null
    has_sockets: boolean | null
    has_aircon: boolean | null
    has_parking: boolean | null
    has_outdoor_seating: boolean | null
    has_indoor_seating: boolean | null
    has_restroom: boolean | null
    has_bidet: boolean | null
    has_non_dairy: boolean | null
    has_decaf: boolean | null
    is_pet_friendly: boolean | null
    is_work_friendly: boolean | null
    serves_food: boolean | null
    is_active: boolean | null
    is_published: boolean | null
    is_verified: boolean | null
    is_claimed: boolean | null
    owner_ids: string[] | null
    contributor_id: string | null
    featured_until: string | null
    is_hidden_gem: boolean
    finding_hint: string | null
    is_chain: boolean
    is_halal_certified: boolean
    straw_type: string
    straw_type_other: string
    created_at: string | null
    updated_at: string | null
    average_rating: number | null
    total_reviews: number | null
}

function readCafeListItem(value: unknown): CafeWithRatings {
    if (!isRecord(value)) fail()
    for (const field of CAFE_LIST_RESPONSE_FIELDS.cafe) {
        if (!Object.prototype.hasOwnProperty.call(value, field)) fail()
    }
    const row: ApiCafeListItem = {
        id: readString(value.id),
        name: readString(value.name),
        slug: readString(value.slug),
        thumbnail: readString(value.thumbnail),
        description: readNullableString(value.description, "description"),
        address_display: readString(value.address_display),
        area: readNullableString(value.area, "area"),
        city_municipality: readString(value.city_municipality),
        province: readString(value.province),
        region: readString(value.region),
        lat: readNullableNumber(value.lat),
        lng: readNullableNumber(value.lng),
        price_level: readPriceLevel(value.price_level),
        coffee_style: readCoffeeStyle(value.coffee_style),
        roaster: readNullableString(value.roaster, "roaster"),
        brew_methods: readNullableStringArray(value.brew_methods),
        specialty: readNullableStringArray(value.specialty),
        milk_options: readNullableStringArray(value.milk_options),
        tags: readNullableStringArray(value.tags),
        operating_hours: readOperatingHours(value.operating_hours),
        socials: readSocials(value.socials),
        phone: readNullableString(value.phone, "phone"),
        email: readNullableString(value.email, "email"),
        website_url: readNullableString(value.website_url, "website_url"),
        payment_methods: readNullableString(
            value.payment_methods,
            "payment_methods",
        ),
        has_wifi: readNullableBoolean(value.has_wifi),
        has_smoking: readNullableBoolean(value.has_smoking),
        has_sockets: readNullableBoolean(value.has_sockets),
        has_aircon: readNullableBoolean(value.has_aircon),
        has_parking: readNullableBoolean(value.has_parking),
        has_outdoor_seating: readNullableBoolean(value.has_outdoor_seating),
        has_indoor_seating: readNullableBoolean(value.has_indoor_seating),
        has_restroom: readNullableBoolean(value.has_restroom),
        has_bidet: readNullableBoolean(value.has_bidet),
        has_non_dairy: readNullableBoolean(value.has_non_dairy),
        has_decaf: readNullableBoolean(value.has_decaf),
        is_pet_friendly: readNullableBoolean(value.is_pet_friendly),
        is_work_friendly: readNullableBoolean(value.is_work_friendly),
        serves_food: readNullableBoolean(value.serves_food),
        is_active: readNullableBoolean(value.is_active),
        is_published: readNullableBoolean(value.is_published),
        is_verified: readNullableBoolean(value.is_verified),
        is_claimed: readNullableBoolean(value.is_claimed),
        owner_ids: readNullableStringArray(value.owner_ids),
        contributor_id: readNullableString(value.contributor_id, "contributor_id"),
        featured_until: readNullableString(value.featured_until, "featured_until"),
        is_hidden_gem: readBoolean(value.is_hidden_gem),
        finding_hint: readNullableString(value.finding_hint, "finding_hint"),
        is_chain: readBoolean(value.is_chain),
        is_halal_certified: readBoolean(value.is_halal_certified),
        straw_type: readString(value.straw_type),
        straw_type_other: readString(value.straw_type_other),
        created_at: readNullableString(value.created_at, "created_at"),
        updated_at: readNullableString(value.updated_at, "updated_at"),
        average_rating: readNullableNumber(value.average_rating),
        total_reviews: readNullableNumber(value.total_reviews),
    }
    return {
        ...row,
        gallery: null,
        badge_stamp_url: null,
    }
}

export function readCafeListPage(body: unknown): CafeListPage {
    if (!isRecord(body)) fail()
    if (!Array.isArray(body.data)) fail()
    if (!isRecord(body.page)) fail()
    const page = body.page
    if (typeof page.has_more !== "boolean") fail()
    if (typeof page.limit !== "number") fail()

    let asOf: string | null = null
    if (body.as_of !== undefined && body.as_of !== null) {
        if (typeof body.as_of !== "string") fail()
        asOf = body.as_of
    }

    return {
        cafes: body.data.map(readCafeListItem),
        nextCursor: readPageCursor(page.next_cursor),
        hasMore: page.has_more,
        limit: page.limit,
        asOf,
    }
}

export interface FetchApiJsonOptions {
    revalidateSeconds?: number
}

export async function fetchApiJson(
    url: string,
    options: FetchApiJsonOptions = {},
): Promise<unknown> {
    const init: RequestInit & { next?: { revalidate: number } } =
        options.revalidateSeconds === undefined
            ? { cache: "no-store" }
            : { next: { revalidate: options.revalidateSeconds } }
    const response = await fetch(url, init)
    if (!response.ok) {
        throw new Error(`API request failed (${response.status}): ${url}`)
    }
    return response.json()
}
