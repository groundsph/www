import { and, eq, like, or, sql } from "drizzle-orm"
import {
    cafeMenuItems,
    cafes,
    cafeSubmissionIdempotencyKeys,
    contributionLogs,
    mediaUploads,
} from "@/db/schema"
import { STORAGE_BUCKETS } from "@/utils/storage/types"
import { ApiError } from "../contract/errors"
import { getDatabase } from "../db"
import { normalizeAllergens } from "../menu/allergens"
import { calculatePriceLevel, type PriceLevel } from "../menu/price-level"
import { normalizeSizeOptions, type SizeOption } from "../menu/size-options"
import { failValidation } from "../query/validation"

const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const OPERATION = "cafe_submission"
const MAX_GALLERY_IMAGES = 12
const MAX_MENU_ITEMS = 200
const MAX_CAFE_DESCRIPTION_LENGTH = 300
const MAX_MENU_ITEM_DESCRIPTION_LENGTH = 1000

const PRICE_LEVELS = ["budget", "mid", "premium", "luxury"] as const
const COFFEE_STYLES = ["classic", "artisan"] as const

type DbClient = ReturnType<typeof getDatabase>
type TxClient = Parameters<Parameters<DbClient["transaction"]>[0]>[0]

export interface CafeSubmissionResult {
    success: true
    id: string
    cafe_id: string
    slug: string
    status: "pending"
    is_published: false
    warnings: string[]
}

export interface SubmitCafeInput {
    userId: string
    body: unknown
    idempotencyKey: string | null
}

interface UploadRef {
    kind: "id" | "url"
    value: string
}

interface ParsedMenuItem {
    name: string
    category: string
    price: number
    description: string
    imageRef: UploadRef | null
    isAvailable: boolean
    isSignature: boolean
    isFood: boolean
    isHot: boolean
    isCold: boolean
    isVegan: boolean
    isVegetarian: boolean
    allergens: string[]
    calories: number | null
    sizeOptions: SizeOption[]
}

interface ParsedSubmission {
    name: string
    description: string
    region: string
    province: string
    cityMunicipality: string
    area: string
    addressDisplay: string
    lat: number | null
    lng: number | null
    priceLevel: PriceLevel
    coffeeStyle: "classic" | "artisan" | null
    paymentMethods: string
    hasWifi: boolean
    hasSmoking: boolean
    hasSockets: boolean
    hasParking: boolean
    hasAircon: boolean
    isPetFriendly: boolean
    hasOutdoorSeating: boolean
    hasIndoorSeating: boolean
    hasRestroom: boolean
    hasBidet: boolean
    hasNonDairy: boolean
    hasDecaf: boolean
    milkOptions: string[]
    servesFood: boolean
    isWorkFriendly: boolean
    operatingHours: Array<Record<string, unknown>>
    socials: Array<Record<string, unknown>>
    websiteUrl: string | null
    phone: string | null
    email: string | null
    specialty: string[]
    tags: string[]
    brewMethods: string[]
    roaster: string
    isHiddenGem: boolean
    findingHint: string
    isChain: boolean
    isHalalCertified: boolean
    strawType: string
    strawTypeOther: string
    thumbnailRef: UploadRef | null
    galleryRefs: UploadRef[]
    menuItems: ParsedMenuItem[]
}

interface ResolvedUpload {
    id: string
    publicUrl: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value)
}

function camelKey(key: string): string {
    return key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase())
}

function pick(record: Record<string, unknown>, key: string): unknown {
    if (record[key] !== undefined) return record[key]
    return record[camelKey(key)]
}

function stringField(
    record: Record<string, unknown>,
    key: string,
    options: {
        required?: boolean
        minLength?: number
        maxLength?: number
        fallback?: string
        label?: string
    } = {},
): string {
    const raw = pick(record, key)
    const label = options.label ?? key
    if (raw === undefined || raw === null) {
        if (options.required) failValidation(key, `${label} is required.`)
        return options.fallback ?? ""
    }
    if (typeof raw !== "string") {
        failValidation(key, `${label} must be a string.`)
    }
    const trimmed = raw.trim()
    if (options.required && trimmed.length === 0) {
        failValidation(key, `${label} is required.`)
    }
    if (options.minLength !== undefined && trimmed.length < options.minLength) {
        failValidation(
            key,
            `${label} must be at least ${options.minLength} characters.`,
        )
    }
    if (options.maxLength !== undefined && trimmed.length > options.maxLength) {
        failValidation(
            key,
            `${label} must be at most ${options.maxLength} characters.`,
        )
    }
    return trimmed
}

function booleanField(
    record: Record<string, unknown>,
    key: string,
    fallback = false,
): boolean {
    const raw = pick(record, key)
    if (raw === undefined || raw === null) return fallback
    if (typeof raw !== "boolean") {
        failValidation(key, `${key} must be true or false.`)
    }
    return raw
}

function numberField(
    value: unknown,
    field: string,
    options: { min?: number; max?: number; nullable?: boolean } = {},
): number | null {
    if (value === undefined || value === null) {
        if (options.nullable) return null
        failValidation(field, `${field} is required.`)
    }
    if (typeof value !== "number" || !Number.isFinite(value)) {
        failValidation(field, `${field} must be a number.`)
    }
    if (options.min !== undefined && value < options.min) {
        failValidation(field, `${field} must be at least ${options.min}.`)
    }
    if (options.max !== undefined && value > options.max) {
        failValidation(field, `${field} must be at most ${options.max}.`)
    }
    return value
}

function stringArrayField(
    record: Record<string, unknown>,
    key: string,
    maxLength = 100,
): string[] {
    const raw = pick(record, key)
    if (raw === undefined || raw === null) return []
    if (!Array.isArray(raw)) {
        failValidation(key, `${key} must be an array of strings.`)
    }
    if (raw.length > maxLength) {
        failValidation(key, `${key} must contain at most ${maxLength} entries.`)
    }
    return raw.map((entry, index) => {
        if (typeof entry !== "string") {
            failValidation(`${key}.${index}`, `${key} entries must be strings.`)
        }
        return entry.trim()
    })
}

function recordArrayField(
    record: Record<string, unknown>,
    key: string,
): Array<Record<string, unknown>> {
    const raw = pick(record, key)
    if (raw === undefined || raw === null) return []
    if (!Array.isArray(raw)) {
        failValidation(key, `${key} must be an array of objects.`)
    }
    if (raw.length > 100) {
        failValidation(key, `${key} must contain at most 100 entries.`)
    }
    return raw.map((entry, index) => {
        if (!isRecord(entry)) {
            failValidation(`${key}.${index}`, `${key} entries must be objects.`)
        }
        return entry
    })
}

function optionalUploadRef(
    raw: unknown,
    field: string,
    kind: "id" | "url",
): UploadRef | null {
    if (raw === undefined || raw === null) return null
    if (typeof raw !== "string") {
        failValidation(field, `${field} must be a string.`)
    }
    const value = raw.trim()
    if (!value) return null
    return { kind, value }
}

function firstDefined(
    record: Record<string, unknown>,
    keys: string[],
): { key: string; value: unknown } | null {
    for (const key of keys) {
        const value = pick(record, key)
        if (value !== undefined && value !== null) return { key, value }
    }
    return null
}

function parseImageRef(
    record: Record<string, unknown>,
    fieldPrefix = "image",
): UploadRef | null {
    const found = firstDefined(record, [
        `${fieldPrefix}_upload_id`,
        `${fieldPrefix}_upload_ids`,
        `${fieldPrefix}_url`,
        `${fieldPrefix}_urls`,
    ])
    if (!found) return null
    const idKey = `${fieldPrefix}_upload_id`
    const urlKey = `${fieldPrefix}_url`
    if (found.key === idKey || found.key === camelKey(idKey)) {
        return optionalUploadRef(found.value, idKey, "id")
    }
    if (found.key === `${fieldPrefix}_upload_ids` || found.key === camelKey(`${fieldPrefix}_upload_ids`)) {
        if (Array.isArray(found.value)) {
            const first = found.value.find(
                (entry): entry is string => typeof entry === "string" && entry.trim() !== "",
            )
            return optionalUploadRef(first, idKey, "id")
        }
        return optionalUploadRef(found.value, idKey, "id")
    }
    return optionalUploadRef(found.value, urlKey, "url")
}

function parseGalleryRefs(record: Record<string, unknown>): UploadRef[] {
    const ids = firstDefined(record, ["gallery_upload_ids"])
    const urls = firstDefined(record, ["gallery_urls", "gallery"])
    const source = ids ?? urls
    if (!source) return []
    if (!Array.isArray(source.value)) {
        failValidation(
            source.key,
            `${source.key} must be an array.`,
        )
    }
    if (source.value.length > MAX_GALLERY_IMAGES) {
        failValidation(
            source.key,
            `A submission may carry at most ${MAX_GALLERY_IMAGES} gallery images.`,
        )
    }
    return source.value.map((entry, index) => {
        if (typeof entry !== "string") {
            failValidation(
                `${source.key}.${index}`,
                `${source.key} entries must be strings.`,
            )
        }
        const value = entry.trim()
        if (!value) {
            failValidation(
                `${source.key}.${index}`,
                `${source.key} entries must not be empty.`,
            )
        }
        const kind: "id" | "url" =
            source.key === "gallery_upload_ids" ||
            (source.key === "gallery" && UUID_RE.test(value))
                ? "id"
                : "url"
        return { kind, value }
    })
}

function parseMenuItems(record: Record<string, unknown>): ParsedMenuItem[] {
    const raw = pick(record, "menu_items")
    if (raw === undefined || raw === null) return []
    if (!Array.isArray(raw)) {
        failValidation("menu_items", "menu_items must be an array.")
    }
    if (raw.length > MAX_MENU_ITEMS) {
        failValidation(
            "menu_items",
            `A submission may carry at most ${MAX_MENU_ITEMS} menu items.`,
        )
    }
    return raw.map((entry, index) => {
        if (!isRecord(entry)) {
            failValidation(`menu_items.${index}`, "Each menu item must be an object.")
        }
        const prefix = `menu_items.${index}`
        const name = stringField(entry, "name", {
            required: true,
            maxLength: 200,
            label: "Menu item name",
        })
        const category = stringField(entry, "category", {
            required: true,
            maxLength: 100,
            label: "Menu item category",
        })
        const price = numberField(pick(entry, "price"), `${prefix}.price`, {
            min: 0,
            max: 100_000,
        })
        if (price === null) failValidation(`${prefix}.price`, "Price is required.")

        const description = stringField(entry, "description", {
            maxLength: MAX_MENU_ITEM_DESCRIPTION_LENGTH,
            label: "Menu item description",
        })

        let calories: number | null = null
        const rawCalories = pick(entry, "calories")
        if (rawCalories !== undefined && rawCalories !== null) {
            if (
                typeof rawCalories !== "number" ||
                !Number.isInteger(rawCalories) ||
                rawCalories < 0 ||
                rawCalories > 100_000
            ) {
                failValidation(
                    `${prefix}.calories`,
                    "Calories must be a non-negative integer.",
                )
            }
            calories = rawCalories
        }

        const rawSizeOptions = pick(entry, "size_options")
        let sizeOptions: SizeOption[] = []
        if (rawSizeOptions !== undefined && rawSizeOptions !== null) {
            if (!Array.isArray(rawSizeOptions)) {
                failValidation(
                    `${prefix}.size_options`,
                    "size_options must be an array.",
                )
            }
            sizeOptions = normalizeSizeOptions(rawSizeOptions)
        }

        return {
            name,
            category,
            price,
            description,
            imageRef: parseImageRef(entry, "image"),
            isAvailable: booleanField(entry, "is_available", true),
            isSignature: booleanField(entry, "is_signature"),
            isFood: booleanField(entry, "is_food"),
            isHot: booleanField(entry, "is_hot"),
            isCold: booleanField(entry, "is_cold"),
            isVegan: booleanField(entry, "is_vegan"),
            isVegetarian: booleanField(entry, "is_vegetarian"),
            allergens: normalizeAllergens(stringArrayField(entry, "allergens")),
            calories,
            sizeOptions,
        }
    })
}

function parseSubmission(body: unknown): ParsedSubmission {
    if (!isRecord(body)) {
        failValidation("body", "A JSON object body is required.")
    }

    const name = stringField(body, "name", {
        required: true,
        minLength: 1,
        maxLength: 200,
        label: "Cafe name",
    })
    const description = stringField(body, "description", {
        maxLength: MAX_CAFE_DESCRIPTION_LENGTH,
        label: "Description",
    })
    const region = stringField(body, "region", {
        required: true,
        minLength: 1,
        maxLength: 100,
        label: "Region",
    })
    const province = stringField(body, "province", {
        required: true,
        minLength: 1,
        maxLength: 100,
        label: "Province",
    })
    const cityMunicipality = stringField(body, "city_municipality", {
        required: true,
        minLength: 1,
        maxLength: 100,
        label: "City/Municipality",
    })
    const area = stringField(body, "area", { maxLength: 100 })
    const isHiddenGem = booleanField(body, "is_hidden_gem")
    const addressDisplay = stringField(body, "address_display", {
        maxLength: 300,
        label: "Address",
    })
    if (!isHiddenGem && addressDisplay.length === 0) {
        failValidation(
            "address_display",
            "Address is required for non-hidden-gem cafes",
        )
    }

    const lat = numberField(pick(body, "lat"), "lat", {
        min: -90,
        max: 90,
        nullable: true,
    })
    const lng = numberField(pick(body, "lng"), "lng", {
        min: -180,
        max: 180,
        nullable: true,
    })
    if (!isHiddenGem && (lat === null || lng === null)) {
        failValidation("lat", "Location coordinates are required")
    }

    const rawPriceLevel = stringField(body, "price_level", {
        required: true,
        minLength: 1,
        maxLength: 20,
        label: "Price level",
    })
    if (!(PRICE_LEVELS as readonly string[]).includes(rawPriceLevel)) {
        failValidation(
            "price_level",
            "Price level must be budget, mid, premium or luxury.",
        )
    }

    let coffeeStyle: "classic" | "artisan" | null = null
    const rawCoffeeStyle = pick(body, "coffee_style")
    if (rawCoffeeStyle !== undefined && rawCoffeeStyle !== null && rawCoffeeStyle !== "") {
        if (
            typeof rawCoffeeStyle !== "string" ||
            !(COFFEE_STYLES as readonly string[]).includes(rawCoffeeStyle)
        ) {
            failValidation(
                "coffee_style",
                "Coffee style must be classic or artisan.",
            )
        }
        coffeeStyle = rawCoffeeStyle as "classic" | "artisan"
    }

    const websiteRaw = stringField(body, "website_url", {
        maxLength: 2048,
        label: "Website URL",
    })
    let websiteUrl: string | null = null
    if (websiteRaw.length > 0) {
        try {
            const parsed = new URL(websiteRaw)
            if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
                throw new Error("unsupported protocol")
            }
            websiteUrl = websiteRaw
        } catch {
            failValidation("website_url", "Website URL must be a valid URL.")
        }
    }

    const emailRaw = stringField(body, "email", {
        maxLength: 320,
        label: "Email",
    })
    if (emailRaw.length > 0 && !EMAIL_RE.test(emailRaw)) {
        failValidation("email", "Please enter a valid email address.")
    }

    const phoneRaw = stringField(body, "phone", { maxLength: 50 })
    const roaster = stringField(body, "roaster", { maxLength: 200 })
    const findingHint = stringField(body, "finding_hint", { maxLength: 1000 })
    const strawType = stringField(body, "straw_type", { maxLength: 50 })
    const strawTypeOther = stringField(body, "straw_type_other", { maxLength: 100 })
    const paymentMethods = stringField(body, "payment_methods", { maxLength: 500 })

    const thumbnailId = firstDefined(body, ["thumbnail_upload_id"])
    const thumbnailUrl = firstDefined(body, ["thumbnail_url", "thumbnail"])
    const thumbnailRef = thumbnailId
        ? optionalUploadRef(thumbnailId.value, "thumbnail_upload_id", "id")
        : thumbnailUrl
          ? optionalUploadRef(thumbnailUrl.value, "thumbnail_url", "url")
          : null

    return {
        name,
        description,
        region,
        province,
        cityMunicipality,
        area,
        addressDisplay:
            addressDisplay || `${cityMunicipality}, ${province}`,
        lat,
        lng,
        priceLevel: rawPriceLevel as PriceLevel,
        coffeeStyle,
        paymentMethods,
        hasWifi: booleanField(body, "has_wifi"),
        hasSmoking: booleanField(body, "has_smoking"),
        hasSockets: booleanField(body, "has_sockets"),
        hasParking: booleanField(body, "has_parking"),
        hasAircon: booleanField(body, "has_aircon"),
        isPetFriendly: booleanField(body, "is_pet_friendly"),
        hasOutdoorSeating: booleanField(body, "has_outdoor_seating"),
        hasIndoorSeating: booleanField(body, "has_indoor_seating"),
        hasRestroom: booleanField(body, "has_restroom"),
        hasBidet: booleanField(body, "has_bidet"),
        hasNonDairy: booleanField(body, "has_non_dairy"),
        hasDecaf: booleanField(body, "has_decaf"),
        milkOptions: stringArrayField(body, "milk_options"),
        servesFood: booleanField(body, "serves_food"),
        isWorkFriendly: booleanField(body, "is_work_friendly"),
        operatingHours: recordArrayField(body, "operating_hours"),
        socials: recordArrayField(body, "socials"),
        websiteUrl,
        phone: phoneRaw || null,
        email: emailRaw || null,
        specialty: stringArrayField(body, "specialty"),
        tags: stringArrayField(body, "tags"),
        brewMethods: stringArrayField(body, "brew_methods"),
        roaster,
        isHiddenGem,
        findingHint,
        isChain: booleanField(body, "is_chain"),
        isHalalCertified: booleanField(body, "is_halal_certified"),
        strawType,
        strawTypeOther,
        thumbnailRef,
        galleryRefs: parseGalleryRefs(body),
        menuItems: parseMenuItems(body),
    }
}

function escapeLikePattern(value: string): string {
    return value.replace(/[%_\\]/g, "\\$&")
}

function haversineDistance(
    lat1: number,
    lng1: number,
    lat2: number,
    lng2: number,
): number {
    const earthRadiusM = 6371000
    const dLat = ((lat2 - lat1) * Math.PI) / 180
    const dLng = ((lng2 - lng1) * Math.PI) / 180
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos((lat1 * Math.PI) / 180) *
            Math.cos((lat2 * Math.PI) / 180) *
            Math.sin(dLng / 2) *
            Math.sin(dLng / 2)
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
    return earthRadiusM * c
}

interface ExistingCafe {
    id: string
    name: string
    slug: string
    isPublished: boolean | null
    addressDisplay: string
}

async function checkDuplicateCafe(
    tx: TxClient,
    input: {
        name: string
        cityMunicipality: string
        province: string
        lat: number | null
        lng: number | null
    },
): Promise<{ isDuplicate: boolean; existingCafes: ExistingCafe[] }> {
    const normalized = input.name.toLowerCase().trim()
    const escapedCity = escapeLikePattern(input.cityMunicipality)
    const escapedProvince = escapeLikePattern(input.province)

    const exactMatches = await tx
        .select({
            id: cafes.id,
            name: cafes.name,
            slug: cafes.slug,
            isPublished: cafes.isPublished,
            addressDisplay: cafes.addressDisplay,
        })
        .from(cafes)
        .where(
            and(
                sql`lower(${cafes.name}) = ${normalized}`,
                sql`${cafes.cityMunicipality} ilike ${`%${escapedCity}%`}`,
                sql`${cafes.province} ilike ${`%${escapedProvince}%`}`,
            ),
        )
        .limit(5)

    if (exactMatches.length > 0) {
        return { isDuplicate: true, existingCafes: exactMatches }
    }

    if (input.lat === null || input.lng === null) {
        return { isDuplicate: false, existingCafes: [] }
    }

    const duplicateRadiusMeters = 200
    const nearbyCafes = await tx
        .select({
            id: cafes.id,
            name: cafes.name,
            slug: cafes.slug,
            isPublished: cafes.isPublished,
            addressDisplay: cafes.addressDisplay,
            lat: cafes.lat,
            lng: cafes.lng,
        })
        .from(cafes)
        .where(
            and(
                sql`${cafes.cityMunicipality} ilike ${`%${escapedCity}%`}`,
                sql`${cafes.province} ilike ${`%${escapedProvince}%`}`,
            ),
        )
        .limit(50)

    const nearby = nearbyCafes.filter((cafe) => {
        if (cafe.lat === null || cafe.lng === null) return false
        return (
            haversineDistance(input.lat!, input.lng!, cafe.lat, cafe.lng) <=
            duplicateRadiusMeters
        )
    })
    if (nearby.length === 0) {
        return { isDuplicate: false, existingCafes: [] }
    }

    const words1 = new Set(normalized.split(/\s+/))
    const similarNames = nearby.filter((cafe) => {
        const words2 = new Set(cafe.name.toLowerCase().split(/\s+/))
        const intersection = [...words1].filter((word) => words2.has(word))
        return (
            intersection.length >=
            Math.min(words1.size, words2.size) * 0.5
        )
    })
    if (similarNames.length > 0) {
        return {
            isDuplicate: true,
            existingCafes: similarNames.map((cafe) => ({
                id: cafe.id,
                name: cafe.name,
                slug: cafe.slug,
                isPublished: cafe.isPublished,
                addressDisplay: cafe.addressDisplay,
            })),
        }
    }

    return { isDuplicate: false, existingCafes: [] }
}

function failDuplicate(existingCafes: ExistingCafe[]): never {
    const allPending = existingCafes.every((cafe) => !cafe.isPublished)
    let message: string
    if (allPending && existingCafes.length === 1) {
        message =
            "This cafe has already been submitted and is awaiting review. You can track its status on your pending submissions page."
    } else if (allPending) {
        message =
            "A cafe with a similar name and location has already been submitted and is awaiting review."
    } else {
        message = `This cafe may already exist on GroundsPH. Check: ${existingCafes
            .map((cafe) => cafe.name)
            .join(", ")}`
    }
    throw new ApiError("validation_failed", {
        message,
        details: {
            field: "name",
            reason: message,
            issues: [{ path: "name", message }],
            existing_cafes: existingCafes.map((cafe) => ({
                id: cafe.id,
                name: cafe.name,
                slug: cafe.slug,
                is_published: cafe.isPublished === true,
                address_display: cafe.addressDisplay,
            })),
        },
    })
}

function slugify(value: string): string {
    const result =
        value
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .toLowerCase()
            .replace(/[^a-z0-9\s-]/g, "")
            .replace(/\s+/g, "-")
            .replace(/-+/g, "-")
            .replace(/^-+|-+$/g, "") || "cafe"
    if (result.length > 200) {
        return result.slice(0, 200).replace(/-$/, "")
    }
    return result
}

function generateCafeSlug(
    name: string,
    cityMunicipality: string,
    province: string,
): string {
    const nameSlug = slugify(name) || "cafe"
    const citySlug = slugify(cityMunicipality)
    const provinceSlug = slugify(province)
    let locationSlug = ""
    if (citySlug && provinceSlug) {
        locationSlug = `${citySlug}-${provinceSlug}`
    } else if (provinceSlug) {
        locationSlug = provinceSlug
    }
    const combined = locationSlug ? `${nameSlug}-${locationSlug}` : nameSlug
    return combined.length > 200
        ? combined.slice(0, 200).replace(/-$/, "")
        : combined
}

async function ensureUniqueSlug(
    tx: TxClient,
    baseSlug: string,
): Promise<string> {
    const existing = await tx
        .select({ slug: cafes.slug })
        .from(cafes)
        .where(or(eq(cafes.slug, baseSlug), like(cafes.slug, `${baseSlug}-%`)))

    const slugSet = new Set(existing.map((row) => row.slug))
    if (!slugSet.has(baseSlug)) return baseSlug

    let maxSuffix = 0
    const prefix = `${baseSlug}-`
    for (const slug of slugSet) {
        if (!slug.startsWith(prefix)) continue
        const suffix = Number.parseInt(slug.slice(prefix.length), 10)
        if (!Number.isNaN(suffix) && suffix > maxSuffix) maxSuffix = suffix
    }
    for (let i = maxSuffix + 1; i < maxSuffix + 100; i += 1) {
        const candidate = `${baseSlug}-${i}`
        if (!slugSet.has(candidate)) return candidate
    }
    return `${baseSlug}-${Date.now()}`
}

function normalizePaymentMethods(input: string): string {
    const seen = new Set<string>()
    const tokens: string[] = []
    for (const part of input.split(",")) {
        const token = part
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "_")
            .replace(/^_+|_+$/g, "")
        if (!token) continue
        const alias: Record<string, string> = {
            credit_card: "card",
            debit_card: "card",
            qrph: "qr_ph",
            bank_transfer: "qr_ph",
            bpi: "qr_ph",
        }
        const canonical = alias[token] ?? token
        if (seen.has(canonical)) continue
        seen.add(canonical)
        tokens.push(canonical)
    }
    return tokens.join(", ")
}

async function resolveUploadRef(
    tx: TxClient,
    userId: string,
    ref: UploadRef,
    field: string,
): Promise<ResolvedUpload> {
    if (ref.kind === "id") {
        if (!UUID_RE.test(ref.value)) {
            failValidation(field, "Upload ids must be UUIDs.")
        }
        const [row] = await tx
            .select({
                id: mediaUploads.id,
                userId: mediaUploads.userId,
                purpose: mediaUploads.purpose,
                bucket: mediaUploads.bucket,
                status: mediaUploads.status,
                publicUrl: mediaUploads.publicUrl,
            })
            .from(mediaUploads)
            .where(eq(mediaUploads.id, ref.value))
            .limit(1)
        if (
            !row ||
            row.userId !== userId ||
            row.status !== "ready" ||
            row.purpose !== "cafe_photo" ||
            row.bucket !== STORAGE_BUCKETS.CAFES ||
            !row.publicUrl
        ) {
            failValidation(
                field,
                "Uploaded objects must be completed cafe photos belonging to the caller.",
            )
        }
        return { id: row.id, publicUrl: row.publicUrl }
    }

    try {
        const parsed = new URL(ref.value)
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            throw new Error("unsupported protocol")
        }
    } catch {
        failValidation(field, "Uploaded object URLs must be valid URLs.")
    }
    const [row] = await tx
        .select({
            id: mediaUploads.id,
            publicUrl: mediaUploads.publicUrl,
        })
        .from(mediaUploads)
        .where(
            and(
                eq(mediaUploads.userId, userId),
                eq(mediaUploads.status, "ready"),
                eq(mediaUploads.purpose, "cafe_photo"),
                eq(mediaUploads.bucket, STORAGE_BUCKETS.CAFES),
                eq(mediaUploads.publicUrl, ref.value),
            ),
        )
        .limit(1)
    if (!row || !row.publicUrl) {
        failValidation(
            field,
            "Uploaded objects must reference completed cafe photos belonging to the caller.",
        )
    }
    return { id: row.id, publicUrl: row.publicUrl }
}

function parseStoredResponse(value: unknown): CafeSubmissionResult {
    if (typeof value === "string") {
        return JSON.parse(value) as CafeSubmissionResult
    }
    return value as CafeSubmissionResult
}

export async function submitCafe(
    input: SubmitCafeInput,
): Promise<{ status: number; body: CafeSubmissionResult }> {
    const parsed = parseSubmission(input.body)
    const idempotencyKey = input.idempotencyKey
    if (idempotencyKey !== null && (idempotencyKey.length === 0 || idempotencyKey.length > 255)) {
        failValidation(
            "idempotency-key",
            "Idempotency key must be between 1 and 255 characters",
        )
    }

    const db = getDatabase()
    return db.transaction(async (tx) => {
        if (idempotencyKey) {
            await tx.execute(
                sql`SELECT pg_advisory_xact_lock(hashtextextended(${`submissions:${input.userId}:${OPERATION}:${idempotencyKey}`}, 0))`,
            )
            const [existing] = await tx
                .select({
                    responseBody: cafeSubmissionIdempotencyKeys.responseBody,
                    responseStatus:
                        cafeSubmissionIdempotencyKeys.responseStatus,
                })
                .from(cafeSubmissionIdempotencyKeys)
                .where(
                    and(
                        eq(cafeSubmissionIdempotencyKeys.userId, input.userId),
                        eq(cafeSubmissionIdempotencyKeys.operation, OPERATION),
                        eq(
                            cafeSubmissionIdempotencyKeys.idempotencyKey,
                            idempotencyKey,
                        ),
                    ),
                )
                .limit(1)
            if (existing) {
                return {
                    status: existing.responseStatus,
                    body: parseStoredResponse(existing.responseBody),
                }
            }
        }

        const thumbnail = parsed.thumbnailRef
            ? await resolveUploadRef(
                  tx,
                  input.userId,
                  parsed.thumbnailRef,
                  "thumbnail_upload_id",
              )
            : null
        const gallery: ResolvedUpload[] = []
        for (const [index, ref] of parsed.galleryRefs.entries()) {
            gallery.push(
                await resolveUploadRef(
                    tx,
                    input.userId,
                    ref,
                    `gallery_upload_ids.${index}`,
                ),
            )
        }
        const menuItems: Array<ParsedMenuItem & { imageUrl: string | null }> = []
        for (const [index, item] of parsed.menuItems.entries()) {
            const image = item.imageRef
                ? await resolveUploadRef(
                      tx,
                      input.userId,
                      item.imageRef,
                      `menu_items.${index}.image_upload_id`,
                  )
                : null
            menuItems.push({ ...item, imageUrl: image?.publicUrl ?? null })
        }

        const duplicate = await checkDuplicateCafe(tx, {
            name: parsed.name,
            cityMunicipality: parsed.cityMunicipality,
            province: parsed.province,
            lat: parsed.lat,
            lng: parsed.lng,
        })
        if (duplicate.isDuplicate) {
            failDuplicate(duplicate.existingCafes)
        }

        const baseSlug = generateCafeSlug(
            parsed.name,
            parsed.cityMunicipality,
            parsed.province,
        )
        const slug = await ensureUniqueSlug(tx, baseSlug)

        const availablePrices = menuItems
            .filter((item) => item.isAvailable)
            .map((item) => item.price)
        const derivedPriceLevel = calculatePriceLevel(availablePrices)

        const [cafe] = await tx
            .insert(cafes)
            .values({
                name: parsed.name,
                slug,
                description: parsed.description || null,
                thumbnail: thumbnail?.publicUrl || "placeholder",
                gallery: gallery.length > 0 ? gallery.map((item) => item.publicUrl) : null,
                region: parsed.region,
                province: parsed.province,
                cityMunicipality: parsed.cityMunicipality,
                area: parsed.area || null,
                addressDisplay: parsed.addressDisplay,
                lat: parsed.lat,
                lng: parsed.lng,
                hasWifi: parsed.hasWifi,
                hasSmoking: parsed.hasSmoking,
                hasSockets: parsed.hasSockets,
                hasParking: parsed.hasParking,
                hasAircon: parsed.hasAircon,
                isPetFriendly: parsed.isPetFriendly,
                hasOutdoorSeating: parsed.hasOutdoorSeating,
                hasIndoorSeating: parsed.hasIndoorSeating,
                hasRestroom: parsed.hasRestroom,
                hasBidet: parsed.hasBidet,
                hasNonDairy: parsed.hasNonDairy,
                hasDecaf: parsed.hasDecaf,
                milkOptions:
                    parsed.milkOptions.length > 0 ? parsed.milkOptions : null,
                servesFood: parsed.servesFood,
                isWorkFriendly: parsed.isWorkFriendly,
                priceLevel: derivedPriceLevel ?? parsed.priceLevel,
                coffeeStyle: parsed.coffeeStyle,
                paymentMethods:
                    normalizePaymentMethods(parsed.paymentMethods) || null,
                specialty:
                    parsed.specialty.length > 0 ? parsed.specialty : null,
                tags: parsed.tags.length > 0 ? parsed.tags : null,
                brewMethods:
                    parsed.brewMethods.length > 0 ? parsed.brewMethods : null,
                roaster: parsed.roaster || null,
                operatingHours:
                    parsed.operatingHours.length > 0
                        ? parsed.operatingHours
                        : null,
                websiteUrl: parsed.websiteUrl,
                phone: parsed.phone,
                email: parsed.email,
                socials: parsed.socials.length > 0 ? parsed.socials : null,
                contributorId: input.userId,
                isPublished: false,
                isActive: true,
                isVerified: false,
                isClaimed: false,
                isHiddenGem: parsed.isHiddenGem,
                findingHint: parsed.findingHint || null,
                isChain: parsed.isChain,
                isHalalCertified: parsed.isHalalCertified,
                strawType: parsed.strawType || null,
                strawTypeOther:
                    parsed.strawType === "other" && parsed.strawTypeOther
                        ? parsed.strawTypeOther
                        : null,
                ownerIds: null,
            })
            .returning({ id: cafes.id, slug: cafes.slug })

        if (!cafe) throw new ApiError("internal_error")

        for (const [index, item] of menuItems.entries()) {
            await tx.insert(cafeMenuItems).values({
                cafeId: cafe.id,
                name: item.name,
                category: item.category,
                price: item.price,
                description: item.description || null,
                imageUrl: item.imageUrl,
                isAvailable: item.isAvailable,
                isSignature: item.isSignature,
                isFood: item.isFood,
                isHot: item.isHot,
                isCold: item.isCold,
                isVegan: item.isVegan,
                isVegetarian: item.isVegetarian,
                allergens: normalizeAllergens(item.allergens),
                calories: item.calories,
                sizeOptions:
                    item.sizeOptions.length > 0 ? item.sizeOptions : null,
                sortOrder: index,
                lastUpdatedBy: input.userId,
            })
        }

        await tx.insert(contributionLogs).values({
            userId: input.userId,
            cafeId: cafe.id,
            actionType: "CREATE",
            details: {
                summary: `Scouted ${parsed.name}`,
                source: "cafe_submission",
                cafe_name: parsed.name,
            },
        })

        const response: CafeSubmissionResult = {
            success: true,
            id: cafe.id,
            cafe_id: cafe.id,
            slug: cafe.slug,
            status: "pending",
            is_published: false,
            warnings: [],
        }

        if (idempotencyKey) {
            await tx.execute(
                sql`INSERT INTO cafe_submission_idempotency_keys
                        (user_id, operation, idempotency_key, response_status, response_body)
                    VALUES
                        (${input.userId}::uuid, ${OPERATION}, ${idempotencyKey}, 201, ${JSON.stringify(response)}::jsonb)`,
            )
        }

        return { status: 201, body: response }
    })
}
