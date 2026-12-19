import {
    and,
    asc,
    count as drizzleCount,
    desc,
    eq,
    ilike,
    inArray,
    or,
    sql,
    type SQL,
    type SQLWrapper,
} from "drizzle-orm"
import { db } from "@/db"
import {
    cafeClaims,
    cafeRatingStats,
    cafes,
    notifications,
    reviews,
    systemLogs,
    user,
} from "@/db/schema"
import { ApiError } from "../../contract/errors"
import { shouldShowTestCafes } from "../../explore/filters"
import {
    canAccessRegion,
    normalizeRegions,
    type Viewer,
} from "../../identity"
import {
    buildPage,
    defineList,
    defineSorts,
    failValidation,
    keysetAfter,
    keysetOrderBy,
    parseListQuery,
    type CursorValue,
    type DecodedCursor,
    type PageResult,
} from "../../query"
import { auditValues } from "../audit-log"

export const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const CAFE_MANAGE_SORTS = defineSorts({
    newest: { direction: "desc" },
    oldest: { direction: "asc" },
    name: { direction: "asc" },
    city: { direction: "asc" },
    province: { direction: "asc" },
    updated: { direction: "desc" },
})

export const CAFE_MANAGE_LIST = defineList({
    sorts: CAFE_MANAGE_SORTS,
    defaultSort: "newest",
    defaultLimit: 20,
    maxLimit: 100,
})

export interface CafeManageRow {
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
    owner_ids: string[] | null
    contributor_id: string | null
    featured_until: string | null
    created_at: string | null
    updated_at: string | null
    average_rating: number | null
    total_reviews: number
    is_hidden_gem: boolean
    finding_hint: string | null
    is_chain: boolean
    is_halal_certified: boolean
    straw_type: string
    straw_type_other: string
    badge_stamp_url: string | null
    is_test: boolean
    contributor: {
        id: string
        username: string
        display_name: string
        avatar_url: string | null
    } | null
}

export interface CafeManageFilters {
    search?: string
    province?: string
    city?: string
    region?: string
    isPublished?: boolean
    chainFilter?: "all" | "chains_only" | "exclude_chains"
    isChain?: boolean
}

export interface ParsedManageCafeQuery {
    sort: string
    direction: "asc" | "desc"
    limit: number
    cursor: DecodedCursor | null
    filters: CafeManageFilters
}

function isUuid(value: string | null | undefined): value is string {
    return typeof value === "string" && UUID_RE.test(value)
}

function requireUuidParam(value: string | undefined, field = "id"): string {
    if (!isUuid(value)) throw new ApiError("not_found")
    return value
}

function toIso(value: unknown): string | null {
    if (value === null || value === undefined) return null
    if (value instanceof Date) return value.toISOString()
    const parsed = new Date(String(value))
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}

function asRecord(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {}
    return value as Record<string, unknown>
}

function scopedRegions(viewer: Viewer): string[] | null {
    if (viewer.role !== "moderator") return null
    const regions = normalizeRegions(viewer.moderatorRegions)
    return regions.length > 0 ? regions : null
}

function regionCondition(viewer: Viewer): SQL | undefined {
    const regions = scopedRegions(viewer)
    if (!regions) return undefined
    return inArray(cafes.region, regions)
}

function testVisibilityCondition(): SQL | undefined {
    return shouldShowTestCafes() ? undefined : eq(cafes.isTest, false)
}

function assertModeratorRegion(
    viewer: Viewer,
    cafeRegion: string | null | undefined,
): void {
    if (!canAccessRegion(viewer, cafeRegion)) {
        throw new ApiError("not_found")
    }
}

function assertCafeVisible(isTest: boolean): void {
    if (isTest && !shouldShowTestCafes()) {
        throw new ApiError("not_found")
    }
}

function parseOptionalBooleanString(
    value: unknown,
    field: string,
): boolean | undefined {
    if (value === undefined || value === null || value === "") return undefined
    if (typeof value === "boolean") return value
    if (typeof value === "string") {
        const normalized = value.trim().toLowerCase()
        if (["true", "1", "yes", "on"].includes(normalized)) return true
        if (["false", "0", "no", "off"].includes(normalized)) return false
    }
    failValidation(field, `${field} must be true or false.`)
}

function parseOptionalString(
    value: unknown,
    field: string,
    maxLength = 200,
): string | undefined {
    if (value === undefined || value === null) return undefined
    if (typeof value !== "string") {
        failValidation(field, `${field} must be a string.`)
    }
    const trimmed = value.trim()
    if (!trimmed) return undefined
    if (trimmed.length > maxLength) {
        failValidation(field, `${field} must be at most ${maxLength} characters.`)
    }
    return trimmed
}

const SORT_ALIASES: Record<string, string> = {
    date: "newest",
    newest: "newest",
    oldest: "oldest",
    name: "name",
    city: "city",
    province: "province",
    updated: "updated",
}

export function parseManageCafeQuery(
    query: Record<string, unknown>,
    options: { forcePublished?: boolean } = {},
): ParsedManageCafeQuery {
    const normalized: Record<string, unknown> = { ...query }

    if (normalized.sort === undefined || normalized.sort === "") {
        const rawSortBy =
            typeof normalized.sortBy === "string"
                ? normalized.sortBy.trim()
                : typeof normalized.sort === "string"
                  ? normalized.sort.trim()
                  : ""
        if (rawSortBy) {
            let mapped = SORT_ALIASES[rawSortBy]
            if (rawSortBy === "date") {
                const order =
                    typeof normalized.sortOrder === "string"
                        ? normalized.sortOrder.trim().toLowerCase()
                        : ""
                mapped = order === "desc" ? "oldest" : "newest"
            }
            if (!mapped) failValidation("sort", `Sort must be one of: ${Object.keys(CAFE_MANAGE_SORTS).join(", ")}.`)
            normalized.sort = mapped
        }
    }

    if (
        (normalized.limit === undefined || normalized.limit === "") &&
        normalized.pageSize !== undefined &&
        normalized.pageSize !== ""
    ) {
        normalized.limit = normalized.pageSize
    }

    const parsed = parseListQuery(normalized, CAFE_MANAGE_LIST, {
        access: "admin",
    })

    const filters: CafeManageFilters = {}
    const search = parseOptionalString(normalized.search, "search", 200)
    if (search !== undefined) filters.search = search
    const province = parseOptionalString(normalized.province, "province", 200)
    if (province !== undefined) filters.province = province
    const city = parseOptionalString(
        normalized.city ?? normalized.city_municipality ?? normalized.cityMunicipality,
        "city",
        200,
    )
    if (city !== undefined) filters.city = city
    const region = parseOptionalString(normalized.region, "region", 200)
    if (region !== undefined) filters.region = region

    if (options.forcePublished !== undefined) {
        filters.isPublished = options.forcePublished
    } else {
        const published = parseOptionalBooleanString(
            normalized.is_published ?? normalized.isPublished,
            "is_published",
        )
        if (published !== undefined) {
            filters.isPublished = published
        } else {
            const status = parseOptionalString(normalized.status, "status", 32)
            if (status !== undefined) {
                if (status === "pending") filters.isPublished = false
                else if (status === "published") filters.isPublished = true
                else {
                    failValidation(
                        "status",
                        "status must be one of: pending, published.",
                    )
                }
            }
        }
    }

    const rawChainFilter =
        normalized.chain_filter ?? normalized.chainFilter
    if (
        rawChainFilter !== undefined &&
        rawChainFilter !== null &&
        rawChainFilter !== ""
    ) {
        if (
            rawChainFilter !== "all" &&
            rawChainFilter !== "chains_only" &&
            rawChainFilter !== "exclude_chains"
        ) {
            failValidation(
                "chain_filter",
                "chain_filter must be one of: all, chains_only, exclude_chains.",
            )
        }
        filters.chainFilter = rawChainFilter
    }
    const isChain = parseOptionalBooleanString(
        normalized.is_chain ?? normalized.isChain,
        "is_chain",
    )
    if (isChain !== undefined) filters.isChain = isChain

    return {
        sort: parsed.sort,
        direction: parsed.direction,
        limit: parsed.limit,
        cursor: parsed.cursor as DecodedCursor | null,
        filters,
    }
}

const cafeSelect = {
    id: cafes.id,
    name: cafes.name,
    slug: cafes.slug,
    description: cafes.description,
    thumbnail: cafes.thumbnail,
    gallery: cafes.gallery,
    addressDisplay: cafes.addressDisplay,
    area: cafes.area,
    cityMunicipality: cafes.cityMunicipality,
    province: cafes.province,
    region: cafes.region,
    lat: cafes.lat,
    lng: cafes.lng,
    priceLevel: cafes.priceLevel,
    coffeeStyle: cafes.coffeeStyle,
    roaster: cafes.roaster,
    brewMethods: cafes.brewMethods,
    specialty: cafes.specialty,
    milkOptions: cafes.milkOptions,
    tags: cafes.tags,
    operatingHours: cafes.operatingHours,
    socials: cafes.socials,
    phone: cafes.phone,
    email: cafes.email,
    websiteUrl: cafes.websiteUrl,
    paymentMethods: cafes.paymentMethods,
    hasWifi: cafes.hasWifi,
    hasSmoking: cafes.hasSmoking,
    hasSockets: cafes.hasSockets,
    hasAircon: cafes.hasAircon,
    hasParking: cafes.hasParking,
    hasOutdoorSeating: cafes.hasOutdoorSeating,
    hasIndoorSeating: cafes.hasIndoorSeating,
    hasRestroom: cafes.hasRestroom,
    hasBidet: cafes.hasBidet,
    hasNonDairy: cafes.hasNonDairy,
    hasDecaf: cafes.hasDecaf,
    isPetFriendly: cafes.isPetFriendly,
    isWorkFriendly: cafes.isWorkFriendly,
    servesFood: cafes.servesFood,
    isActive: cafes.isActive,
    isPublished: cafes.isPublished,
    isVerified: cafes.isVerified,
    isClaimed: cafes.isClaimed,
    ownerIds: cafes.ownerIds,
    contributorId: cafes.contributorId,
    featuredUntil: cafes.featuredUntil,
    createdAt: cafes.createdAt,
    updatedAt: cafes.updatedAt,
    averageRating: cafeRatingStats.averageRating,
    totalReviews: cafeRatingStats.totalReviews,
    isHiddenGem: cafes.isHiddenGem,
    findingHint: cafes.findingHint,
    isChain: cafes.isChain,
    isHalalCertified: cafes.isHalalCertified,
    strawType: cafes.strawType,
    strawTypeOther: cafes.strawTypeOther,
    badgeStampUrl: cafes.badgeStampUrl,
    isTest: cafes.isTest,
    contributorUserId: user.id,
    contributorUsername: user.username,
    contributorName: user.name,
    contributorImage: user.image,
} as const

function mapCafeRow(row: Record<string, any>): CafeManageRow {
    return {
        id: row.id,
        name: row.name,
        slug: row.slug,
        description: row.description ?? null,
        thumbnail: row.thumbnail ?? null,
        gallery: row.gallery ?? null,
        address_display: row.addressDisplay,
        area: row.area ?? null,
        city_municipality: row.cityMunicipality,
        province: row.province,
        region: row.region,
        lat: row.lat === null || row.lat === undefined ? null : Number(row.lat),
        lng: row.lng === null || row.lng === undefined ? null : Number(row.lng),
        price_level: row.priceLevel ?? null,
        coffee_style: row.coffeeStyle ?? null,
        roaster: row.roaster ?? null,
        brew_methods: row.brewMethods ?? null,
        specialty: row.specialty ?? null,
        milk_options: row.milkOptions ?? null,
        tags: row.tags ?? null,
        operating_hours: row.operatingHours ?? null,
        socials: row.socials ?? null,
        phone: row.phone ?? null,
        email: row.email ?? null,
        website_url: row.websiteUrl ?? null,
        payment_methods: row.paymentMethods ?? null,
        has_wifi: row.hasWifi ?? null,
        has_smoking: row.hasSmoking ?? null,
        has_sockets: row.hasSockets ?? null,
        has_aircon: row.hasAircon ?? null,
        has_parking: row.hasParking ?? null,
        has_outdoor_seating: row.hasOutdoorSeating ?? null,
        has_indoor_seating: row.hasIndoorSeating ?? null,
        has_restroom: row.hasRestroom ?? null,
        has_bidet: row.hasBidet ?? null,
        has_non_dairy: row.hasNonDairy ?? null,
        has_decaf: row.hasDecaf ?? null,
        is_pet_friendly: row.isPetFriendly ?? null,
        is_work_friendly: row.isWorkFriendly ?? null,
        serves_food: row.servesFood ?? null,
        is_active: row.isActive ?? null,
        is_published: row.isPublished ?? null,
        is_verified: row.isVerified ?? null,
        is_claimed: row.isClaimed ?? null,
        owner_ids: row.ownerIds ?? null,
        contributor_id: row.contributorId ?? null,
        featured_until: toIso(row.featuredUntil),
        created_at: toIso(row.createdAt),
        updated_at: toIso(row.updatedAt),
        average_rating:
            row.averageRating === null || row.averageRating === undefined
                ? null
                : Number(row.averageRating),
        total_reviews: Number(row.totalReviews ?? 0),
        is_hidden_gem: row.isHiddenGem ?? false,
        finding_hint: row.findingHint ?? null,
        is_chain: row.isChain ?? false,
        is_halal_certified: row.isHalalCertified ?? false,
        straw_type: row.strawType ?? "",
        straw_type_other: row.strawTypeOther ?? "",
        badge_stamp_url: row.badgeStampUrl ?? null,
        is_test: row.isTest ?? false,
        contributor: row.contributorUserId
            ? {
                  id: row.contributorUserId,
                  username: row.contributorUsername ?? "",
                  display_name: row.contributorName ?? "",
                  avatar_url: row.contributorImage ?? null,
              }
            : null,
    }
}

function sortExpression(sort: string): SQLWrapper {
    switch (sort) {
        case "newest":
        case "oldest":
            return sql`coalesce(${cafes.createdAt}, to_timestamp(0))`
        case "updated":
            return sql`coalesce(${cafes.updatedAt}, to_timestamp(0))`
        case "name":
            return cafes.name
        case "city":
            return cafes.cityMunicipality
        case "province":
            return cafes.province
        default:
            throw new Error(`Unsupported cafe sort: ${sort}`)
    }
}

function cursorValue(sort: string, row: Record<string, any>): CursorValue {
    switch (sort) {
        case "newest":
        case "oldest":
            return toIso(row.createdAt) ?? "1970-01-01T00:00:00.000Z"
        case "updated":
            return toIso(row.updatedAt) ?? "1970-01-01T00:00:00.000Z"
        case "name":
            return String(row.name)
        case "city":
            return String(row.cityMunicipality)
        case "province":
            return String(row.province)
        default:
            throw new Error(`Unsupported cafe sort: ${sort}`)
    }
}

function buildListConditions(
    viewer: Viewer,
    filters: CafeManageFilters,
    extra: SQL[] = [],
): SQL[] {
    const conditions: SQL[] = [...extra]
    const testCondition = testVisibilityCondition()
    if (testCondition) conditions.push(testCondition)
    const region = regionCondition(viewer)
    if (region) conditions.push(region)
    if (filters.isPublished !== undefined) {
        conditions.push(eq(cafes.isPublished, filters.isPublished))
    }
    if (filters.province) conditions.push(eq(cafes.province, filters.province))
    if (filters.city) conditions.push(eq(cafes.cityMunicipality, filters.city))
    if (filters.region) conditions.push(eq(cafes.region, filters.region))
    if (filters.isChain !== undefined) {
        conditions.push(eq(cafes.isChain, filters.isChain))
    }
    if (filters.chainFilter === "chains_only") {
        conditions.push(eq(cafes.isChain, true))
    } else if (filters.chainFilter === "exclude_chains") {
        const condition = or(eq(cafes.isChain, false), sql`${cafes.isChain} is null`)
        if (condition) conditions.push(condition)
    }
    if (filters.search) {
        const term = `%${filters.search.replace(/[%_]/g, (match) => `\\${match}`)}%`
        const condition = or(
            ilike(cafes.name, term),
            ilike(cafes.addressDisplay, term),
            ilike(cafes.cityMunicipality, term),
            ilike(cafes.province, term),
        )
        if (condition) conditions.push(condition)
    }
    return conditions
}

async function queryCafePage(
    viewer: Viewer,
    query: Record<string, unknown>,
    options: { forcePublished?: boolean } = {},
): Promise<PageResult<CafeManageRow>> {
    const parsed = parseManageCafeQuery(query, options)
    const conditions = buildListConditions(viewer, parsed.filters)
    if (parsed.cursor) {
        conditions.push(
            keysetAfter(
                sortExpression(parsed.sort),
                sql<string>`${cafes.id}::text`,
                parsed.cursor,
                parsed.direction,
            ),
        )
    }
    const where = conditions.length > 0 ? and(...conditions) : undefined
    const sortColumn = sortExpression(parsed.sort)
    const idText = sql<string>`${cafes.id}::text`
    const base = db
        .select(cafeSelect)
        .from(cafes)
        .leftJoin(cafeRatingStats, eq(cafeRatingStats.cafeId, cafes.id))
        .leftJoin(user, eq(cafes.contributorId, user.id))
    const filtered = where ? base.where(where) : base
    const rows = await filtered
        .orderBy(...keysetOrderBy(sortColumn, idText, parsed.direction))
        .limit(parsed.limit + 1)

    const page = buildPage(rows, parsed.limit, (row) => ({
        sort: parsed.sort,
        direction: parsed.direction,
        value: cursorValue(parsed.sort, row),
        id: row.id,
    }))

    return {
        data: page.data.map((row) => mapCafeRow(row)),
        page: page.page,
    }
}

export async function listPendingCafes(
    viewer: Viewer,
    query: Record<string, unknown>,
): Promise<PageResult<CafeManageRow>> {
    return queryCafePage(viewer, query, { forcePublished: false })
}

export async function listManageCafes(
    viewer: Viewer,
    query: Record<string, unknown>,
): Promise<PageResult<CafeManageRow>> {
    return queryCafePage(viewer, query)
}

export interface CafeFilterOptions {
    provinces: string[]
    cities: Array<{ province: string; cities: string[] }>
    totalPublished: number
    totalPending: number
}

export async function getCafeFilterOptions(
    viewer: Viewer,
): Promise<CafeFilterOptions> {
    const conditions: SQL[] = []
    const testCondition = testVisibilityCondition()
    if (testCondition) conditions.push(testCondition)
    const region = regionCondition(viewer)
    if (region) conditions.push(region)
    const where = conditions.length > 0 ? and(...conditions) : undefined

    const provinceQuery = db
        .selectDistinct({ province: cafes.province })
        .from(cafes)
    const provinceRows = await (where ? provinceQuery.where(where) : provinceQuery)
        .orderBy(asc(cafes.province))
    const provinces = provinceRows
        .map((row) => row.province)
        .filter((value): value is string => Boolean(value))

    const cityQuery = db
        .selectDistinct({
            province: cafes.province,
            city: cafes.cityMunicipality,
        })
        .from(cafes)
    const cityRows = await (where ? cityQuery.where(where) : cityQuery).orderBy(
        asc(cafes.province),
        asc(cafes.cityMunicipality),
    )
    const cityMap = new Map<string, string[]>()
    for (const row of cityRows) {
        if (!row.province || !row.city) continue
        if (!cityMap.has(row.province)) cityMap.set(row.province, [])
        const list = cityMap.get(row.province)!
        if (!list.includes(row.city)) list.push(row.city)
    }
    const cities = Array.from(cityMap.entries()).map(([province, cityList]) => ({
        province,
        cities: cityList,
    }))

    const publishedConditions = [...conditions, eq(cafes.isPublished, true)]
    const pendingConditions = [...conditions, eq(cafes.isPublished, false)]
    const [publishedRow] = await db
        .select({ count: drizzleCount() })
        .from(cafes)
        .where(and(...publishedConditions))
    const [pendingRow] = await db
        .select({ count: drizzleCount() })
        .from(cafes)
        .where(and(...pendingConditions))

    return {
        provinces,
        cities,
        totalPublished: Number(publishedRow?.count ?? 0),
        totalPending: Number(pendingRow?.count ?? 0),
    }
}

export async function getCafeRegion(
    id: string | undefined,
): Promise<string | null | undefined> {
    if (!isUuid(id)) return undefined
    const [row] = await db
        .select({ region: cafes.region, isTest: cafes.isTest })
        .from(cafes)
        .where(eq(cafes.id, id))
        .limit(1)
    if (!row) return undefined
    if (row.isTest && !shouldShowTestCafes()) return undefined
    return row.region
}

function extractReason(body: unknown): string | null {
    const record = asRecord(body)
    for (const key of ["reason", "admin_notes", "adminNotes", "notes"]) {
        const value = record[key]
        if (typeof value === "string" && value.trim().length > 0) {
            return value.trim()
        }
    }
    return null
}

function writeAudit(
    tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
    entry: Parameters<typeof auditValues>[0],
) {
    return tx.insert(systemLogs).values(auditValues(entry))
}

export interface CafeDecisionResult {
    success: true
    id: string
    cafe_id: string
    status: "approved" | "rejected" | "unpublished"
    is_published?: boolean
    reason?: string | null
}

export async function approveCafe(
    viewer: Viewer,
    cafeId: string,
    body: unknown,
    userAgent?: string | null,
): Promise<CafeDecisionResult> {
    const id = requireUuidParam(cafeId)
    const notes = extractReason(body)
    return db.transaction(async (tx) => {
        const [cafe] = await tx
            .select({
                id: cafes.id,
                name: cafes.name,
                slug: cafes.slug,
                region: cafes.region,
                contributorId: cafes.contributorId,
                isPublished: cafes.isPublished,
                isClaimed: cafes.isClaimed,
                ownerIds: cafes.ownerIds,
                isTest: cafes.isTest,
            })
            .from(cafes)
            .where(eq(cafes.id, id))
            .limit(1)
            .for("update")
        if (!cafe) throw new ApiError("not_found")
        assertCafeVisible(cafe.isTest)
        assertModeratorRegion(viewer, cafe.region)

        const now = new Date()
        const update: Record<string, unknown> = {
            isPublished: true,
            updatedAt: now,
        }

        if (cafe.contributorId) {
            const [pendingClaim] = await tx
                .select({ id: cafeClaims.id })
                .from(cafeClaims)
                .where(
                    and(
                        eq(cafeClaims.cafeId, id),
                        eq(cafeClaims.userId, cafe.contributorId),
                        eq(cafeClaims.status, "pending"),
                    ),
                )
                .limit(1)
            if (pendingClaim) {
                await tx
                    .update(cafeClaims)
                    .set({
                        status: "approved",
                        reviewedAt: now,
                        reviewedBy: viewer.id,
                        adminNotes: "Auto-approved with cafe approval",
                    })
                    .where(eq(cafeClaims.id, pendingClaim.id))
                const owners = cafe.ownerIds ?? []
                const nextOwners = owners.includes(cafe.contributorId)
                    ? owners
                    : [...owners, cafe.contributorId]
                update.isClaimed = true
                update.ownerIds = nextOwners
            }
        }

        await tx.update(cafes).set(update).where(eq(cafes.id, id))

        await writeAudit(tx, {
            actorId: viewer.id,
            action: "approve",
            entityType: "cafe",
            entityId: id,
            beforeValue: {
                is_published: cafe.isPublished ?? false,
                status: "pending",
                name: cafe.name,
                region: cafe.region,
            },
            afterValue: {
                is_published: true,
                status: "approved",
                ...(update.ownerIds ? { owner_ids: update.ownerIds } : {}),
            },
            metadata: {
                reason: notes ?? "Cafe approved by admin",
                cafe_name: cafe.name,
                contributor_id: cafe.contributorId,
            },
            userAgent: userAgent ?? null,
        })

        if (cafe.contributorId) {
            await tx.insert(notifications).values({
                userId: cafe.contributorId,
                type: "cafe_approved",
                title: "Cafe approved",
                message: `Your cafe submission "${cafe.name}" has been approved.`,
                data: {
                    cafe_id: id,
                    cafe_slug: cafe.slug,
                    status: "approved",
                },
                read: false,
            })
        }

        return {
            success: true as const,
            id,
            cafe_id: id,
            status: "approved" as const,
            is_published: true,
        }
    })
}

export async function rejectCafe(
    viewer: Viewer,
    cafeId: string,
    body: unknown,
    userAgent?: string | null,
): Promise<CafeDecisionResult> {
    const id = requireUuidParam(cafeId)
    const reason = extractReason(body)
    return db.transaction(async (tx) => {
        const [cafe] = await tx
            .select({
                id: cafes.id,
                name: cafes.name,
                slug: cafes.slug,
                region: cafes.region,
                contributorId: cafes.contributorId,
                isPublished: cafes.isPublished,
                isTest: cafes.isTest,
            })
            .from(cafes)
            .where(eq(cafes.id, id))
            .limit(1)
            .for("update")
        if (!cafe) throw new ApiError("not_found")
        assertCafeVisible(cafe.isTest)
        assertModeratorRegion(viewer, cafe.region)

        await tx.delete(reviews).where(eq(reviews.cafeId, id))
        await tx.delete(cafeRatingStats).where(eq(cafeRatingStats.cafeId, id))
        await tx.delete(cafes).where(eq(cafes.id, id))

        await writeAudit(tx, {
            actorId: viewer.id,
            action: "reject",
            entityType: "cafe",
            entityId: id,
            beforeValue: {
                is_published: cafe.isPublished ?? false,
                status: "pending",
                name: cafe.name,
                region: cafe.region,
            },
            afterValue: { status: "rejected" },
            metadata: {
                reason: reason ?? "Cafe rejected by admin",
                cafe_name: cafe.name,
                contributor_id: cafe.contributorId,
            },
            userAgent: userAgent ?? null,
        })

        if (cafe.contributorId) {
            await tx.insert(notifications).values({
                userId: cafe.contributorId,
                type: "cafe_rejected",
                title: "Cafe rejected",
                message: `Your cafe submission "${cafe.name}" was rejected.${reason ? ` Reason: ${reason}` : ""}`,
                data: {
                    cafe_id: id,
                    cafe_slug: cafe.slug,
                    status: "rejected",
                    reason,
                },
                read: false,
            })
        }

        return {
            success: true as const,
            id,
            cafe_id: id,
            status: "rejected" as const,
            is_published: false,
            reason,
        }
    })
}

export async function unpublishCafe(
    viewer: Viewer,
    cafeId: string,
    userAgent?: string | null,
): Promise<CafeDecisionResult> {
    const id = requireUuidParam(cafeId)
    return db.transaction(async (tx) => {
        const [cafe] = await tx
            .select({
                id: cafes.id,
                name: cafes.name,
                slug: cafes.slug,
                region: cafes.region,
                contributorId: cafes.contributorId,
                isPublished: cafes.isPublished,
                isTest: cafes.isTest,
            })
            .from(cafes)
            .where(eq(cafes.id, id))
            .limit(1)
            .for("update")
        if (!cafe) throw new ApiError("not_found")
        assertCafeVisible(cafe.isTest)

        const now = new Date()
        await tx
            .update(cafes)
            .set({ isPublished: false, updatedAt: now })
            .where(eq(cafes.id, id))

        await writeAudit(tx, {
            actorId: viewer.id,
            action: "update",
            entityType: "cafe",
            entityId: id,
            beforeValue: {
                is_published: cafe.isPublished ?? true,
                status: "published",
            },
            afterValue: { is_published: false, status: "unpublished" },
            metadata: {
                reason: "Cafe unpublished by admin",
                cafe_name: cafe.name,
                contributor_id: cafe.contributorId,
            },
            userAgent: userAgent ?? null,
        })

        return {
            success: true as const,
            id,
            cafe_id: id,
            status: "unpublished" as const,
            is_published: false,
        }
    })
}

export async function deleteCafeAsAdmin(
    viewer: Viewer,
    cafeId: string,
    userAgent?: string | null,
): Promise<{ success: true; id: string; cafe_id: string; deleted: true }> {
    const id = requireUuidParam(cafeId)
    return db.transaction(async (tx) => {
        const [cafe] = await tx
            .select({
                id: cafes.id,
                name: cafes.name,
                slug: cafes.slug,
                region: cafes.region,
                contributorId: cafes.contributorId,
                isPublished: cafes.isPublished,
                isTest: cafes.isTest,
            })
            .from(cafes)
            .where(eq(cafes.id, id))
            .limit(1)
            .for("update")
        if (!cafe) throw new ApiError("not_found")
        assertCafeVisible(cafe.isTest)

        await tx.delete(reviews).where(eq(reviews.cafeId, id))
        await tx.delete(cafeRatingStats).where(eq(cafeRatingStats.cafeId, id))
        await tx.delete(cafes).where(eq(cafes.id, id))

        await writeAudit(tx, {
            actorId: viewer.id,
            action: "delete",
            entityType: "cafe",
            entityId: id,
            beforeValue: {
                name: cafe.name,
                is_published: cafe.isPublished,
                region: cafe.region,
                contributor_id: cafe.contributorId,
            },
            afterValue: null,
            metadata: {
                reason: "Cafe permanently deleted by admin",
                cafe_name: cafe.name,
                contributor_id: cafe.contributorId,
            },
            userAgent: userAgent ?? null,
        })

        return {
            success: true as const,
            id,
            cafe_id: id,
            deleted: true as const,
        }
    })
}

export async function bulkMarkAsChain(
    viewer: Viewer,
    body: unknown,
    userAgent?: string | null,
): Promise<{ success: true; count: number; cafe_ids: string[] }> {
    const record = asRecord(body)
    const rawIds = record.cafe_ids ?? record.cafeIds ?? record.ids
    if (!Array.isArray(rawIds) || rawIds.length === 0) {
        failValidation("cafe_ids", "cafe_ids must contain at least one cafe id.")
    }
    const ids: string[] = []
    for (const raw of rawIds) {
        if (typeof raw !== "string" || !UUID_RE.test(raw)) {
            failValidation("cafe_ids", "cafe_ids must be UUIDs.")
        }
        if (!ids.includes(raw)) ids.push(raw)
    }
    const rawIsChain = record.is_chain ?? record.isChain
    if (typeof rawIsChain !== "boolean") {
        failValidation("is_chain", "is_chain must be true or false.")
    }
    const isChain = rawIsChain

    return db.transaction(async (tx) => {
        const conditions: SQL[] = [inArray(cafes.id, ids)]
        const testCondition = testVisibilityCondition()
        if (testCondition) conditions.push(testCondition)

        const updated = await tx
            .update(cafes)
            .set({ isChain, updatedAt: new Date() })
            .where(and(...conditions))
            .returning({ id: cafes.id })

        await writeAudit(tx, {
            actorId: viewer.id,
            action: "update",
            entityType: "cafe",
            entityId: ids[0]!,
            beforeValue: null,
            afterValue: { is_chain: isChain },
            metadata: {
                reason: `Bulk marked ${updated.length} cafes as ${isChain ? "chain" : "non-chain"}`,
                cafe_count: updated.length,
                cafe_ids: ids,
                is_chain: isChain,
            },
            userAgent: userAgent ?? null,
        })

        return {
            success: true as const,
            count: updated.length,
            cafe_ids: updated.map((row) => row.id),
        }
    })
}

export async function setCafeTestFlag(
    viewer: Viewer,
    cafeId: string,
    body: unknown,
    userAgent?: string | null,
): Promise<{
    success: true
    id: string
    cafe_id: string
    is_test: boolean
}> {
    const id = requireUuidParam(cafeId)
    const record = asRecord(body)
    const raw =
        record.is_test !== undefined
            ? record.is_test
            : record.isTest !== undefined
              ? record.isTest
              : record.test
    const parsed = parseOptionalBooleanString(raw, "is_test")
    if (parsed === undefined) {
        failValidation("is_test", "is_test must be true or false.")
    }

    return db.transaction(async (tx) => {
        const [cafe] = await tx
            .select({
                id: cafes.id,
                name: cafes.name,
                isTest: cafes.isTest,
            })
            .from(cafes)
            .where(eq(cafes.id, id))
            .limit(1)
            .for("update")
        if (!cafe) throw new ApiError("not_found")

        await tx
            .update(cafes)
            .set({ isTest: parsed, updatedAt: new Date() })
            .where(eq(cafes.id, id))

        await writeAudit(tx, {
            actorId: viewer.id,
            action: "update",
            entityType: "cafe",
            entityId: id,
            beforeValue: { is_test: cafe.isTest },
            afterValue: { is_test: parsed },
            metadata: {
                reason: "Test flag updated by admin",
                cafe_name: cafe.name,
            },
            userAgent: userAgent ?? null,
        })

        return {
            success: true as const,
            id,
            cafe_id: id,
            is_test: parsed,
        }
    })
}

export async function getCafeEditPermission(
    viewer: Viewer,
    cafeId: string,
): Promise<{
    canEdit: boolean
    can_edit: boolean
    role: "admin" | "moderator"
}> {
    const id = requireUuidParam(cafeId)
    const [cafe] = await db
        .select({
            id: cafes.id,
            region: cafes.region,
            isTest: cafes.isTest,
        })
        .from(cafes)
        .where(eq(cafes.id, id))
        .limit(1)
    if (!cafe) throw new ApiError("not_found")
    assertCafeVisible(cafe.isTest)
    assertModeratorRegion(viewer, cafe.region)
    const role = viewer.role === "admin" ? "admin" : "moderator"
    return {
        canEdit: true,
        can_edit: true,
        role,
    }
}
