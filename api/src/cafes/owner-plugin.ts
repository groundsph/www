import { Elysia, t } from "elysia"
import {
    OWNER_EDITABLE_FIELDS,
    isOwnerEditableField,
} from "@/utils/owner/owner-editable-fields"
import { serializePaymentMethods } from "@/utils/payment-methods"
import { STORAGE_BUCKETS, type StorageBucket } from "@/utils/storage/types"
import { listPostsForCafe } from "../blog/repository"
import { ApiError } from "../contract/errors"
import { isActiveSupporterRow } from "../supporters"
import {
    assertOwnership,
    canAccessRegion,
    isStaffRole,
    type Viewer,
} from "../identity"
import { writeAudit } from "../manage/system/audit"
import { getMediaUpload, type MediaUploadRow } from "../media/repository"
import { getDefaultMediaStorage, type MediaObjectStorage } from "../media/storage"
import { normalizeAllergens } from "../menu/allergens"
import { recalculatePriceLevel } from "../menu/price-level"
import { normalizeSizeOptions } from "../menu/size-options"
import { failValidation } from "../query"
import { queryRows } from "./database"
import {
    ANALYTICS_EXPORT_PERIODS,
    buildCafeAnalyticsCsv,
    getCafeAnalyticsForCafe,
    type AnalyticsExportPeriod,
} from "./owner-analytics"

const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_GALLERY = 12

const nullableString = t.Union([t.String(), t.Null()])
const nullableNumber = t.Union([t.Number(), t.Null()])
const nullableBoolean = t.Union([t.Boolean(), t.Null()])
const nullableStringArray = t.Union([t.Array(t.String()), t.Null()])
const jsonValue = t.Any()

const storySchema = t.Object({ content: t.String() })

const managedCafeFields = {
    id: t.String(),
    name: t.String(),
    slug: t.String(),
    description: nullableString,
    thumbnail: nullableString,
    gallery: nullableStringArray,
    address_display: t.String(),
    area: nullableString,
    city_municipality: t.String(),
    province: t.String(),
    region: t.String(),
    lat: nullableNumber,
    lng: nullableNumber,
    price_level: nullableString,
    coffee_style: nullableString,
    roaster: nullableString,
    brew_methods: nullableStringArray,
    specialty: nullableStringArray,
    milk_options: nullableStringArray,
    tags: nullableStringArray,
    operating_hours: jsonValue,
    socials: jsonValue,
    phone: nullableString,
    email: nullableString,
    website_url: nullableString,
    payment_methods: nullableString,
    has_wifi: nullableBoolean,
    has_smoking: nullableBoolean,
    has_sockets: nullableBoolean,
    has_aircon: nullableBoolean,
    has_parking: nullableBoolean,
    has_outdoor_seating: nullableBoolean,
    has_indoor_seating: nullableBoolean,
    has_restroom: nullableBoolean,
    has_bidet: nullableBoolean,
    has_non_dairy: nullableBoolean,
    has_decaf: nullableBoolean,
    is_pet_friendly: nullableBoolean,
    is_work_friendly: nullableBoolean,
    serves_food: nullableBoolean,
    is_active: nullableBoolean,
    is_published: nullableBoolean,
    is_verified: nullableBoolean,
    is_claimed: nullableBoolean,
    is_hidden_gem: t.Boolean(),
    finding_hint: nullableString,
    is_chain: t.Boolean(),
    is_halal_certified: t.Boolean(),
    is_mall_cafe: t.Boolean(),
    mall_verification_status: nullableString,
    is_test: t.Boolean(),
    straw_type: t.String(),
    straw_type_other: t.String(),
    badge_stamp_url: nullableString,
    owner_ids: nullableStringArray,
    contributor_id: nullableString,
    featured_until: nullableString,
    created_at: nullableString,
    updated_at: nullableString,
    average_rating: nullableNumber,
    total_reviews: t.Number(),
    story: t.Union([storySchema, t.Null()]),
}

const managedCafeSchema = t.Object(managedCafeFields)

const manageResponseSchema = t.Object({
    ...managedCafeFields,
    cafe: managedCafeSchema,
    data: managedCafeSchema,
})

const patchResponseSchema = t.Object({
    ...managedCafeFields,
    success: t.Boolean(),
    cafe: managedCafeSchema,
    data: managedCafeSchema,
    updated_fields: t.Array(t.String()),
})

const ownedCafeSchema = t.Object({
    id: t.String(),
    name: t.String(),
    slug: t.String(),
    thumbnail: nullableString,
    city_municipality: t.String(),
    province: t.String(),
    region: t.String(),
    is_verified: t.Boolean(),
    is_published: t.Boolean(),
    average_rating: nullableNumber,
    total_reviews: t.Number(),
    pending_reviews: t.Number(),
})

const pageSchema = t.Object({
    next_cursor: nullableString,
    has_more: t.Boolean(),
    limit: t.Number(),
})

const ownedCafesResponseSchema = t.Object({
    data: t.Array(ownedCafeSchema),
    cafes: t.Array(ownedCafeSchema),
    total: t.Number(),
    page: pageSchema,
})

const imagesResponseSchema = t.Object({
    success: t.Boolean(),
    thumbnail: nullableString,
    gallery: nullableStringArray,
    images: t.Object({
        thumbnail: nullableString,
        gallery: nullableStringArray,
    }),
})

const deleteImageResponseSchema = t.Object({
    success: t.Boolean(),
    deleted: t.Boolean(),
    image_id: t.String(),
    upload_id: t.String(),
    thumbnail: nullableString,
    gallery: nullableStringArray,
})

const storyResponseSchema = t.Object({
    success: t.Boolean(),
    content: nullableString,
    story: t.Union([storySchema, t.Null()]),
})

const deleteStoryResponseSchema = t.Object({
    success: t.Boolean(),
    deleted: t.Boolean(),
    content: t.Null(),
    story: t.Null(),
})

const badgeStampResponseSchema = t.Object({
    success: t.Boolean(),
    badge_stamp_url: nullableString,
    url: nullableString,
})

const deleteBadgeStampResponseSchema = t.Object({
    success: t.Boolean(),
    deleted: t.Boolean(),
    badge_stamp_url: t.Null(),
})

const sizeOptionSchema = t.Object({
    label: t.String(),
    price: t.Number(),
})
const nullableSizeOptions = t.Union([t.Array(sizeOptionSchema), t.Null()])

const menuItemSchema = t.Object({
    id: t.String(),
    cafe_id: t.String(),
    name: t.String(),
    description: nullableString,
    category: t.String(),
    price: t.Number(),
    image_url: nullableString,
    is_available: t.Boolean(),
    is_signature: t.Boolean(),
    is_showcased: t.Boolean(),
    is_food: t.Boolean(),
    is_hot: t.Boolean(),
    is_cold: t.Boolean(),
    calories: nullableNumber,
    is_vegan: t.Boolean(),
    is_vegetarian: t.Boolean(),
    allergens: nullableStringArray,
    size_options: nullableSizeOptions,
    last_updated_by: nullableString,
    community_submitted: t.Boolean(),
    sort_order: t.Number(),
    created_at: nullableString,
    updated_at: nullableString,
})

const menuItemResponseSchema = t.Object({
    success: t.Boolean(),
    item: menuItemSchema,
})

const deleteMenuItemResponseSchema = t.Object({
    success: t.Boolean(),
    deleted: t.Boolean(),
    id: t.String(),
})

const cafeBlogPostSchema = t.Object({
    id: t.String(),
    title: t.String(),
    slug: t.String(),
    excerpt: nullableString,
    content: t.String(),
    blocks: t.Array(t.Any()),
    rejection_reason: nullableString,
    rejected_by: nullableString,
    rejected_at: nullableString,
    cover_image: nullableString,
    author_id: t.String(),
    cafe_id: nullableString,
    category: nullableString,
    status: nullableString,
    tags: nullableStringArray,
    images: nullableStringArray,
    tagged_cafe_ids: nullableStringArray,
    crawl_id: nullableString,
    featured: t.Boolean(),
    views_count: t.Number(),
    published_at: nullableString,
    created_at: nullableString,
    updated_at: nullableString,
    author: t.Union([
        t.Object({
            id: t.String(),
            display_name: t.String(),
            avatar_url: nullableString,
            is_supporter: t.Optional(t.Boolean()),
            username: t.String(),
        }),
        t.Null(),
    ]),
    cafe: t.Union([
        t.Object({
            id: t.String(),
            name: t.String(),
            slug: t.String(),
            thumbnail: t.String(),
            average_rating: nullableNumber,
        }),
        t.Null(),
    ]),
})

const cafeBlogPostsResponseSchema = t.Object({
    data: t.Array(cafeBlogPostSchema),
})

const reviewAuthorSchema = t.Object({
    id: t.String(),
    username: t.String(),
    display_name: t.String(),
    avatar_url: nullableString,
    is_supporter: t.Optional(t.Boolean()),
})

const ownerResponseSchema = t.Object({
    id: t.String(),
    review_id: t.String(),
    owner_id: t.String(),
    response: t.String(),
    is_edited: t.Boolean(),
    created_at: nullableString,
    updated_at: nullableString,
})

const managedReviewSchema = t.Object({
    id: t.String(),
    rating: t.Number(),
    comment: t.String(),
    created_at: nullableString,
    is_pinned_by_owner: t.Boolean(),
    pinned_at: nullableString,
    author: reviewAuthorSchema,
    owner_response: t.Union([ownerResponseSchema, t.Null()]),
})

const managedReviewsResponseSchema = t.Object({
    reviews: t.Array(managedReviewSchema),
    data: t.Array(managedReviewSchema),
    total: t.Number(),
})

const reviewResponseMutationSchema = t.Object({
    success: t.Boolean(),
    review_id: t.String(),
    response: ownerResponseSchema,
})

const reviewResponseDeleteSchema = t.Object({
    success: t.Boolean(),
    review_id: t.String(),
    deleted: t.Boolean(),
})

const reviewPinResponseSchema = t.Object({
    success: t.Boolean(),
    review_id: t.String(),
    is_pinned_by_owner: t.Boolean(),
    pinned_at: nullableString,
})

const viewsByDaySchema = t.Object({
    date: t.String(),
    views: t.Number(),
    uniqueVisitors: t.Number(),
})

const deviceBreakdownSchema = t.Object({
    mobile: t.Number(),
    desktop: t.Number(),
    tablet: t.Number(),
})

const topReferrerSchema = t.Object({
    referrer: t.String(),
    count: t.Number(),
})

const cafeAnalyticsFields = {
    totalViews: t.Number(),
    uniqueVisitors: t.Number(),
    periodStart: t.String(),
    periodEnd: t.String(),
    viewsByDay: t.Array(viewsByDaySchema),
    deviceBreakdown: deviceBreakdownSchema,
    topReferrers: t.Array(topReferrerSchema),
}

const cafeAnalyticsSchema = t.Object(cafeAnalyticsFields)

const cafeAnalyticsResponseSchema = t.Object({
    ...cafeAnalyticsFields,
    data: cafeAnalyticsSchema,
})

const analyticsQuerySchema = t.Object({
    days: t.Optional(t.String()),
})

const menuItemIdParamsSchema = t.Object({
    id: t.String({ minLength: 1, maxLength: 64 }),
})

const reviewIdParamsSchema = t.Object({
    id: t.String({ minLength: 1, maxLength: 64 }),
})

const slugParamsSchema = t.Object({ slug: t.String({ minLength: 1, maxLength: 200 }) })
const idParamsSchema = t.Object({
    slug: t.String({ minLength: 1, maxLength: 200 }),
    imageId: t.String({ minLength: 1, maxLength: 64 }),
})

const optionalString = t.Optional(t.String({ maxLength: 2048 }))

const identifierQuerySchema = t.Object({
    image_upload_id: optionalString,
    imageUploadId: optionalString,
    upload_id: optionalString,
    uploadId: optionalString,
    image_id: optionalString,
    imageId: optionalString,
    media_upload_id: optionalString,
    mediaUploadId: optionalString,
    image: optionalString,
    id: optionalString,
    url: optionalString,
    image_url: optionalString,
    imageUrl: optionalString,
})

const identifierBodySchema = t.Optional(
    t.Object({
        image_upload_id: t.Optional(t.Any()),
        imageUploadId: t.Optional(t.Any()),
        upload_id: t.Optional(t.Any()),
        uploadId: t.Optional(t.Any()),
        image_id: t.Optional(t.Any()),
        imageId: t.Optional(t.Any()),
        media_upload_id: t.Optional(t.Any()),
        mediaUploadId: t.Optional(t.Any()),
        image: t.Optional(t.Any()),
        id: t.Optional(t.Any()),
        url: t.Optional(t.Any()),
        image_url: t.Optional(t.Any()),
        imageUrl: t.Optional(t.Any()),
    }),
)

const updateBodySchema = t.Optional(t.Any())
const storyBodySchema = t.Optional(t.Any())
const stampBodySchema = t.Optional(t.Any())

interface CafeRow {
    id: string
    name: string
    slug: string
    description: string | null
    thumbnail: string | null
    gallery: string[] | null
    address_display: string
    area: string | null
    city_municipality: string
    province: string
    region: string
    lat: number | null
    lng: number | null
    price_level: string | null
    coffee_style: string | null
    roaster: string | null
    brew_methods: string[] | null
    specialty: string[] | null
    milk_options: string[] | null
    tags: string[] | null
    operating_hours: unknown
    socials: unknown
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
    is_hidden_gem: boolean | null
    finding_hint: string | null
    is_chain: boolean | null
    is_halal_certified: boolean | null
    is_mall_cafe: boolean | null
    mall_verification_status: string | null
    is_test: boolean | null
    straw_type: string | null
    straw_type_other: string | null
    badge_stamp_url: string | null
    owner_ids: string[] | null
    contributor_id: string | null
    featured_until: Date | string | null
    created_at: Date | string | null
    updated_at: Date | string | null
    average_rating: number | string | null
    total_reviews: number | string | null
}

const CAFE_COLUMNS = `
    c.id, c.name, c.slug, c.description, c.thumbnail, c.gallery,
    c.address_display, c.area, c.city_municipality, c.province, c.region,
    c.lat, c.lng, c.price_level, c.coffee_style, c.roaster,
    c.brew_methods, c.specialty, c.milk_options, c.tags,
    c.operating_hours, c.socials, c.phone, c.email, c.website_url,
    c.payment_methods, c.has_wifi, c.has_smoking, c.has_sockets,
    c.has_aircon, c.has_parking, c.has_outdoor_seating,
    c.has_indoor_seating, c.has_restroom, c.has_bidet, c.has_non_dairy,
    c.has_decaf, c.is_pet_friendly, c.is_work_friendly, c.serves_food,
    c.is_active, c.is_published, c.is_verified, c.is_claimed,
    c.is_hidden_gem, c.finding_hint, c.is_chain, c.is_halal_certified,
    c.is_mall_cafe, c.mall_verification_status, c.is_test,
    c.straw_type, c.straw_type_other, c.badge_stamp_url,
    c.owner_ids, c.contributor_id, c.featured_until, c.created_at, c.updated_at,
    cafe_rating_stats.average_rating, cafe_rating_stats.total_reviews
`

async function loadCafeBySlug(slug: string): Promise<CafeRow | null> {
    const rows = await queryRows<CafeRow>(
        `SELECT ${CAFE_COLUMNS}
           FROM cafes c
           LEFT JOIN cafe_rating_stats ON cafe_rating_stats.cafe_id = c.id
          WHERE c.slug = $1
          LIMIT 1`,
        [slug],
    )
    return rows[0] ?? null
}

async function loadCafeById(id: string): Promise<CafeRow | null> {
    const rows = await queryRows<CafeRow>(
        `SELECT ${CAFE_COLUMNS}
           FROM cafes c
           LEFT JOIN cafe_rating_stats ON cafe_rating_stats.cafe_id = c.id
          WHERE c.id = $1
          LIMIT 1`,
        [id],
    )
    return rows[0] ?? null
}

async function loadStory(cafeId: string): Promise<{ content: string } | null> {
    const rows = await queryRows<{ content: string }>(
        `SELECT content FROM cafe_stories WHERE cafe_id = $1 LIMIT 1`,
        [cafeId],
    )
    const row = rows[0]
    return row ? { content: row.content } : null
}

function iso(value: Date | string | null | undefined): string | null {
    if (value === null || value === undefined) return null
    if (value instanceof Date) return value.toISOString()
    const parsed = new Date(value)
    return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString()
}

function numberOrNull(value: number | string | null | undefined): number | null {
    if (value === null || value === undefined) return null
    const parsed = typeof value === "number" ? value : Number(value)
    return Number.isFinite(parsed) ? parsed : null
}

function serializeManagedCafe(
    row: CafeRow,
    story: { content: string } | null,
) {
    return {
        id: row.id,
        name: row.name,
        slug: row.slug,
        description: row.description,
        thumbnail: row.thumbnail ?? "placeholder",
        gallery: row.gallery,
        address_display: row.address_display,
        area: row.area,
        city_municipality: row.city_municipality,
        province: row.province,
        region: row.region,
        lat: row.lat === null || row.lat === undefined ? null : Number(row.lat),
        lng: row.lng === null || row.lng === undefined ? null : Number(row.lng),
        price_level: row.price_level,
        coffee_style: row.coffee_style,
        roaster: row.roaster,
        brew_methods: row.brew_methods,
        specialty: row.specialty,
        milk_options: row.milk_options,
        tags: row.tags,
        operating_hours: row.operating_hours,
        socials: row.socials,
        phone: row.phone,
        email: row.email,
        website_url: row.website_url,
        payment_methods: row.payment_methods,
        has_wifi: row.has_wifi,
        has_smoking: row.has_smoking,
        has_sockets: row.has_sockets,
        has_aircon: row.has_aircon,
        has_parking: row.has_parking,
        has_outdoor_seating: row.has_outdoor_seating,
        has_indoor_seating: row.has_indoor_seating,
        has_restroom: row.has_restroom,
        has_bidet: row.has_bidet,
        has_non_dairy: row.has_non_dairy,
        has_decaf: row.has_decaf,
        is_pet_friendly: row.is_pet_friendly,
        is_work_friendly: row.is_work_friendly,
        serves_food: row.serves_food,
        is_active: row.is_active,
        is_published: row.is_published,
        is_verified: row.is_verified,
        is_claimed: row.is_claimed,
        is_hidden_gem: row.is_hidden_gem ?? false,
        finding_hint: row.finding_hint,
        is_chain: row.is_chain ?? false,
        is_halal_certified: row.is_halal_certified ?? false,
        is_mall_cafe: row.is_mall_cafe ?? false,
        mall_verification_status: row.mall_verification_status,
        is_test: row.is_test ?? false,
        straw_type: row.straw_type ?? "",
        straw_type_other: row.straw_type_other ?? "",
        badge_stamp_url: row.badge_stamp_url,
        owner_ids: row.owner_ids,
        contributor_id: row.contributor_id,
        featured_until: iso(row.featured_until),
        created_at: iso(row.created_at),
        updated_at: iso(row.updated_at),
        average_rating: numberOrNull(row.average_rating),
        total_reviews: numberOrNull(row.total_reviews) ?? 0,
        story,
    }
}

function requireViewer(context: unknown): Viewer {
    const viewer = (context as { viewer?: Viewer | null }).viewer ?? null
    if (!viewer) throw new ApiError("unauthenticated")
    return viewer
}

function recordOf(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {}
    return value as Record<string, unknown>
}

function pick(record: Record<string, unknown>, keys: string[]): unknown {
    for (const key of keys) {
        if (record[key] !== undefined) return record[key]
    }
    return undefined
}

function hasKey(record: Record<string, unknown>, keys: string[]): boolean {
    return keys.some((key) => record[key] !== undefined)
}

function assertCafeRowAccess(viewer: Viewer, cafe: CafeRow): void {
    const owners = cafe.owner_ids ?? []
    if (owners.includes(viewer.id)) return
    if (
        isStaffRole(viewer.role) &&
        viewer.role === "moderator" &&
        !canAccessRegion(viewer, cafe.region)
    ) {
        throw new ApiError("not_found")
    }
    assertOwnership(viewer, { kind: "cafe", ownerIds: owners })
}

async function requireCafeAccess(
    context: unknown,
): Promise<{ viewer: Viewer; cafe: CafeRow }> {
    const viewer = requireViewer(context)
    const params = recordOf((context as { params?: unknown }).params)
    const slug = typeof params.slug === "string" ? params.slug : ""
    if (!slug) throw new ApiError("not_found")
    const cafe = await loadCafeBySlug(slug)
    if (!cafe) throw new ApiError("not_found")
    assertCafeRowAccess(viewer, cafe)
    return { viewer, cafe }
}

const FIELD_COLUMNS: Record<string, string> = {
    name: "name",
    description: "description",
    address_display: "address_display",
    area: "area",
    region: "region",
    province: "province",
    city_municipality: "city_municipality",
    lat: "lat",
    lng: "lng",
    has_wifi: "has_wifi",
    has_smoking: "has_smoking",
    has_sockets: "has_sockets",
    has_parking: "has_parking",
    has_aircon: "has_aircon",
    is_pet_friendly: "is_pet_friendly",
    has_outdoor_seating: "has_outdoor_seating",
    has_indoor_seating: "has_indoor_seating",
    has_restroom: "has_restroom",
    has_bidet: "has_bidet",
    has_non_dairy: "has_non_dairy",
    has_decaf: "has_decaf",
    milk_options: "milk_options",
    serves_food: "serves_food",
    is_work_friendly: "is_work_friendly",
    price_level: "price_level",
    payment_methods: "payment_methods",
    specialty: "specialty",
    tags: "tags",
    brew_methods: "brew_methods",
    roaster: "roaster",
    operating_hours: "operating_hours",
    website_url: "website_url",
    phone: "phone",
    email: "email",
    socials: "socials",
    is_hidden_gem: "is_hidden_gem",
    finding_hint: "finding_hint",
    thumbnail: "thumbnail",
    gallery: "gallery",
    badge_stamp_url: "badge_stamp_url",
    is_halal_certified: "is_halal_certified",
    straw_type: "straw_type",
    straw_type_other: "straw_type_other",
    slug: "slug",
    owner_ids: "owner_ids",
    is_verified: "is_verified",
    is_claimed: "is_claimed",
    is_published: "is_published",
    is_active: "is_active",
    is_test: "is_test",
    is_chain: "is_chain",
    is_mall_cafe: "is_mall_cafe",
    mall_verification_status: "mall_verification_status",
    featured_until: "featured_until",
    coffee_style: "coffee_style",
}

const STAFF_EXTRA_FIELDS = [
    "slug",
    "owner_ids",
    "is_verified",
    "is_claimed",
    "is_published",
    "is_active",
    "is_test",
    "is_chain",
    "is_mall_cafe",
    "mall_verification_status",
    "featured_until",
    "coffee_style",
    "has_decaf",
] as const

const FIELD_ALIASES: Record<string, string> = {
    addressDisplay: "address_display",
    cityMunicipality: "city_municipality",
    hasWifi: "has_wifi",
    hasSmoking: "has_smoking",
    hasSockets: "has_sockets",
    hasParking: "has_parking",
    hasAircon: "has_aircon",
    isPetFriendly: "is_pet_friendly",
    hasOutdoorSeating: "has_outdoor_seating",
    hasIndoorSeating: "has_indoor_seating",
    hasRestroom: "has_restroom",
    hasBidet: "has_bidet",
    hasNonDairy: "has_non_dairy",
    hasDecaf: "has_decaf",
    milkOptions: "milk_options",
    servesFood: "serves_food",
    isWorkFriendly: "is_work_friendly",
    priceLevel: "price_level",
    paymentMethods: "payment_methods",
    brewMethods: "brew_methods",
    operatingHours: "operating_hours",
    websiteUrl: "website_url",
    isHiddenGem: "is_hidden_gem",
    findingHint: "finding_hint",
    badgeStampUrl: "badge_stamp_url",
    isHalalCertified: "is_halal_certified",
    strawType: "straw_type",
    strawTypeOther: "straw_type_other",
    coffeeStyle: "coffee_style",
    ownerIds: "owner_ids",
    isVerified: "is_verified",
    isClaimed: "is_claimed",
    isPublished: "is_published",
    isActive: "is_active",
    isTest: "is_test",
    isChain: "is_chain",
    isMallCafe: "is_mall_cafe",
    mallVerificationStatus: "mall_verification_status",
    featuredUntil: "featured_until",
}

const BOOLEAN_FIELDS = new Set([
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
    "serves_food",
    "is_work_friendly",
    "is_hidden_gem",
    "is_halal_certified",
    "is_verified",
    "is_claimed",
    "is_published",
    "is_active",
    "is_test",
    "is_chain",
    "is_mall_cafe",
])

const STRING_ARRAY_FIELDS = new Set([
    "milk_options",
    "specialty",
    "tags",
    "brew_methods",
])

const NULLABLE_STRING_FIELDS = new Set([
    "description",
    "area",
    "roaster",
    "website_url",
    "phone",
    "email",
    "finding_hint",
    "thumbnail",
    "badge_stamp_url",
    "straw_type",
    "straw_type_other",
    "coffee_style",
    "mall_verification_status",
])

const REQUIRED_STRING_FIELDS = new Set([
    "name",
    "address_display",
    "region",
    "province",
    "city_municipality",
    "slug",
])

function isHttpUrl(value: string): boolean {
    try {
        const parsed = new URL(value)
        return parsed.protocol === "http:" || parsed.protocol === "https:"
    } catch {
        return false
    }
}

function validateFieldValue(field: string, value: unknown): unknown {
    if (BOOLEAN_FIELDS.has(field)) {
        if (typeof value !== "boolean") {
            failValidation(field, "Must be a boolean.")
        }
        return value
    }
    if (field === "lat" || field === "lng") {
        if (typeof value !== "number" || !Number.isFinite(value)) {
            failValidation(field, "Must be a number.")
        }
        if (field === "lat" && (value < -90 || value > 90)) {
            failValidation(field, "Must be between -90 and 90.")
        }
        if (field === "lng" && (value < -180 || value > 180)) {
            failValidation(field, "Must be between -180 and 180.")
        }
        return value
    }
    if (field === "price_level") {
        if (
            typeof value !== "string" ||
            !["budget", "mid", "premium", "luxury"].includes(value)
        ) {
            failValidation(field, "Must be budget, mid, premium or luxury.")
        }
        return value
    }
    if (field === "payment_methods") {
        if (value === null) return null
        if (typeof value !== "string") {
            failValidation(field, "Must be a string.")
        }
        return serializePaymentMethods(value)
    }
    if (field === "operating_hours" || field === "socials") {
        if (value === null) return "null"
        if (!Array.isArray(value)) {
            failValidation(field, "Must be an array of objects.")
        }
        return JSON.stringify(value)
    }
    if (STRING_ARRAY_FIELDS.has(field)) {
        if (value === null) return null
        if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) {
            failValidation(field, "Must be an array of strings.")
        }
        return value
    }
    if (field === "gallery") {
        if (value === null) return null
        if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) {
            failValidation(field, "Must be an array of image URLs.")
        }
        if (value.length > MAX_GALLERY) {
            failValidation(field, `At most ${MAX_GALLERY} gallery images are allowed.`)
        }
        for (const url of value) {
            if (!isHttpUrl(url) || url.length > 2048) {
                failValidation(field, "Gallery entries must be valid HTTP(S) URLs.")
            }
        }
        return value
    }
    if (field === "owner_ids") {
        if (value === null) return null
        if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) {
            failValidation(field, "Must be an array of user ids.")
        }
        if (value.some((entry) => !UUID_RE.test(entry))) {
            failValidation(field, "Must be an array of user ids.")
        }
        return value
    }
    if (field === "featured_until") {
        if (value === null || value === "") return null
        if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
            failValidation(field, "Must be an ISO date-time string or null.")
        }
        return new Date(value)
    }
    if (field === "thumbnail" || field === "badge_stamp_url") {
        if (value === null) return null
        if (typeof value !== "string" || value.length > 2048 || !isHttpUrl(value)) {
            failValidation(field, "Must be a valid HTTP(S) URL or null.")
        }
        return value
    }
    if (NULLABLE_STRING_FIELDS.has(field)) {
        if (value === null) return null
        if (typeof value !== "string" || value.length > 5000) {
            failValidation(field, "Must be a string or null.")
        }
        return value
    }
    if (REQUIRED_STRING_FIELDS.has(field)) {
        if (typeof value !== "string" || value.trim().length === 0) {
            failValidation(field, "Must be a non-empty string.")
        }
        return value
    }
    if (typeof value !== "string") {
        failValidation(field, "Must be a string.")
    }
    return value
}

function parsePatchFields(
    body: unknown,
    viewer: Viewer,
): Array<{ field: string; value: unknown }> {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
        failValidation("body", "An object of cafe fields is required.")
    }
    let record = body as Record<string, unknown>
    const wrapped = pick(record, ["updates", "changes", "fields"])
    if (wrapped && typeof wrapped === "object" && !Array.isArray(wrapped)) {
        record = wrapped as Record<string, unknown>
    }

    const staff = isStaffRole(viewer.role)
    const entries: Array<{ field: string; value: unknown }> = []
    const rejected: string[] = []
    for (const [rawKey, rawValue] of Object.entries(record)) {
        if (rawValue === undefined) continue
        let canonical: string | null = null
        if (isOwnerEditableField(rawKey)) {
            canonical = rawKey
        } else if (FIELD_ALIASES[rawKey] && isOwnerEditableField(FIELD_ALIASES[rawKey])) {
            canonical = FIELD_ALIASES[rawKey]
        } else if (staff) {
            if (
                (OWNER_EDITABLE_FIELDS as readonly string[]).includes(rawKey) ||
                (STAFF_EXTRA_FIELDS as readonly string[]).includes(rawKey)
            ) {
                canonical = rawKey
            } else if (
                FIELD_ALIASES[rawKey] &&
                ((OWNER_EDITABLE_FIELDS as readonly string[]).includes(FIELD_ALIASES[rawKey]) ||
                    (STAFF_EXTRA_FIELDS as readonly string[]).includes(FIELD_ALIASES[rawKey]))
            ) {
                canonical = FIELD_ALIASES[rawKey]
            }
        } else if (FIELD_ALIASES[rawKey]) {
            const aliased = FIELD_ALIASES[rawKey]
            if (
                (STAFF_EXTRA_FIELDS as readonly string[]).includes(aliased)
            ) {
                rejected.push(rawKey)
                continue
            }
        }
        if (!canonical) {
            rejected.push(rawKey)
            continue
        }
        const column = FIELD_COLUMNS[canonical]
        if (!column) {
            rejected.push(rawKey)
            continue
        }
        entries.push({ field: canonical, value: validateFieldValue(canonical, rawValue) })
    }
    if (rejected.length > 0) {
        failValidation(
            rejected[0]!,
            `Cannot update ${rejected.join(", ")}.`,
        )
    }
    if (entries.length === 0) {
        failValidation("body", "At least one editable field is required.")
    }
    return entries
}

function columnCast(column: string): string {
    if (column === "owner_ids") return "::uuid[]"
    if (
        column === "gallery" ||
        column === "milk_options" ||
        column === "specialty" ||
        column === "tags" ||
        column === "brew_methods"
    ) {
        return "::text[]"
    }
    if (column === "operating_hours" || column === "socials") return "::jsonb"
    if (column === "featured_until") return "::timestamptz"
    if (column === "price_level") return "::price_level"
    if (column === "coffee_style") return "::coffee_style"
    return ""
}

async function updateCafeFields(
    cafeId: string,
    entries: Array<{ field: string; value: unknown }>,
): Promise<void> {
    const sets: string[] = []
    const params: unknown[] = []
    for (const entry of entries) {
        const column = FIELD_COLUMNS[entry.field]
        if (!column) continue
        params.push(entry.value)
        sets.push(`${column} = $${params.length}${columnCast(column)}`)
    }
    if (sets.length === 0) {
        failValidation("body", "At least one editable field is required.")
    }
    params.push(cafeId)
    try {
        await queryRows(
            `UPDATE cafes SET ${sets.join(", ")}, updated_at = NOW() WHERE id = $${params.length}`,
            params,
        )
    } catch (error) {
        if (
            error &&
            typeof error === "object" &&
            "code" in error &&
            (error as { code?: string }).code === "23505"
        ) {
            throw new ApiError("conflict", {
                message: "A cafe with this value already exists.",
                details: { field: "slug" },
            })
        }
        throw error
    }
}

async function resolveCafePhotoUpload(
    uploadId: string,
    viewer: Viewer,
    field: string,
): Promise<MediaUploadRow> {
    if (!UUID_RE.test(uploadId)) {
        failValidation(field, "Upload ids must be UUIDs.")
    }
    const row = await getMediaUpload(uploadId)
    if (
        !row ||
        (row.userId !== viewer.id && !isStaffRole(viewer.role)) ||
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
    return row
}

function pathFromStoredUrl(url: string, bucket: StorageBucket): string | null {
    if (!isHttpUrl(url)) return null
    try {
        const parsed = new URL(url)
        const marker = `/${bucket}/`
        const index = parsed.pathname.indexOf(marker)
        if (index === -1) return null
        const path = decodeURIComponent(parsed.pathname.slice(index + marker.length))
        return path.length > 0 ? path : null
    } catch {
        return null
    }
}

async function objectPathForStoredUrl(
    url: string,
    bucket: StorageBucket,
): Promise<string | null> {
    const rows = await queryRows<{ object_path: string }>(
        `SELECT object_path FROM media_uploads
          WHERE bucket = $1 AND public_url = $2
          LIMIT 1`,
        [bucket, url],
    )
    if (rows[0]?.object_path) return rows[0].object_path
    return pathFromStoredUrl(url, bucket)
}

function parseUploadIdValue(
    value: unknown,
    field: string,
): string {
    if (typeof value !== "string" || value.trim().length === 0) {
        failValidation(field, "An image upload identifier is required.")
    }
    const trimmed = value.trim()
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) || trimmed.includes("://")) {
        failValidation(field, "Image deletion takes an upload identifier, not a URL.")
    }
    if (!UUID_RE.test(trimmed)) {
        failValidation(field, "Image upload identifier must be a UUID.")
    }
    return trimmed
}

async function resolveImagePatch(
    context: unknown,
    body: unknown,
    viewer: Viewer,
    cafe: CafeRow,
): Promise<{ thumbnail?: string | null; gallery?: string[] }> {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
        failValidation("body", "An object with thumbnail or gallery is required.")
    }
    const record = recordOf(body)
    const wrapper = pick(record, ["images", "patch"])
    const source =
        wrapper && typeof wrapper === "object" && !Array.isArray(wrapper)
            ? (wrapper as Record<string, unknown>)
            : record

    const patch: { thumbnail?: string | null; gallery?: string[] } = {}
    const thumbnailIdKeys = ["thumbnail_upload_id", "thumbnailUploadId", "cover_upload_id"]
    const thumbnailUrlKeys = ["thumbnail", "thumbnail_url", "thumbnailUrl"]
    if (hasKey(source, thumbnailIdKeys)) {
        const value = pick(source, thumbnailIdKeys)
        if (value === null) {
            patch.thumbnail = null
        } else {
            const upload = await resolveCafePhotoUpload(
                typeof value === "string" ? value : "",
                viewer,
                "thumbnail_upload_id",
            )
            patch.thumbnail = upload.publicUrl!
        }
    } else if (hasKey(source, thumbnailUrlKeys)) {
        const value = pick(source, thumbnailUrlKeys)
        if (value === null) {
            patch.thumbnail = null
        } else if (typeof value !== "string" || value.length > 2048) {
            failValidation("thumbnail", "Thumbnail must be a valid HTTP(S) URL or null.")
        } else if (!isHttpUrl(value) && UUID_RE.test(value)) {
            const upload = await resolveCafePhotoUpload(
                value,
                viewer,
                "thumbnail",
            )
            patch.thumbnail = upload.publicUrl!
        } else if (!isHttpUrl(value)) {
            failValidation("thumbnail", "Thumbnail must be a valid HTTP(S) URL or null.")
        } else {
            patch.thumbnail = value
        }
    }

    const galleryIdKeys = ["gallery_upload_ids", "galleryUploadIds", "gallery_ids"]
    const galleryUrlKeys = ["gallery", "gallery_urls", "galleryUrls"]
    if (hasKey(source, galleryIdKeys)) {
        const value = pick(source, galleryIdKeys)
        if (value === null) {
            patch.gallery = null as unknown as string[]
        } else if (!Array.isArray(value)) {
            failValidation("gallery_upload_ids", "Must be an array of upload ids.")
        } else {
            if (value.length > MAX_GALLERY) {
                failValidation("gallery_upload_ids", `At most ${MAX_GALLERY} gallery images are allowed.`)
            }
            const urls: string[] = []
            for (const entry of value) {
                const upload = await resolveCafePhotoUpload(
                    typeof entry === "string" ? entry : "",
                    viewer,
                    "gallery_upload_ids",
                )
                urls.push(upload.publicUrl!)
            }
            patch.gallery = urls
        }
    } else if (hasKey(source, galleryUrlKeys)) {
        const value = pick(source, galleryUrlKeys)
        if (value === null) {
            patch.gallery = null as unknown as string[]
        } else if (
            !Array.isArray(value) ||
            value.some((entry) => typeof entry !== "string" || entry.length > 2048)
        ) {
            failValidation("gallery", "Gallery must be an array of valid HTTP(S) URLs.")
        } else {
            if (value.length > MAX_GALLERY) {
                failValidation("gallery", `At most ${MAX_GALLERY} gallery images are allowed.`)
            }
            const urls: string[] = []
            for (const entry of value as string[]) {
                if (isHttpUrl(entry)) {
                    urls.push(entry)
                } else if (UUID_RE.test(entry)) {
                    const upload = await resolveCafePhotoUpload(
                        entry,
                        viewer,
                        "gallery",
                    )
                    urls.push(upload.publicUrl!)
                } else {
                    failValidation("gallery", "Gallery entries must be valid HTTP(S) URLs.")
                }
            }
            patch.gallery = urls
        }
    }

    if (patch.thumbnail === undefined && patch.gallery === undefined) {
        failValidation("body", "Provide thumbnail or gallery to update.")
    }
    return patch
}

function parseImageIdentifier(context: unknown): { field: string; id: string } {
    const record = recordOf(context)
    const body = recordOf(record.body)
    const query = recordOf(record.query)
    const params = recordOf(record.params)
    const keys = [
        "image_upload_id",
        "imageUploadId",
        "upload_id",
        "uploadId",
        "image_id",
        "imageId",
        "media_upload_id",
        "mediaUploadId",
        "image",
        "id",
    ]
    const sources: Array<Record<string, unknown>> = [body, query]
    if (typeof params.imageId === "string" && params.imageId.length > 0) {
        return { field: "imageId", id: parseUploadIdValue(params.imageId, "imageId") }
    }
    for (const source of sources) {
        for (const key of keys) {
            if (source[key] !== undefined) {
                if (source[key] === null) continue
                return { field: key, id: parseUploadIdValue(source[key], key) }
            }
        }
    }
    // A bare URL supplied under a URL-shaped key is refused with the same
    // validation error as a URL supplied as the identifier.
    for (const source of sources) {
        for (const key of ["url", "image_url", "imageUrl", "path"]) {
            if (typeof source[key] === "string") {
                failValidation(key, "Image deletion resolves the key from an upload identifier; URLs are refused.")
            }
        }
    }
    failValidation("image_upload_id", "An image upload identifier is required.")
}

async function deleteCafeImage(
    context: unknown,
    storage: () => Promise<MediaObjectStorage>,
) {
    const { viewer, cafe } = await requireCafeAccess(context)
    const { field, id } = parseImageIdentifier(context)
    const upload = await getMediaUpload(id)
    if (!upload) throw new ApiError("not_found")

    const imageUrl = upload.publicUrl
    const cafeImages: string[] = []
    if (cafe.thumbnail) cafeImages.push(cafe.thumbnail)
    if (cafe.gallery) cafeImages.push(...cafe.gallery)
    if (
        !imageUrl ||
        upload.bucket !== STORAGE_BUCKETS.CAFES ||
        !cafeImages.includes(imageUrl)
    ) {
        throw new ApiError("forbidden", {
            message: "Image does not belong to this cafe.",
            details: { field },
        })
    }

    const nextThumbnail = cafe.thumbnail === imageUrl ? null : cafe.thumbnail
    const nextGallery = (cafe.gallery ?? []).filter((url) => url !== imageUrl)
    await queryRows(
        `UPDATE cafes
            SET thumbnail = $1, gallery = $2::text[], updated_at = NOW()
          WHERE id = $3`,
        [nextThumbnail, nextGallery, cafe.id],
    )

    try {
        const store = await storage()
        const deleted = await store.delete(STORAGE_BUCKETS.CAFES, [upload.objectPath])
        if (!deleted.success) {
            console.warn(
                "[cafe-owner] cafe image row cleared but storage delete failed:",
                deleted.error,
            )
        }
    } catch (error) {
        console.warn(
            "[cafe-owner] cafe image row cleared but storage delete failed:",
            error instanceof Error ? error.message : String(error),
        )
    }

    await writeAudit({
        userId: viewer.id,
        action: "delete",
        entityType: "cafe",
        entityId: cafe.id,
        before: { thumbnail: cafe.thumbnail, gallery: cafe.gallery },
        after: { thumbnail: nextThumbnail, gallery: nextGallery },
        metadata: {
            image_upload_id: upload.id,
            image_url: imageUrl,
            object_path: upload.objectPath,
            reason: "Cafe image deleted by owner or staff",
        },
    })

    return {
        success: true,
        deleted: true,
        image_id: upload.id,
        upload_id: upload.id,
        thumbnail: nextThumbnail,
        gallery: nextGallery,
    }
}

async function resolveBadgeStampUrl(
    context: unknown,
    viewer: Viewer,
    storage: () => Promise<MediaObjectStorage>,
): Promise<string | null> {
    const record = recordOf((context as { body?: unknown }).body)
    const wrapper = pick(record, ["badge_stamp", "badgeStamp"])
    const source =
        wrapper && typeof wrapper === "object" && !Array.isArray(wrapper)
            ? (wrapper as Record<string, unknown>)
            : record
    const idKeys = [
        "image_upload_id",
        "imageUploadId",
        "upload_id",
        "uploadId",
        "badge_stamp_upload_id",
        "badgeStampUploadId",
        "media_upload_id",
        "mediaUploadId",
        "id",
    ]
    const urlKeys = [
        "badge_stamp_url",
        "badgeStampUrl",
        "image_url",
        "imageUrl",
        "url",
    ]
    const imageValue = source.image
    if (hasKey(source, idKeys)) {
        const value = pick(source, idKeys)
        if (value === null) return null
        if (typeof value !== "string" || value.trim().length === 0) {
            failValidation("image_upload_id", "A badge stamp upload id is required.")
        }
        const trimmed = value.trim()
        if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
            failValidation("image_upload_id", "Badge stamp deletion takes an upload identifier, not a URL.")
        }
        if (!UUID_RE.test(trimmed)) {
            failValidation("image_upload_id", "Badge stamp upload ids must be UUIDs.")
        }
        const upload = await getMediaUpload(trimmed)
        if (
            !upload ||
            (upload.userId !== viewer.id && !isStaffRole(viewer.role)) ||
            upload.status !== "ready" ||
            upload.bucket !== STORAGE_BUCKETS.BADGES
        ) {
            failValidation(
                "image_upload_id",
                "The badge stamp must be a completed badges upload belonging to the caller.",
            )
        }
        if (upload.publicUrl) return upload.publicUrl
        const store = await storage()
        return store.getPublicUrl(STORAGE_BUCKETS.BADGES, upload.objectPath)
    }
    if (hasKey(source, urlKeys)) {
        const value = pick(source, urlKeys)
        if (value === null) return null
        if (typeof value !== "string" || value.length > 2048 || !isHttpUrl(value)) {
            failValidation("badge_stamp_url", "Badge stamp must be a valid HTTP(S) URL or null.")
        }
        return value
    }
    if (typeof imageValue === "string" && imageValue.trim().length > 0) {
        const trimmed = imageValue.trim()
        if (isHttpUrl(trimmed)) return trimmed
        if (UUID_RE.test(trimmed)) {
            const upload = await getMediaUpload(trimmed)
            if (
                !upload ||
                (upload.userId !== viewer.id && !isStaffRole(viewer.role)) ||
                upload.status !== "ready" ||
                upload.bucket !== STORAGE_BUCKETS.BADGES
            ) {
                failValidation(
                    "image",
                    "The badge stamp must be a completed badges upload belonging to the caller.",
                )
            }
            if (upload.publicUrl) return upload.publicUrl
            const store = await storage()
            return store.getPublicUrl(STORAGE_BUCKETS.BADGES, upload.objectPath)
        }
    }
    failValidation(
        "image_upload_id",
        "Provide a completed badge stamp upload identifier or URL.",
    )
}

function parseStoryContent(body: unknown): string | null {
    let value: unknown = body
    if (body && typeof body === "object" && !Array.isArray(body)) {
        const record = body as Record<string, unknown>
        if ("content" in record) {
            value = record.content
        } else if ("story" in record) {
            const story = record.story
            if (story && typeof story === "object" && !Array.isArray(story)) {
                value = (story as Record<string, unknown>).content
            } else {
                value = story
            }
        } else {
            failValidation("content", "A story content string is required.")
        }
    }
    if (value === null) return null
    if (typeof value !== "string") {
        failValidation("content", "Story content must be a string or null.")
    }
    if (value.trim().length === 0) return null
    return value
}

interface MenuItemRow {
    id: string
    cafe_id: string
    name: string
    description: string | null
    category: string
    price: number | string
    image_url: string | null
    is_available: boolean | null
    is_signature: boolean | null
    is_showcased: boolean | null
    is_food: boolean | null
    is_hot: boolean | null
    is_cold: boolean | null
    calories: number | null
    is_vegan: boolean | null
    is_vegetarian: boolean | null
    allergens: string[] | null
    size_options: unknown
    last_updated_by: string | null
    community_submitted: boolean | null
    sort_order: number | null
    created_at: Date | string | null
    updated_at: Date | string | null
}

const MENU_ITEM_COLUMNS = `
    id, cafe_id, name, description, category, price, image_url,
    is_available, is_signature, is_showcased, is_food, is_hot, is_cold,
    calories, is_vegan, is_vegetarian, allergens, size_options,
    last_updated_by, community_submitted, sort_order, created_at, updated_at
`

const MENU_ITEM_FIELDS = new Set([
    "name",
    "description",
    "category",
    "price",
    "image_url",
    "is_available",
    "is_signature",
    "is_showcased",
    "is_food",
    "is_hot",
    "is_cold",
    "calories",
    "is_vegan",
    "is_vegetarian",
    "allergens",
    "size_options",
])

const MENU_ITEM_ALIASES: Record<string, string> = {
    imageUrl: "image_url",
    isAvailable: "is_available",
    isSignature: "is_signature",
    isShowcased: "is_showcased",
    isFood: "is_food",
    isHot: "is_hot",
    isCold: "is_cold",
    isVegan: "is_vegan",
    isVegetarian: "is_vegetarian",
    sizeOptions: "size_options",
}

const MENU_BOOLEAN_FIELDS = new Set([
    "is_available",
    "is_signature",
    "is_showcased",
    "is_food",
    "is_hot",
    "is_cold",
    "is_vegan",
    "is_vegetarian",
])

function validateMenuItemValue(field: string, value: unknown): unknown {
    if (MENU_BOOLEAN_FIELDS.has(field)) {
        if (typeof value !== "boolean") {
            failValidation(field, "Must be a boolean.")
        }
        return value
    }
    if (field === "name" || field === "category") {
        if (typeof value !== "string" || value.trim().length === 0) {
            failValidation(field, "Must be a non-empty string.")
        }
        if (value.length > 200) {
            failValidation(field, "Must be at most 200 characters.")
        }
        return value.trim()
    }
    if (field === "description") {
        if (value === null) return null
        if (typeof value !== "string" || value.length > 5000) {
            failValidation(field, "Must be a string of at most 5000 characters or null.")
        }
        return value
    }
    if (field === "price") {
        const parsed =
            typeof value === "number"
                ? value
                : typeof value === "string" && value.trim() !== ""
                  ? Number(value)
                  : Number.NaN
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1_000_000) {
            failValidation(field, "Must be a non-negative number.")
        }
        return parsed
    }
    if (field === "image_url") {
        if (value === null) return null
        if (typeof value !== "string" || value.length > 2048 || !isHttpUrl(value)) {
            failValidation(field, "Must be a valid HTTP(S) URL or null.")
        }
        return value
    }
    if (field === "calories") {
        if (value === null) return null
        const parsed =
            typeof value === "number"
                ? value
                : typeof value === "string" && value.trim() !== ""
                  ? Number(value)
                  : Number.NaN
        if (!Number.isFinite(parsed) || parsed < 0 || !Number.isInteger(parsed)) {
            failValidation(field, "Must be a non-negative integer or null.")
        }
        return parsed
    }
    if (field === "allergens") {
        if (value === null) return null
        if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) {
            failValidation(field, "Must be an array of allergen tokens or null.")
        }
        const normalized = normalizeAllergens(value as string[])
        return normalized.length > 0 ? normalized : null
    }
    if (field === "size_options") {
        if (value === null) return null
        if (!Array.isArray(value)) {
            failValidation(field, "Must be an array of size options or null.")
        }
        const normalized = normalizeSizeOptions(value)
        return normalized.length > 0 ? normalized : null
    }
    return value
}

function parseMenuItemInput(
    body: unknown,
    mode: "create" | "update",
): Record<string, unknown> {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
        failValidation("body", "An object of menu item fields is required.")
    }
    const fields: Record<string, unknown> = {}
    for (const [rawKey, rawValue] of Object.entries(body as Record<string, unknown>)) {
        if (rawValue === undefined) continue
        const key = MENU_ITEM_ALIASES[rawKey] ?? rawKey
        if (!MENU_ITEM_FIELDS.has(key)) {
            failValidation(rawKey, `Cannot set ${rawKey}.`)
        }
        fields[key] = validateMenuItemValue(key, rawValue)
    }
    if (mode === "create") {
        for (const required of ["name", "category", "price"]) {
            if (fields[required] === undefined) {
                failValidation(required, `A ${required} is required.`)
            }
        }
    } else if (Object.keys(fields).length === 0) {
        failValidation("body", "At least one menu item field is required.")
    }
    return fields
}

function serializeMenuItem(row: MenuItemRow) {
    return {
        id: row.id,
        cafe_id: row.cafe_id,
        name: row.name,
        description: row.description,
        category: row.category,
        price: Number(row.price),
        image_url: row.image_url,
        is_available: row.is_available ?? true,
        is_signature: row.is_signature ?? false,
        is_showcased: row.is_showcased ?? false,
        is_food: row.is_food ?? false,
        is_hot: row.is_hot ?? false,
        is_cold: row.is_cold ?? false,
        calories: row.calories === null || row.calories === undefined ? null : Number(row.calories),
        is_vegan: row.is_vegan ?? false,
        is_vegetarian: row.is_vegetarian ?? false,
        allergens: row.allergens ?? null,
        size_options: row.size_options ?? null,
        last_updated_by: row.last_updated_by ?? null,
        community_submitted: row.community_submitted ?? false,
        sort_order: row.sort_order ?? 0,
        created_at: iso(row.created_at),
        updated_at: iso(row.updated_at),
    }
}

async function loadMenuItemById(id: string): Promise<MenuItemRow | null> {
    if (!UUID_RE.test(id)) return null
    const rows = await queryRows<MenuItemRow>(
        `SELECT ${MENU_ITEM_COLUMNS} FROM cafe_menu_items WHERE id = $1 LIMIT 1`,
        [id],
    )
    return rows[0] ?? null
}

async function insertMenuItem(
    cafeId: string,
    fields: Record<string, unknown>,
    viewerId: string,
): Promise<MenuItemRow> {
    if (fields.is_showcased === true) {
        await queryRows(
            `UPDATE cafe_menu_items
                SET is_showcased = false, updated_at = NOW()
              WHERE cafe_id = $1 AND is_showcased = true`,
            [cafeId],
        )
    }
    const sortRows = await queryRows<{ next: number | string }>(
        `SELECT COALESCE(MAX(sort_order), -1) + 1 AS next
           FROM cafe_menu_items WHERE cafe_id = $1`,
        [cafeId],
    )
    const sortOrder = Number(sortRows[0]?.next ?? 0)
    const allergens = (fields.allergens as string[] | null | undefined) ?? null
    const sizeOptions = (fields.size_options as unknown[] | null | undefined) ?? null
    const rows = await queryRows<MenuItemRow>(
        `INSERT INTO cafe_menu_items
            (cafe_id, name, description, category, price, image_url,
             is_available, is_signature, is_showcased, is_food, is_hot, is_cold,
             calories, is_vegan, is_vegetarian, allergens, size_options,
             last_updated_by, community_submitted, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
                 $16::text[], $17::jsonb, $18, true, $19)
         RETURNING ${MENU_ITEM_COLUMNS}`,
        [
            cafeId,
            fields.name,
            fields.description ?? null,
            fields.category,
            fields.price,
            fields.image_url ?? null,
            fields.is_available ?? true,
            fields.is_signature ?? false,
            fields.is_showcased ?? false,
            fields.is_food ?? false,
            fields.is_hot ?? false,
            fields.is_cold ?? false,
            fields.calories ?? null,
            fields.is_vegan ?? false,
            fields.is_vegetarian ?? false,
            allergens,
            sizeOptions === null ? null : JSON.stringify(sizeOptions),
            viewerId,
            sortOrder,
        ],
    )
    return rows[0]!
}

async function updateMenuItemRow(
    item: MenuItemRow,
    fields: Record<string, unknown>,
    viewerId: string,
): Promise<MenuItemRow> {
    if (fields.is_showcased === true) {
        await queryRows(
            `UPDATE cafe_menu_items
                SET is_showcased = false, updated_at = NOW()
              WHERE cafe_id = $1 AND id <> $2 AND is_showcased = true`,
            [item.cafe_id, item.id],
        )
    }
    const sets: string[] = []
    const params: unknown[] = []
    for (const [field, value] of Object.entries(fields)) {
        if (field === "allergens") {
            params.push(value ?? null)
            sets.push(`allergens = $${params.length}::text[]`)
        } else if (field === "size_options") {
            params.push(value === null || value === undefined ? null : JSON.stringify(value))
            sets.push(`size_options = $${params.length}::jsonb`)
        } else {
            params.push(value ?? null)
            sets.push(`${field} = $${params.length}`)
        }
    }
    params.push(viewerId)
    sets.push(`last_updated_by = $${params.length}`)
    sets.push("community_submitted = true")
    sets.push("updated_at = NOW()")
    params.push(item.id)
    const rows = await queryRows<MenuItemRow>(
        `UPDATE cafe_menu_items
            SET ${sets.join(", ")}
          WHERE id = $${params.length}
          RETURNING ${MENU_ITEM_COLUMNS}`,
        params,
    )
    return rows[0]!
}

async function requireMenuItemAccess(
    context: unknown,
): Promise<{ viewer: Viewer; item: MenuItemRow; cafe: CafeRow }> {
    const viewer = requireViewer(context)
    const params = recordOf((context as { params?: unknown }).params)
    const id = typeof params.id === "string" ? params.id : ""
    const item = await loadMenuItemById(id)
    if (!item) throw new ApiError("not_found")
    const cafe = await loadCafeById(item.cafe_id)
    if (!cafe) throw new ApiError("not_found")
    assertCafeRowAccess(viewer, cafe)
    return { viewer, item, cafe }
}

interface OwnerResponseRow {
    id: string
    review_id: string
    owner_id: string
    response: string
    is_edited: boolean | null
    created_at: Date | string | null
    updated_at: Date | string | null
}

interface ManagedReviewRow {
    id: string
    rating: number
    comment: string
    created_at: Date | string | null
    is_pinned_by_owner: boolean | null
    pinned_at: Date | string | null
    author_id: string | null
    author_username: string | null
    author_display_name: string | null
    author_avatar_url: string | null
    author_is_supporter: boolean | null
    author_supporter_expires_at: Date | null
}

function serializeOwnerResponse(row: OwnerResponseRow) {
    return {
        id: row.id,
        review_id: row.review_id,
        owner_id: row.owner_id,
        response: row.response,
        is_edited: row.is_edited ?? false,
        created_at: iso(row.created_at),
        updated_at: iso(row.updated_at),
    }
}

async function loadOwnerResponseRow(reviewId: string): Promise<OwnerResponseRow | null> {
    const rows = await queryRows<OwnerResponseRow>(
        `SELECT id, review_id, owner_id, response, is_edited, created_at, updated_at
           FROM owner_review_responses WHERE review_id = $1 LIMIT 1`,
        [reviewId],
    )
    return rows[0] ?? null
}

async function requireReviewAccess(
    context: unknown,
): Promise<{ viewer: Viewer; reviewId: string; cafe: CafeRow }> {
    const viewer = requireViewer(context)
    const params = recordOf((context as { params?: unknown }).params)
    const id = typeof params.id === "string" ? params.id : ""
    if (!UUID_RE.test(id)) throw new ApiError("not_found")
    const rows = await queryRows<{ id: string; cafe_id: string }>(
        "SELECT id, cafe_id FROM reviews WHERE id = $1 LIMIT 1",
        [id],
    )
    const review = rows[0]
    if (!review) throw new ApiError("not_found")
    const cafe = await loadCafeById(review.cafe_id)
    if (!cafe) throw new ApiError("not_found")
    assertCafeRowAccess(viewer, cafe)
    return { viewer, reviewId: review.id, cafe }
}

function parseAnalyticsDays(query: unknown): number {
    const raw = recordOf(query).days
    if (raw === undefined || raw === null || raw === "") return 30
    if (typeof raw !== "string" || !/^\d+$/.test(raw.trim())) {
        failValidation("days", "Days must be an integer between 1 and 3650.")
    }
    const days = Number(raw.trim())
    if (!Number.isInteger(days) || days < 1 || days > 3650) {
        failValidation("days", "Days must be an integer between 1 and 3650.")
    }
    return days
}

function parseExportDays(query: unknown): AnalyticsExportPeriod {
    const raw = recordOf(query).days
    if (raw === undefined || raw === null || raw === "") return 30
    if (typeof raw !== "string" || !/^\d+$/.test(raw.trim())) {
        failValidation("days", "Period must be 7, 30 or 90 days.")
    }
    const days = Number(raw.trim())
    if (!(ANALYTICS_EXPORT_PERIODS as readonly number[]).includes(days)) {
        failValidation("days", "Period must be 7, 30 or 90 days.")
    }
    return days as AnalyticsExportPeriod
}

async function loadReviewPinState(reviewId: string): Promise<{
    is_pinned_by_owner: boolean | null
    pinned_at: Date | string | null
} | null> {
    const rows = await queryRows<{
        is_pinned_by_owner: boolean | null
        pinned_at: Date | string | null
    }>(
        "SELECT is_pinned_by_owner, pinned_at FROM reviews WHERE id = $1 LIMIT 1",
        [reviewId],
    )
    return rows[0] ?? null
}

export interface CafeOwnerOptions {
    storage?: MediaObjectStorage
}

export function cafeOwnerPlugin(options: CafeOwnerOptions = {}) {
    let cachedStorage = options.storage
    async function storage(): Promise<MediaObjectStorage> {
        if (!cachedStorage) cachedStorage = await getDefaultMediaStorage()
        return cachedStorage
    }

    return new Elysia({ name: "grounds-cafe-owner" })
        .get(
            "/v1/me/cafes",
            async (context: any) => {
                const viewer = requireViewer(context)
                const rows = await queryRows<{
                    id: string
                    name: string
                    slug: string
                    thumbnail: string | null
                    city_municipality: string
                    province: string
                    region: string
                    is_verified: boolean | null
                    is_published: boolean | null
                    average_rating: number | string | null
                    total_reviews: number | string | null
                    pending_reviews: number | string | null
                }>(
                    `SELECT c.id, c.name, c.slug, c.thumbnail,
                            c.city_municipality, c.province, c.region,
                            c.is_verified, c.is_published,
                            cafe_rating_stats.average_rating,
                            cafe_rating_stats.total_reviews,
                            (SELECT count(*)::int
                               FROM reviews r
                              WHERE r.cafe_id = c.id
                                AND NOT EXISTS (
                                    SELECT 1 FROM owner_review_responses o
                                     WHERE o.review_id = r.id
                                )) AS pending_reviews
                       FROM cafes c
                       LEFT JOIN cafe_rating_stats ON cafe_rating_stats.cafe_id = c.id
                      WHERE c.owner_ids @> ARRAY[$1]::uuid[]
                      ORDER BY c.name ASC, c.id ASC`,
                    [viewer.id],
                )
                const data = rows.map((row) => ({
                    id: row.id,
                    name: row.name,
                    slug: row.slug,
                    thumbnail: row.thumbnail ?? "placeholder",
                    city_municipality: row.city_municipality,
                    province: row.province,
                    region: row.region,
                    is_verified: row.is_verified ?? false,
                    is_published: row.is_published ?? false,
                    average_rating: numberOrNull(row.average_rating),
                    total_reviews: numberOrNull(row.total_reviews) ?? 0,
                    pending_reviews: numberOrNull(row.pending_reviews) ?? 0,
                }))
                return {
                    data,
                    cafes: data,
                    total: data.length,
                    page: {
                        next_cursor: null,
                        has_more: false,
                        limit: Math.max(1, data.length),
                    },
                }
            },
            {
                response: { 200: ownedCafesResponseSchema },
                auth: "session",
                detail: {
                    tags: ["me"],
                    summary: "List the cafes the caller owns",
                },
            },
        )
        .get(
            "/v1/cafes/:slug/manage",
            async (context: any) => {
                const { cafe } = await requireCafeAccess(context)
                const story = await loadStory(cafe.id)
                const detail = serializeManagedCafe(cafe, story)
                return { ...detail, cafe: detail, data: detail }
            },
            {
                params: slugParamsSchema,
                response: { 200: manageResponseSchema },
                auth: "session",
                detail: {
                    tags: ["cafes"],
                    summary: "Read a cafe's full editable record as its owner or staff",
                },
            },
        )
        .patch(
            "/v1/cafes/:slug",
            async (context: any) => {
                const { viewer, cafe } = await requireCafeAccess(context)
                const entries = parsePatchFields(context.body, viewer)
                await updateCafeFields(cafe.id, entries)
                const updated = await loadCafeById(cafe.id)
                if (!updated) throw new ApiError("internal_error")
                const story = await loadStory(updated.id)
                const detail = serializeManagedCafe(updated, story)
                await writeAudit({
                    userId: viewer.id,
                    action: "update",
                    entityType: "cafe",
                    entityId: cafe.id,
                    before: { slug: cafe.slug },
                    after: Object.fromEntries(
                        entries.map((entry) => [entry.field, entry.value]),
                    ),
                    metadata: {
                        source: isStaffRole(viewer.role) ? "staff_edit" : "owner_edit",
                        changed_fields: entries.map((entry) => entry.field),
                    },
                    userAgent: context.request?.headers.get("user-agent") ?? null,
                })
                return {
                    ...detail,
                    success: true,
                    cafe: detail,
                    data: detail,
                    updated_fields: entries.map((entry) => entry.field),
                }
            },
            {
                params: slugParamsSchema,
                body: updateBodySchema,
                response: { 200: patchResponseSchema },
                auth: "session",
                detail: {
                    tags: ["cafes"],
                    summary:
                        "Update a cafe's editable fields as its owner (allowlisted) or staff",
                },
            } as any,
        )
        .put(
            "/v1/cafes/:slug/images",
            async (context: any) => {
                const { viewer, cafe } = await requireCafeAccess(context)
                const patch = await resolveImagePatch(
                    context,
                    context.body,
                    viewer,
                    cafe,
                )
                const nextThumbnail =
                    patch.thumbnail !== undefined ? patch.thumbnail : cafe.thumbnail
                const nextGallery =
                    patch.gallery !== undefined
                        ? patch.gallery
                        : (cafe.gallery ?? [])

                const sets: string[] = []
                const params: unknown[] = []
                if (patch.thumbnail !== undefined) {
                    params.push(patch.thumbnail)
                    sets.push(`thumbnail = $${params.length}`)
                }
                if (patch.gallery !== undefined) {
                    params.push(patch.gallery)
                    sets.push(`gallery = $${params.length}::text[]`)
                }
                params.push(cafe.id)
                await queryRows(
                    `UPDATE cafes SET ${sets.join(", ")}, updated_at = NOW() WHERE id = $${params.length}`,
                    params,
                )

                const kept = new Set<string>()
                if (nextThumbnail) kept.add(nextThumbnail)
                for (const url of nextGallery ?? []) kept.add(url)
                const previous: string[] = []
                if (cafe.thumbnail) previous.push(cafe.thumbnail)
                if (cafe.gallery) previous.push(...cafe.gallery)
                const removed = Array.from(
                    new Set(previous.filter((url) => !kept.has(url))),
                )
                if (removed.length > 0) {
                    const paths: string[] = []
                    for (const url of removed) {
                        const path = await objectPathForStoredUrl(
                            url,
                            STORAGE_BUCKETS.CAFES,
                        )
                        if (path) paths.push(path)
                    }
                    if (paths.length > 0) {
                        try {
                            const store = await storage()
                            const deleted = await store.delete(
                                STORAGE_BUCKETS.CAFES,
                                paths,
                            )
                            if (!deleted.success) {
                                console.warn(
                                    "[cafe-owner] images removed from row but not storage:",
                                    deleted.error,
                                )
                            }
                        } catch (error) {
                            console.warn(
                                "[cafe-owner] images removed from row but not storage:",
                                error instanceof Error ? error.message : String(error),
                            )
                        }
                    }
                }

                await writeAudit({
                    userId: viewer.id,
                    action: "update",
                    entityType: "cafe",
                    entityId: cafe.id,
                    before: {
                        thumbnail: cafe.thumbnail,
                        gallery: cafe.gallery,
                    },
                    after: { thumbnail: nextThumbnail, gallery: nextGallery },
                    metadata: { reason: "Cafe images updated by owner or staff" },
                    userAgent: context.request?.headers.get("user-agent") ?? null,
                })

                return {
                    success: true,
                    thumbnail: nextThumbnail,
                    gallery: nextGallery,
                    images: {
                        thumbnail: nextThumbnail,
                        gallery: nextGallery,
                    },
                }
            },
            {
                params: slugParamsSchema,
                body: t.Optional(t.Any()),
                response: { 200: imagesResponseSchema },
                auth: "session",
                detail: {
                    tags: ["cafes"],
                    summary: "Replace a cafe's cover and gallery images",
                },
            } as any,
        )
        .delete(
            "/v1/cafes/:slug/images",
            async (context: any) => deleteCafeImage(context, storage),
            {
                params: slugParamsSchema,
                query: identifierQuerySchema,
                body: identifierBodySchema,
                response: { 200: deleteImageResponseSchema },
                auth: "session",
                detail: {
                    tags: ["cafes"],
                    summary:
                        "Delete one cafe image by upload row identifier; URLs are refused",
                },
            } as any,
        )
        .delete(
            "/v1/cafes/:slug/images/:imageId",
            async (context: any) => deleteCafeImage(context, storage),
            {
                params: idParamsSchema,
                response: { 200: deleteImageResponseSchema },
                auth: "session",
                detail: {
                    tags: ["cafes"],
                    summary:
                        "Delete one cafe image by upload row identifier in the path",
                },
            } as any,
        )
        .put(
            "/v1/cafes/:slug/story",
            async (context: any) => {
                const { viewer, cafe } = await requireCafeAccess(context)
                const content = parseStoryContent(context.body)
                if (content === null) {
                    await queryRows(
                        "DELETE FROM cafe_stories WHERE cafe_id = $1",
                        [cafe.id],
                    )
                    await writeAudit({
                        userId: viewer.id,
                        action: "delete",
                        entityType: "cafe",
                        entityId: cafe.id,
                        before: await loadStory(cafe.id),
                        after: null,
                        metadata: { reason: "Cafe story removed by owner or staff" },
                    })
                    return { success: true, content: null, story: null }
                }
                const existing = await queryRows<{ id: string }>(
                    "SELECT id FROM cafe_stories WHERE cafe_id = $1 LIMIT 1",
                    [cafe.id],
                )
                if (existing[0]) {
                    await queryRows(
                        `UPDATE cafe_stories
                            SET content = $1, updated_at = NOW()
                          WHERE cafe_id = $2`,
                        [content, cafe.id],
                    )
                } else {
                    await queryRows(
                        `INSERT INTO cafe_stories (cafe_id, content)
                         VALUES ($1, $2)`,
                        [cafe.id, content],
                    )
                }
                await writeAudit({
                    userId: viewer.id,
                    action: existing[0] ? "update" : "create",
                    entityType: "cafe",
                    entityId: cafe.id,
                    before: existing[0] ? { storyExists: true } : null,
                    after: { contentLength: content.length },
                    metadata: {
                        reason: "Cafe story saved by owner or staff",
                    },
                })
                return {
                    success: true,
                    content,
                    story: { content },
                }
            },
            {
                params: slugParamsSchema,
                body: storyBodySchema,
                response: { 200: storyResponseSchema },
                auth: "session",
                detail: {
                    tags: ["cafes"],
                    summary: "Set or clear a cafe's story as its owner or staff",
                },
            } as any,
        )
        .delete(
            "/v1/cafes/:slug/story",
            async (context: any) => {
                const { viewer, cafe } = await requireCafeAccess(context)
                const before = await loadStory(cafe.id)
                const deleted = await queryRows(
                    "DELETE FROM cafe_stories WHERE cafe_id = $1 RETURNING id",
                    [cafe.id],
                )
                if (before) {
                    await writeAudit({
                        userId: viewer.id,
                        action: "delete",
                        entityType: "cafe",
                        entityId: cafe.id,
                        before,
                        after: null,
                        metadata: { reason: "Cafe story removed by owner or staff" },
                    })
                }
                return {
                    success: true,
                    deleted: deleted.length > 0,
                    content: null,
                    story: null,
                }
            },
            {
                params: slugParamsSchema,
                response: { 200: deleteStoryResponseSchema },
                auth: "session",
                detail: {
                    tags: ["cafes"],
                    summary: "Remove a cafe's story as its owner or staff",
                },
            } as any,
        )
        .put(
            "/v1/cafes/:slug/badge-stamp",
            async (context: any) => {
                const { viewer, cafe } = await requireCafeAccess(context)
                const url = await resolveBadgeStampUrl(context, viewer, storage)
                await queryRows(
                    "UPDATE cafes SET badge_stamp_url = $1, updated_at = NOW() WHERE id = $2",
                    [url, cafe.id],
                )
                await writeAudit({
                    userId: viewer.id,
                    action: "update",
                    entityType: "cafe",
                    entityId: cafe.id,
                    before: { badge_stamp_url: cafe.badge_stamp_url },
                    after: { badge_stamp_url: url },
                    metadata: {
                        reason: "Cafe badge stamp updated by owner or staff",
                    },
                })
                return {
                    success: true,
                    badge_stamp_url: url,
                    url,
                }
            },
            {
                params: slugParamsSchema,
                body: stampBodySchema,
                response: { 200: badgeStampResponseSchema },
                auth: "session",
                detail: {
                    tags: ["cafes"],
                    summary: "Set a cafe's badge stamp as its owner or staff",
                },
            } as any,
        )
        .delete(
            "/v1/cafes/:slug/badge-stamp",
            async (context: any) => {
                const { viewer, cafe } = await requireCafeAccess(context)
                const current = cafe.badge_stamp_url
                if (!current) {
                    return { success: true, deleted: false, badge_stamp_url: null }
                }
                const path = await objectPathForStoredUrl(
                    current,
                    STORAGE_BUCKETS.BADGES,
                )
                if (path) {
                    try {
                        const store = await storage()
                        const deleted = await store.delete(
                            STORAGE_BUCKETS.BADGES,
                            [path],
                        )
                        if (!deleted.success) {
                            console.warn(
                                "[cafe-owner] badge stamp row cleared but storage delete failed:",
                                deleted.error,
                            )
                        }
                    } catch (error) {
                        console.warn(
                            "[cafe-owner] badge stamp row cleared but storage delete failed:",
                            error instanceof Error ? error.message : String(error),
                        )
                    }
                }
                await queryRows(
                    "UPDATE cafes SET badge_stamp_url = NULL, updated_at = NOW() WHERE id = $1",
                    [cafe.id],
                )
                await writeAudit({
                    userId: viewer.id,
                    action: "delete",
                    entityType: "cafe",
                    entityId: cafe.id,
                    before: { badge_stamp_url: current },
                    after: { badge_stamp_url: null },
                    metadata: {
                        reason: "Cafe badge stamp removed by owner or staff",
                    },
                })
                return { success: true, deleted: true, badge_stamp_url: null }
            },
            {
                params: slugParamsSchema,
                response: { 200: deleteBadgeStampResponseSchema },
                auth: "session",
                detail: {
                    tags: ["cafes"],
                    summary:
                        "Remove a cafe's badge stamp and its stored object as its owner or staff",
                },
            } as any,
        )
        .post(
            "/v1/cafes/:slug/menu/items",
            async (context: any) => {
                const { viewer, cafe } = await requireCafeAccess(context)
                const fields = parseMenuItemInput(context.body, "create")
                const item = await insertMenuItem(cafe.id, fields, viewer.id)
                await recalculatePriceLevel(cafe.id)
                await writeAudit({
                    userId: viewer.id,
                    action: "create",
                    entityType: "menu_item",
                    entityId: item.id,
                    before: null,
                    after: serializeMenuItem(item),
                    metadata: {
                        cafe_id: cafe.id,
                        source: isStaffRole(viewer.role) ? "staff_edit" : "owner_edit",
                    },
                })
                context.set.status = 201
                return { success: true, item: serializeMenuItem(item) }
            },
            {
                params: slugParamsSchema,
                body: t.Optional(t.Any()),
                response: { 201: menuItemResponseSchema },
                auth: "session",
                detail: {
                    tags: ["menu"],
                    summary:
                        "Add a menu item to a cafe directly as its owner or staff",
                },
            } as any,
        )
        .patch(
            "/v1/menu/items/:id",
            async (context: any) => {
                const { viewer, item, cafe } = await requireMenuItemAccess(context)
                const fields = parseMenuItemInput(context.body, "update")
                const updated = await updateMenuItemRow(item, fields, viewer.id)
                await recalculatePriceLevel(cafe.id)
                await writeAudit({
                    userId: viewer.id,
                    action: "update",
                    entityType: "menu_item",
                    entityId: item.id,
                    before: serializeMenuItem(item),
                    after: serializeMenuItem(updated),
                    metadata: {
                        cafe_id: cafe.id,
                        source: isStaffRole(viewer.role) ? "staff_edit" : "owner_edit",
                        changed_fields: Object.keys(fields),
                    },
                })
                return { success: true, item: serializeMenuItem(updated) }
            },
            {
                params: menuItemIdParamsSchema,
                body: t.Optional(t.Any()),
                response: { 200: menuItemResponseSchema },
                auth: "session",
                detail: {
                    tags: ["menu"],
                    summary: "Edit a menu item as its cafe's owner or staff",
                },
            } as any,
        )
        .delete(
            "/v1/menu/items/:id",
            async (context: any) => {
                const { viewer, item, cafe } = await requireMenuItemAccess(context)
                await queryRows("DELETE FROM cafe_menu_items WHERE id = $1", [item.id])
                await recalculatePriceLevel(cafe.id)
                await writeAudit({
                    userId: viewer.id,
                    action: "delete",
                    entityType: "menu_item",
                    entityId: item.id,
                    before: serializeMenuItem(item),
                    after: null,
                    metadata: { cafe_id: cafe.id },
                })
                return { success: true, deleted: true, id: item.id }
            },
            {
                params: menuItemIdParamsSchema,
                response: { 200: deleteMenuItemResponseSchema },
                auth: "session",
                detail: {
                    tags: ["menu"],
                    summary: "Remove a menu item as its cafe's owner or staff",
                },
            } as any,
        )
        .get(
            "/v1/cafes/:slug/reviews/manage",
            async (context: any) => {
                const { cafe } = await requireCafeAccess(context)
                const rows = await queryRows<ManagedReviewRow>(
                    `SELECT r.id, r.rating, r.comment, r.created_at,
                            r.is_pinned_by_owner, r.pinned_at,
                            u.id AS author_id,
                            u.username AS author_username,
                            u.name AS author_display_name,
                            u.image AS author_avatar_url,
                            u.is_supporter AS author_is_supporter,
                            u.supporter_expires_at AS author_supporter_expires_at
                       FROM reviews r
                       LEFT JOIN "user" u ON u.id = r.user_id
                      WHERE r.cafe_id = $1 AND r.status = 'published'
                      ORDER BY r.is_pinned_by_owner DESC, r.created_at DESC`,
                    [cafe.id],
                )
                const responseRows =
                    rows.length > 0
                        ? await queryRows<OwnerResponseRow>(
                              `SELECT id, review_id, owner_id, response, is_edited,
                                      created_at, updated_at
                                 FROM owner_review_responses
                                WHERE review_id = ANY($1::uuid[])`,
                              [rows.map((row) => row.id)],
                          )
                        : []
                const responseByReview = new Map(
                    responseRows.map((row) => [row.review_id, row]),
                )
                const now = new Date()
                const reviews = rows.map((row) => {
                    const response = responseByReview.get(row.id)
                    return {
                        id: row.id,
                        rating: Number(row.rating),
                        comment: row.comment,
                        created_at: iso(row.created_at),
                        is_pinned_by_owner: row.is_pinned_by_owner ?? false,
                        pinned_at: iso(row.pinned_at),
                        author: {
                            id: row.author_id ?? "",
                            username: row.author_username ?? "",
                            display_name: row.author_display_name ?? "",
                            avatar_url: row.author_avatar_url ?? null,
                            is_supporter: isActiveSupporterRow(
                                row,
                                now,
                                "author",
                            ),
                        },
                        owner_response: response
                            ? serializeOwnerResponse(response)
                            : null,
                    }
                })
                return { reviews, data: reviews, total: reviews.length }
            },
            {
                params: slugParamsSchema,
                response: { 200: managedReviewsResponseSchema },
                auth: "session",
                detail: {
                    tags: ["cafes"],
                    summary:
                        "Read a cafe's reviews with owner responses and pin state as its owner or staff",
                },
            } as any,
        )
        .post(
            "/v1/reviews/:id/response",
            async (context: any) => {
                const { viewer, reviewId, cafe } = await requireReviewAccess(context)
                const body = recordOf(context.body)
                const raw = body.response ?? body.content
                if (typeof raw !== "string" || raw.trim().length === 0) {
                    failValidation("response", "A non-empty response is required.")
                }
                if (raw.trim().length > 5000) {
                    failValidation("response", "Response must be at most 5000 characters.")
                }
                const text = raw.trim()
                const existing = await loadOwnerResponseRow(reviewId)
                let stored: OwnerResponseRow
                if (existing) {
                    const rows = await queryRows<OwnerResponseRow>(
                        `UPDATE owner_review_responses
                            SET response = $1, is_edited = true, updated_at = NOW()
                          WHERE review_id = $2
                          RETURNING id, review_id, owner_id, response, is_edited,
                                    created_at, updated_at`,
                        [text, reviewId],
                    )
                    stored = rows[0]!
                } else {
                    const rows = await queryRows<OwnerResponseRow>(
                        `INSERT INTO owner_review_responses (review_id, owner_id, response)
                         VALUES ($1, $2, $3)
                         RETURNING id, review_id, owner_id, response, is_edited,
                                   created_at, updated_at`,
                        [reviewId, viewer.id, text],
                    )
                    stored = rows[0]!
                }
                await writeAudit({
                    userId: viewer.id,
                    action: existing ? "update" : "create",
                    entityType: "review",
                    entityId: reviewId,
                    before: existing ? serializeOwnerResponse(existing) : null,
                    after: serializeOwnerResponse(stored),
                    metadata: { cafe_id: cafe.id, kind: "owner_response" },
                })
                return {
                    success: true,
                    review_id: reviewId,
                    response: serializeOwnerResponse(stored),
                }
            },
            {
                params: reviewIdParamsSchema,
                body: t.Optional(t.Any()),
                response: { 200: reviewResponseMutationSchema },
                auth: "session",
                detail: {
                    tags: ["reviews"],
                    summary: "Respond to a review as the cafe's owner or staff",
                },
            } as any,
        )
        .delete(
            "/v1/reviews/:id/response",
            async (context: any) => {
                const { viewer, reviewId, cafe } = await requireReviewAccess(context)
                const existing = await loadOwnerResponseRow(reviewId)
                const deleted = await queryRows<{ id: string }>(
                    "DELETE FROM owner_review_responses WHERE review_id = $1 RETURNING id",
                    [reviewId],
                )
                if (deleted.length > 0) {
                    await writeAudit({
                        userId: viewer.id,
                        action: "delete",
                        entityType: "review",
                        entityId: reviewId,
                        before: existing ? serializeOwnerResponse(existing) : null,
                        after: null,
                        metadata: { cafe_id: cafe.id, kind: "owner_response" },
                    })
                }
                return {
                    success: true,
                    review_id: reviewId,
                    deleted: deleted.length > 0,
                }
            },
            {
                params: reviewIdParamsSchema,
                response: { 200: reviewResponseDeleteSchema },
                auth: "session",
                detail: {
                    tags: ["reviews"],
                    summary: "Remove a review's owner response",
                },
            } as any,
        )
        .post(
            "/v1/reviews/:id/pin",
            async (context: any) => {
                const { viewer, reviewId, cafe } = await requireReviewAccess(context)
                const current = await loadReviewPinState(reviewId)
                if (!current?.is_pinned_by_owner) {
                    const countRows = await queryRows<{ count: number | string }>(
                        `SELECT count(*)::int AS count
                           FROM reviews
                          WHERE cafe_id = $1 AND is_pinned_by_owner = true`,
                        [cafe.id],
                    )
                    if (Number(countRows[0]?.count ?? 0) >= 3) {
                        throw new ApiError("validation_failed", {
                            message: "Maximum 3 reviews can be pinned",
                            details: { field: "pin" },
                        })
                    }
                    await queryRows(
                        `UPDATE reviews
                            SET is_pinned_by_owner = true, pinned_at = NOW(), updated_at = NOW()
                          WHERE id = $1`,
                        [reviewId],
                    )
                    await writeAudit({
                        userId: viewer.id,
                        action: "update",
                        entityType: "review",
                        entityId: reviewId,
                        before: { is_pinned_by_owner: false },
                        after: { is_pinned_by_owner: true },
                        metadata: { cafe_id: cafe.id, kind: "pin" },
                    })
                }
                const updated = await loadReviewPinState(reviewId)
                return {
                    success: true,
                    review_id: reviewId,
                    is_pinned_by_owner: true,
                    pinned_at: iso(updated?.pinned_at),
                }
            },
            {
                params: reviewIdParamsSchema,
                response: { 200: reviewPinResponseSchema },
                auth: "session",
                detail: {
                    tags: ["reviews"],
                    summary: "Pin a review on a cafe as its owner or staff",
                },
            } as any,
        )
        .delete(
            "/v1/reviews/:id/pin",
            async (context: any) => {
                const { viewer, reviewId, cafe } = await requireReviewAccess(context)
                const current = await loadReviewPinState(reviewId)
                if (current?.is_pinned_by_owner) {
                    await queryRows(
                        `UPDATE reviews
                            SET is_pinned_by_owner = false, pinned_at = NULL, updated_at = NOW()
                          WHERE id = $1`,
                        [reviewId],
                    )
                    await writeAudit({
                        userId: viewer.id,
                        action: "update",
                        entityType: "review",
                        entityId: reviewId,
                        before: { is_pinned_by_owner: true },
                        after: { is_pinned_by_owner: false },
                        metadata: { cafe_id: cafe.id, kind: "unpin" },
                    })
                }
                return {
                    success: true,
                    review_id: reviewId,
                    is_pinned_by_owner: false,
                    pinned_at: null,
                }
            },
            {
                params: reviewIdParamsSchema,
                response: { 200: reviewPinResponseSchema },
                auth: "session",
                detail: {
                    tags: ["reviews"],
                    summary: "Unpin a review on a cafe as its owner or staff",
                },
            } as any,
        )
        .get(
            "/v1/cafes/:slug/analytics",
            async (context: any) => {
                const { cafe } = await requireCafeAccess(context)
                const days = parseAnalyticsDays(context.query)
                const analytics = await getCafeAnalyticsForCafe(cafe.id, days)
                return { ...analytics, data: analytics }
            },
            {
                params: slugParamsSchema,
                query: analyticsQuerySchema,
                response: { 200: cafeAnalyticsResponseSchema },
                auth: "session",
                detail: {
                    tags: ["cafes"],
                    summary:
                        "Read a cafe's page-view analytics as its owner or staff",
                },
            } as any,
        )
        .get(
            "/v1/cafes/:slug/analytics/export",
            async (context: any) => {
                const { cafe } = await requireCafeAccess(context)
                const days = parseExportDays(context.query)
                const analytics = await getCafeAnalyticsForCafe(cafe.id, days)
                const csv = buildCafeAnalyticsCsv(analytics, days)
                const filename = `analytics-${cafe.id}-${days}d-${new Date()
                    .toISOString()
                    .split("T")[0]}.csv`
                const headers = new Headers()
                for (const [key, value] of Object.entries(
                    context.set.headers ?? {},
                )) {
                    if (value !== undefined) headers.set(key, String(value))
                }
                headers.set("content-type", "text/csv; charset=utf-8")
                headers.set(
                    "content-disposition",
                    `attachment; filename="${filename}"`,
                )
                headers.set("cache-control", "private, no-store")
                const vary = headers.get("vary")
                headers.set(
                    "vary",
                    vary ? `${vary}, Authorization` : "Authorization",
                )
                return new Response(csv, { status: 200, headers })
            },
            {
                params: slugParamsSchema,
                query: analyticsQuerySchema,
                response: { 200: t.String() },
                auth: "session",
                detail: {
                    tags: ["cafes"],
                    summary:
                        "Export a cafe's daily page-view analytics as CSV",
                },
            } as any,
        )
        .get(
            "/v1/cafes/:slug/blog-posts",
            async (context: any) => {
                const { cafe } = await requireCafeAccess(context)
                const posts = await listPostsForCafe(cafe.id, {
                    includeUnpublished: true,
                })
                return { data: posts }
            },
            {
                params: slugParamsSchema,
                response: { 200: cafeBlogPostsResponseSchema },
                auth: "session",
                detail: {
                    tags: ["cafes"],
                    summary:
                        "Read a cafe's blog posts, including drafts, as its owner or staff",
                },
            } as any,
        )
}
