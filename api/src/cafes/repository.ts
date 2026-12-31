import { createHash } from "node:crypto"
import { CAFE_SELECT_SQL, mapCafeRow, type CafeCardRow } from "../explore/cafe-mapper"
import { matchingStoredCityNames } from "../explore/city-listing"
import { publicCafeWhere } from "../explore/filters"
import {
    DAY_MS,
    getManilaDayWindow,
    getManilaTimeParts,
    getManilaWeekdayKey,
} from "../manila"
import {
    buildPage,
    defineList,
    defineSorts,
    failValidation,
    parseListQuery,
    type DecodedCursor,
    type PageInfo,
} from "../query"
import { isActiveSupporterRow } from "../supporters"
import { queryRows } from "./database"
import {
    cafeFilterBindingKey,
    parseCafeListFilters,
    parseCafeOpenNow,
    type CafeListFilters,
} from "./filters"

export const CAFE_LIST = defineList({
    sorts: defineSorts({
        recommended: { direction: "desc" },
        newest: { direction: "desc" },
        rating: { direction: "desc" },
        reviews: { direction: "desc" },
        name: { direction: "asc" },
    }),
    defaultSort: "recommended",
    defaultLimit: 12,
    maxLimit: 100,
})

export const CAFE_BULK_MAX_IDENTIFIERS = 100
export const CAFE_DETAIL_INCLUDES = [
    "menu",
    "reviews",
    "story",
    "contributions",
    "visits",
] as const

export type CafeDetailInclude = (typeof CAFE_DETAIL_INCLUDES)[number]

const CAFE_FROM = `
    FROM cafes
    LEFT JOIN cafe_rating_stats ON cafe_rating_stats.cafe_id = cafes.id
`

function toIso(value: unknown): string | null {
    if (value === null || value === undefined) return null
    if (value instanceof Date) return value.toISOString()
    const parsed = new Date(String(value))
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}

function mapCafeListRow(row: CafeCardRow) {
    const mapped = mapCafeRow(row)
    const { gallery: _gallery, ...listFields } = mapped
    return listFields
}

export type CafeListItem = ReturnType<typeof mapCafeListRow>

interface WhereClause {
    sql: string
    params: unknown[]
}

function addParam(params: unknown[], value: unknown): string {
    params.push(value)
    return `$${params.length}`
}

async function buildCafeWhere(
    filters: CafeListFilters,
    openNowAt: Date | null = null,
): Promise<WhereClause> {
    const clauses: string[] = [publicCafeWhere()]
    const params: unknown[] = []

    if (filters.has_wifi) clauses.push("cafes.has_wifi = true")
    if (filters.has_smoking) clauses.push("cafes.has_smoking = true")
    if (filters.has_sockets) clauses.push("cafes.has_sockets = true")
    if (filters.has_parking) clauses.push("cafes.has_parking = true")
    if (filters.has_aircon) clauses.push("cafes.has_aircon = true")
    if (filters.is_pet_friendly) clauses.push("cafes.is_pet_friendly = true")
    if (filters.has_outdoor_seating) {
        clauses.push("cafes.has_outdoor_seating = true")
    }
    if (filters.has_indoor_seating) {
        clauses.push("cafes.has_indoor_seating = true")
    }
    if (filters.has_restroom) clauses.push("cafes.has_restroom = true")
    if (filters.has_bidet) clauses.push("cafes.has_bidet = true")
    if (filters.has_non_dairy) clauses.push("cafes.has_non_dairy = true")
    if (filters.has_decaf) clauses.push("cafes.has_decaf = true")
    if (filters.is_work_friendly) clauses.push("cafes.is_work_friendly = true")
    if (filters.price_level) {
        clauses.push(
            `cafes.price_level = ${addParam(params, filters.price_level)}::price_level`,
        )
    }
    if (filters.coffee_style) {
        clauses.push(
            `cafes.coffee_style = ${addParam(params, filters.coffee_style)}::coffee_style`,
        )
    }
    if (filters.region) {
        clauses.push(`cafes.region = ${addParam(params, filters.region)}`)
    }
    if (filters.is_halal_certified) {
        clauses.push("cafes.is_halal_certified = true")
    }
    if (filters.exclude_hidden_gems) {
        clauses.push("cafes.is_hidden_gem = false")
    }
    if (filters.is_24_7) {
        const dayParam = addParam(params, getManilaWeekdayKey())
        clauses.push(`EXISTS (
            SELECT 1 FROM jsonb_array_elements(cafes.operating_hours) elem
            WHERE elem->>'day' = ${dayParam}
              AND elem->>'is_24_hours' = 'true'
        )`)
    }
    if (filters.tags && filters.tags.length > 0) {
        clauses.push(
            `cafes.tags && ${addParam(params, filters.tags)}::text[]`,
        )
    }
    if (filters.payment_methods && filters.payment_methods.length > 0) {
        const tokenClauses = filters.payment_methods.map((method) => {
            const tokenParam = addParam(params, method)
            return `string_to_array(coalesce(cafes.payment_methods, ''), ', ') @> ARRAY[${tokenParam}]::text[]`
        })
        clauses.push(`(${tokenClauses.join(" OR ")})`)
    }
    if (filters.near_me) {
        const locationClauses: string[] = []
        if (filters.near_me.city) {
            const storedCityNames = await matchingStoredCityNames(
                filters.near_me.city,
            )
            if (storedCityNames.length > 0) {
                const cityParam = addParam(params, storedCityNames)
                locationClauses.push(
                    `cafes.city_municipality = ANY(${cityParam}::text[])`,
                )
            } else {
                const cityParam = addParam(
                    params,
                    `%${filters.near_me.city}%`,
                )
                locationClauses.push(
                    `cafes.city_municipality ILIKE ${cityParam}`,
                )
                locationClauses.push(`cafes.province ILIKE ${cityParam}`)
            }
        }
        if (filters.near_me.province) {
            const provinceParam = addParam(
                params,
                `%${filters.near_me.province}%`,
            )
            locationClauses.push(`cafes.province ILIKE ${provinceParam}`)
            locationClauses.push(`cafes.region ILIKE ${provinceParam}`)
        }
        if (filters.near_me.region) {
            const regionParam = addParam(params, `%${filters.near_me.region}%`)
            locationClauses.push(`cafes.region ILIKE ${regionParam}`)
        }
        if (locationClauses.length > 0) {
            clauses.push(`(${locationClauses.join(" OR ")})`)
        }
    }
    if (!filters.include_chains) {
        clauses.push("(cafes.is_chain = false OR cafes.is_chain IS NULL)")
    }

    if (openNowAt) {
        // Port of `isCafeOpenNow` evaluated inside SQL so it runs before
        // ordering and limit. Manila weekday and time are derived from the
        // single `as_of` instant supplied by the caller.
        const todayParam = addParam(params, getManilaWeekdayKey(openNowAt))
        const yesterdayParam = addParam(
            params,
            getManilaWeekdayKey(new Date(openNowAt.getTime() - DAY_MS)),
        )
        const time = getManilaTimeParts(openNowAt)
        const minutesParam = addParam(params, time.hours * 60 + time.minutes)

        const openClock = `(split_part(entries.elem->>'open', ':', 1)::int * 60 + split_part(entries.elem->>'open', ':', 2)::int)`
        const closeClock = `(split_part(entries.elem->>'close', ':', 1)::int * 60 + split_part(entries.elem->>'close', ':', 2)::int)`
        const validClock = `COALESCE((entries.elem->>'open') ~ '^[0-9]{1,3}:[0-9]{1,3}$' AND (entries.elem->>'close') ~ '^[0-9]{1,3}:[0-9]{1,3}$', false)`
        const is24 = `(entries.elem->>'is_24_hours') = 'true'`
        const isClosed = `(entries.elem->>'is_closed') = 'true'`
        const todayExpr = `CASE
            WHEN ${is24} THEN true
            WHEN ${isClosed} THEN false
            WHEN NOT (${validClock}) THEN false
            WHEN ${closeClock} < ${openClock} THEN ${minutesParam}::int >= ${openClock}
            ELSE ${minutesParam}::int >= ${openClock} AND ${minutesParam}::int < ${closeClock}
        END`
        const yesterdayExpr = `CASE
            WHEN ${isClosed} THEN false
            WHEN ${is24} THEN false
            WHEN NOT (${validClock}) THEN false
            WHEN ${closeClock} < ${openClock} THEN ${minutesParam}::int < ${closeClock}
            ELSE false
        END`
        const dayOpen = (dayParam: string, expr: string) => `COALESCE((
            SELECT ${expr}
            FROM jsonb_array_elements(cafes.operating_hours)
                WITH ORDINALITY AS entries(elem, ord)
            WHERE entries.elem->>'day' = ${dayParam}
            ORDER BY entries.ord
            LIMIT 1
        ), false)`
        clauses.push(`CASE
            WHEN jsonb_typeof(cafes.operating_hours) = 'array'
            THEN (${dayOpen(todayParam, todayExpr)} OR ${dayOpen(yesterdayParam, yesterdayExpr)})
            ELSE false
        END`)
    }

    if (filters.search) {
        const searchParam = addParam(params, filters.search)
        const fullTextClause = `cafes.search_vector @@ plainto_tsquery('english', ${searchParam})`
        const existing = await queryRows<{ present: number }>(
            `SELECT 1 AS present ${CAFE_FROM}
             WHERE ${clauses.join(" AND ")}
               AND ${fullTextClause}
             LIMIT 1`,
            [...params],
        )
        if (existing.length > 0) {
            clauses.push(fullTextClause)
        } else {
            clauses.push(
                `cafes.name ILIKE '%' || ${searchParam} || '%'`,
            )
        }
    }

    return { sql: clauses.join(" AND "), params }
}

interface SortSpec {
    expression: string
    cast: string
    cursorValue: (row: CafeCardRow) => string | number
}

const SORT_SPECS: Record<string, SortSpec> = {
    recommended: {
        expression: "cafes.created_at",
        cast: "timestamptz",
        cursorValue: (row) => toIso(row.created_at) ?? "",
    },
    newest: {
        expression: "cafes.created_at",
        cast: "timestamptz",
        cursorValue: (row) => toIso(row.created_at) ?? "",
    },
    rating: {
        expression: "coalesce(cafe_rating_stats.average_rating, 0)::double precision",
        cast: "double precision",
        cursorValue: (row) => Number(row.average_rating ?? 0),
    },
    reviews: {
        expression:
            "coalesce(cafe_rating_stats.total_reviews, 0)::double precision",
        cast: "double precision",
        cursorValue: (row) => Number(row.total_reviews ?? 0),
    },
    name: {
        expression: "cafes.name::text",
        cast: "text",
        cursorValue: (row) => String(row.name),
    },
}

export interface CafeListResult {
    data: CafeListItem[]
    page: PageInfo
    as_of?: string
}

function openNowBinding(asOfIso: string, filters: CafeListFilters): string {
    return createHash("sha256")
        .update(`${asOfIso}\n${cafeFilterBindingKey(filters)}`)
        .digest("base64url")
}

export async function listCafes(
    query: Record<string, unknown>,
): Promise<CafeListResult> {
    const parsed = parseListQuery(query, CAFE_LIST)
    const filters = parseCafeListFilters(query)
    const openNow = parseCafeOpenNow(query)
    const binding = openNow.active
        ? openNowBinding(openNow.asOfIso, filters)
        : undefined
    const built = await buildCafeWhere(
        filters,
        openNow.active ? openNow.asOf : null,
    )
    const spec = SORT_SPECS[parsed.sort]
    if (!spec) {
        throw new Error(`Missing sort specification for ${parsed.sort}`)
    }

    const clauses = [built.sql]
    const params = [...built.params]

    if (parsed.cursor) {
        const cursor = parsed.cursor
        if (typeof cursor.id !== "string" || !UUID_RE.test(cursor.id)) {
            failValidation("cursor", "Cursor is malformed.")
        }
        if (
            (parsed.sort === "rating" || parsed.sort === "reviews") &&
            typeof cursor.value !== "number"
        ) {
            failValidation("cursor", "Cursor is malformed.")
        }
        if (
            parsed.sort !== "rating" &&
            parsed.sort !== "reviews" &&
            typeof cursor.value !== "string"
        ) {
            failValidation("cursor", "Cursor is malformed.")
        }
        if (
            (parsed.sort === "recommended" || parsed.sort === "newest") &&
            Number.isNaN(Date.parse(cursor.value as string))
        ) {
            failValidation("cursor", "Cursor is malformed.")
        }
        if (
            binding !== undefined
                ? cursor.binding !== binding
                : cursor.binding !== undefined
        ) {
            failValidation(
                "cursor",
                "Cursor was issued for a different as_of or filter set.",
            )
        }
        const valueParam = addParam(params, cursor.value)
        const idParam = addParam(params, cursor.id)
        const operator = parsed.direction === "asc" ? ">" : "<"
        clauses.push(
            `(${spec.expression}, cafes.id) ${operator} (${valueParam}::${spec.cast}, ${idParam}::uuid)`,
        )
    }

    const limitParam = addParam(params, parsed.limit + 1)
    const direction = parsed.direction === "asc" ? "ASC" : "DESC"
    const rows = await queryRows<CafeCardRow>(
        `SELECT ${CAFE_SELECT_SQL}
         ${CAFE_FROM}
         WHERE ${clauses.join(" AND ")}
         ORDER BY ${spec.expression} ${direction}, cafes.id ${direction}
         LIMIT ${limitParam}`,
        params,
    )

    const page = buildPage(rows, parsed.limit, (row) => ({
        sort: parsed.sort,
        direction: parsed.direction,
        value: spec.cursorValue(row),
        id: row.id,
        ...(binding !== undefined ? { binding } : {}),
    }))

    return {
        data: page.data.map(mapCafeListRow),
        page: page.page,
        ...(openNow.active ? { as_of: openNow.asOfIso } : {}),
    }
}

export interface CafeCountResult {
    count: number
    as_of?: string
}

export async function countCafes(
    query: Record<string, unknown>,
): Promise<CafeCountResult> {
    const filters = parseCafeListFilters(query)
    const openNow = parseCafeOpenNow(query)
    const built = await buildCafeWhere(
        filters,
        openNow.active ? openNow.asOf : null,
    )
    const rows = await queryRows<{ count: number | string }>(
        `SELECT count(*)::int AS count
         ${CAFE_FROM}
         WHERE ${built.sql}`,
        built.params,
    )
    return {
        count: Number(rows[0]?.count ?? 0),
        ...(openNow.active ? { as_of: openNow.asOfIso } : {}),
    }
}

const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function getCafesBulk(
    ids: readonly string[],
    slugs: readonly string[],
): Promise<CafeListItem[]> {
    const validIds = ids.filter((id) => UUID_RE.test(id))
    const validSlugs = slugs.filter((slug) => slug.length > 0)
    if (validIds.length === 0 && validSlugs.length === 0) return []

    const clauses = [publicCafeWhere()]
    const params: unknown[] = []
    const matchClauses: string[] = []
    if (validIds.length > 0) {
        matchClauses.push(
            `cafes.id = ANY(${addParam(params, validIds)}::uuid[])`,
        )
    }
    if (validSlugs.length > 0) {
        matchClauses.push(
            `cafes.slug = ANY(${addParam(params, validSlugs)}::text[])`,
        )
    }
    clauses.push(`(${matchClauses.join(" OR ")})`)

    const rows = await queryRows<CafeCardRow>(
        `SELECT ${CAFE_SELECT_SQL}
         ${CAFE_FROM}
         WHERE ${clauses.join(" AND ")}`,
        params,
    )

    const byId = new Map<string, CafeCardRow>()
    const bySlug = new Map<string, CafeCardRow>()
    for (const row of rows) {
        byId.set(row.id, row)
        bySlug.set(row.slug, row)
    }

    const seen = new Set<string>()
    const ordered: CafeCardRow[] = []
    for (const id of validIds) {
        const row = byId.get(id)
        if (!row || seen.has(row.id)) continue
        seen.add(row.id)
        ordered.push(row)
    }
    for (const slug of validSlugs) {
        const row = bySlug.get(slug)
        if (!row || seen.has(row.id)) continue
        seen.add(row.id)
        ordered.push(row)
    }
    return ordered.map(mapCafeListRow)
}

async function loadCafeDetailRow(
    slug: string,
): Promise<CafeCardRow | null> {
    const rows = await queryRows<CafeCardRow>(
        `SELECT ${CAFE_SELECT_SQL}
         ${CAFE_FROM}
         WHERE cafes.slug = $1
           AND ${publicCafeWhere()}
         LIMIT 1`,
        [slug],
    )
    return rows[0] ?? null
}

async function loadCafeStoryRow(
    cafeId: string,
): Promise<{ id: string; content: string } | null> {
    const rows = await queryRows<{ id: string; content: string }>(
        `SELECT id, content
         FROM cafe_stories
         WHERE cafe_id = $1
         LIMIT 1`,
        [cafeId],
    )
    return rows[0] ?? null
}

interface ContributorRow {
    id: string
    username: string | null
    name: string
    image: string | null
    is_supporter: boolean | null
    supporter_expires_at: Date | null
}

async function loadContributor(
    userId: string | null,
): Promise<{
    id: string
    username: string
    display_name: string
    avatar_url: string | null
    is_supporter: boolean
} | null> {
    if (!userId) return null
    const rows = await queryRows<ContributorRow>(
        `SELECT id, username, name, image, is_supporter, supporter_expires_at
         FROM "user"
         WHERE id = $1
         LIMIT 1`,
        [userId],
    )
    const row = rows[0]
    if (!row) return null
    return {
        id: row.id,
        username: row.username ?? "",
        display_name: row.name,
        avatar_url: row.image,
        is_supporter: isActiveSupporterRow(row),
    }
}

export interface CafeDetail extends ReturnType<typeof mapCafeRow> {
    story: { content: string } | null
    contributor: {
        id: string
        username: string
        display_name: string
        avatar_url: string | null
        is_supporter: boolean
    } | null
}

export async function getCafeDetailBySlug(
    slug: string,
): Promise<CafeDetail | null> {
    const row = await loadCafeDetailRow(slug)
    if (!row) return null

    const [story, contributor] = await Promise.all([
        loadCafeStoryRow(row.id),
        loadContributor(row.contributor_id),
    ])

    return {
        ...mapCafeRow(row),
        story: story ? { content: story.content } : null,
        contributor,
    }
}

export async function getCafeStoryByCafeId(
    cafeId: string,
): Promise<{ id: string; content: string } | null> {
    return loadCafeStoryRow(cafeId)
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

export async function getCafeMenuItemsForDetail(cafeId: string) {
    const rows = await queryRows<MenuItemRow>(
        `SELECT id, cafe_id, name, description, category, price, image_url,
                is_available, is_signature, is_showcased, is_food, is_hot,
                is_cold, calories, is_vegan, is_vegetarian, allergens,
                size_options, last_updated_by, community_submitted,
                sort_order, created_at, updated_at
         FROM cafe_menu_items
         WHERE cafe_id = $1
         ORDER BY category ASC, sort_order ASC`,
        [cafeId],
    )

    return rows.map((item) => ({
        id: item.id,
        cafe_id: item.cafe_id,
        name: item.name,
        description: item.description,
        category: item.category,
        price: Number(item.price),
        image_url: item.image_url,
        is_available: item.is_available ?? true,
        isAvailable: item.is_available ?? true,
        is_signature: item.is_signature ?? false,
        isSignature: item.is_signature ?? false,
        is_showcased: item.is_showcased ?? false,
        isShowcased: item.is_showcased ?? false,
        is_food: item.is_food ?? false,
        isFood: item.is_food ?? false,
        is_hot: item.is_hot ?? false,
        isHot: item.is_hot ?? false,
        is_cold: item.is_cold ?? false,
        isCold: item.is_cold ?? false,
        calories: item.calories ?? null,
        is_vegan: item.is_vegan ?? false,
        is_vegetarian: item.is_vegetarian ?? false,
        allergens: item.allergens ?? null,
        size_options: item.size_options ?? null,
        last_updated_by: item.last_updated_by ?? null,
        community_submitted: item.community_submitted ?? false,
        sort_order: item.sort_order ?? 0,
        sortOrder: item.sort_order ?? 0,
        created_at: toIso(item.created_at),
        updated_at: toIso(item.updated_at),
    }))
}

interface ReviewRow {
    id: string
    rating: number
    comment: string
    created_at: Date | string | null
    user_id: string
    images: string[] | null
    likes_count: number | null
    is_edited: boolean | null
    is_pinned_by_owner: boolean | null
    pinned_at: Date | string | null
    author_display_name: string | null
    author_username: string | null
    author_avatar_url: string | null
    author_is_supporter: boolean | null
    author_supporter_expires_at: Date | null
}

interface InteractionRow {
    review_id: string
    user_id: string
    interaction_type: string
}

interface OwnerResponseRow {
    review_id: string
    id: string
    response: string
    created_at: Date | string | null
    updated_at: Date | string | null
    owner_display_name: string | null
    owner_avatar_url: string | null
    owner_is_supporter: boolean | null
    owner_supporter_expires_at: Date | null
}

export async function getCafeReviewsForDetail(
    cafeId: string,
    page = 1,
    limit = 10,
) {
    const offset = (page - 1) * limit
    const [countRows, reviewRows] = await Promise.all([
        queryRows<{ count: number | string }>(
            `SELECT count(*)::int AS count
             FROM reviews
             WHERE cafe_id = $1 AND status = 'published'`,
            [cafeId],
        ),
        queryRows<ReviewRow>(
            `SELECT r.id, r.rating, r.comment, r.created_at, r.user_id,
                    r.images, r.likes_count, r.is_edited, r.is_pinned_by_owner,
                    r.pinned_at,
                    u.name AS author_display_name,
                    u.username AS author_username,
                    u.image AS author_avatar_url,
                    u.is_supporter AS author_is_supporter,
                    u.supporter_expires_at AS author_supporter_expires_at
             FROM reviews r
             LEFT JOIN "user" u ON u.id = r.user_id
             WHERE r.cafe_id = $1 AND r.status = 'published'
             ORDER BY r.is_pinned_by_owner DESC, r.created_at DESC
             LIMIT $2 OFFSET $3`,
            [cafeId, limit, offset],
        ),
    ])

    const total = Number(countRows[0]?.count ?? 0)
    const reviewIds = reviewRows.map((row) => row.id)
    const interactions = new Map<
        string,
        Array<{ user_id: string; interaction_type: string }>
    >()
    const responses = new Map<
        string,
        {
            id: string
            response_text: string
            created_at: string | null
            updated_at: string | null
            owner: {
                display_name: string
                avatar_url: string | null
                is_supporter: boolean
            }
        }
    >()
    const now = new Date()

    if (reviewIds.length > 0) {
        const [interactionRows, responseRows] = await Promise.all([
            queryRows<InteractionRow>(
                `SELECT review_id, user_id, interaction_type
                 FROM review_interactions
                 WHERE review_id = ANY($1::uuid[])`,
                [reviewIds],
            ),
            queryRows<OwnerResponseRow>(
                `SELECT r.review_id, r.id, r.response, r.created_at, r.updated_at,
                        u.name AS owner_display_name,
                        u.image AS owner_avatar_url,
                        u.is_supporter AS owner_is_supporter,
                        u.supporter_expires_at AS owner_supporter_expires_at
                 FROM owner_review_responses r
                 LEFT JOIN "user" u ON u.id = r.owner_id
                 WHERE r.review_id = ANY($1::uuid[])`,
                [reviewIds],
            ),
        ])
        for (const row of interactionRows) {
            const list = interactions.get(row.review_id) ?? []
            list.push({
                user_id: row.user_id,
                interaction_type: row.interaction_type,
            })
            interactions.set(row.review_id, list)
        }
        for (const row of responseRows) {
            responses.set(row.review_id, {
                id: row.id,
                response_text: row.response,
                created_at: toIso(row.created_at),
                updated_at: toIso(row.updated_at),
                owner: {
                    display_name: row.owner_display_name ?? "",
                    avatar_url: row.owner_avatar_url,
                    is_supporter: isActiveSupporterRow(row, now, "owner"),
                },
            })
        }
    }

    const reviews = reviewRows.map((row) => ({
        id: row.id,
        rating: row.rating,
        comment: row.comment,
        created_at: toIso(row.created_at),
        user_id: row.user_id,
        images: row.images,
        likes_count: row.likes_count ?? 0,
        is_edited: row.is_edited ?? false,
        is_pinned_by_owner: row.is_pinned_by_owner ?? false,
        pinned_at: toIso(row.pinned_at),
        review_interactions: interactions.get(row.id) ?? [],
        author: {
            display_name: row.author_display_name ?? "",
            username: row.author_username ?? "",
            avatar_url: row.author_avatar_url,
            is_supporter: isActiveSupporterRow(row, now, "author"),
        },
        owner_response: responses.get(row.id) ?? null,
    }))

    const hasMore = offset + reviews.length < total
    return {
        reviews,
        total,
        hasMore,
        has_more: hasMore,
    }
}

interface ContributionRow {
    id: string
    user_id: string
    cafe_id: string
    action_type: string
    details: unknown
    created_at: Date | string | null
    author_id: string | null
    author_username: string | null
    author_display_name: string | null
    author_avatar_url: string | null
    author_is_supporter: boolean | null
    author_supporter_expires_at: Date | null
}

export async function getCafeContributionsForDetail(
    cafeId: string,
    limit = 20,
) {
    const rows = await queryRows<ContributionRow>(
        `SELECT c.id, c.user_id, c.cafe_id, c.action_type, c.details,
                c.created_at,
                u.id AS author_id,
                u.username AS author_username,
                u.name AS author_display_name,
                u.image AS author_avatar_url,
                u.is_supporter AS author_is_supporter,
                u.supporter_expires_at AS author_supporter_expires_at
         FROM contribution_logs c
         LEFT JOIN "user" u ON u.id = c.user_id
         WHERE c.cafe_id = $1
         ORDER BY c.created_at DESC
         LIMIT $2`,
        [cafeId, limit],
    )

    const now = new Date()
    return rows.map((row) => ({
        id: row.id,
        user_id: row.user_id,
        cafe_id: row.cafe_id,
        action_type: row.action_type,
        details: row.details,
        created_at: toIso(row.created_at),
        author: {
            id: row.author_id ?? "",
            username: row.author_username ?? "",
            display_name: row.author_display_name ?? "",
            avatar_url: row.author_avatar_url,
            is_supporter: isActiveSupporterRow(row, now, "author"),
        },
    }))
}

interface VisitorRow {
    user_id: string
    username: string | null
    display_name: string
    avatar_url: string | null
    is_supporter: boolean | null
    supporter_expires_at: Date | null
    visited_at: Date | string
}

export async function getCafeVisitsForDetail(cafeId: string) {
    const dayWindow = getManilaDayWindow()
    const [statsRows, visitorRows] = await Promise.all([
        queryRows<{
            total_visits: number | string
            unique_visitors: number | string
        }>(
            `SELECT count(*)::int AS total_visits,
                    count(DISTINCT user_id)::int AS unique_visitors
             FROM cafe_visits
             WHERE cafe_id = $1`,
            [cafeId],
        ),
        queryRows<VisitorRow>(
            `SELECT v.user_id, u.username, u.name AS display_name,
                    u.image AS avatar_url, u.is_supporter,
                    u.supporter_expires_at, v.visited_at
             FROM cafe_visits v
             INNER JOIN "user" u ON u.id = v.user_id
             WHERE v.cafe_id = $1
               AND v.visited_at >= $2
               AND v.visited_at < $3
               AND coalesce(u.is_private, false) = false
             ORDER BY v.visited_at DESC`,
            [cafeId, dayWindow.startUtc, dayWindow.endUtc],
        ),
    ])

    const totalVisits = Number(statsRows[0]?.total_visits ?? 0)
    const uniqueVisitors = Number(statsRows[0]?.unique_visitors ?? 0)
    const now = new Date()
    const visitors = visitorRows.map((row) => ({
        userId: row.user_id,
        username: row.username ?? "",
        displayName: row.display_name,
        avatarUrl: row.avatar_url,
        visitedAt: toIso(row.visited_at) ?? "",
        user_id: row.user_id,
        display_name: row.display_name,
        avatar_url: row.avatar_url,
        visited_at: toIso(row.visited_at),
        is_supporter: isActiveSupporterRow(row, now),
    }))

    return {
        total_visits: totalVisits,
        unique_visitors: uniqueVisitors,
        totalVisits,
        uniqueVisitors,
        today: {
            day: dayWindow.dayKey,
            visitors,
        },
        visitors,
    }
}
