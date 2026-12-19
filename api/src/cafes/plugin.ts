import { Elysia, t } from "elysia"
import { ApiError } from "../contract/errors"
import {
    defineIncludes,
    detailWithIncludes,
    failValidation,
} from "../query"
import {
    CAFE_BULK_MAX_IDENTIFIERS,
    CAFE_DETAIL_INCLUDES,
    CAFE_LIST,
    countCafes,
    getCafeContributionsForDetail,
    getCafeDetailBySlug,
    getCafeMenuItemsForDetail,
    getCafeReviewsForDetail,
    getCafeStoryByCafeId,
    getCafeVisitsForDetail,
    getCafesBulk,
    listCafes,
} from "./repository"
import { listQuerySchema } from "../query"

const nullableString = t.Union([t.String(), t.Null()])
const nullableNumber = t.Union([t.Number(), t.Null()])
const nullableBoolean = t.Union([t.Boolean(), t.Null()])
const nullableStringArray = t.Union([t.Array(t.String()), t.Null()])
const jsonValue = t.Any()

const cafeCardFields = {
    id: t.String(),
    name: t.String(),
    slug: t.String(),
    thumbnail: t.String(),
    description: nullableString,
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
    owner_ids: nullableStringArray,
    contributor_id: nullableString,
    featured_until: nullableString,
    is_hidden_gem: t.Boolean(),
    finding_hint: nullableString,
    is_chain: t.Boolean(),
    is_halal_certified: t.Boolean(),
    straw_type: t.String(),
    straw_type_other: t.String(),
    created_at: nullableString,
    updated_at: nullableString,
    average_rating: nullableNumber,
    total_reviews: nullableNumber,
}

const cafeCardSchema = t.Object(cafeCardFields)

const contributorSchema = t.Union([
    t.Object({
        id: t.String(),
        username: t.String(),
        display_name: t.String(),
        avatar_url: nullableString,
    }),
    t.Null(),
])

const cafeDetailSchema = t.Object({
    ...cafeCardFields,
    gallery: nullableStringArray,
    story: t.Union([t.Object({ content: t.String() }), t.Null()]),
    contributor: contributorSchema,
})

const pageSchema = t.Object({
    next_cursor: nullableString,
    has_more: t.Boolean(),
    limit: t.Number(),
})

const cafeListResponseSchema = t.Object({
    data: t.Array(cafeCardSchema),
    page: pageSchema,
})

const cafeCountResponseSchema = t.Object({
    count: t.Number(),
})

const cafeBulkResponseSchema = t.Object({
    data: t.Array(cafeCardSchema),
})

const cafeDetailResponseSchema = t.Object({
    data: cafeDetailSchema,
    included: t.Optional(t.Record(t.String(), t.Any())),
})

const optionalBoolQuery = t.Optional(
    t.String({
        maxLength: 8,
        description: "true or false.",
    }),
)
const optionalQueryString = t.Optional(t.String({ maxLength: 200 }))
const optionalListQuery = t.Optional(
    t.Union([t.String({ maxLength: 4000 }), t.Array(t.String({ maxLength: 200 }))]),
)

const cafeFilterFields = {
    search: optionalQueryString,
    has_wifi: optionalBoolQuery,
    has_smoking: optionalBoolQuery,
    has_sockets: optionalBoolQuery,
    has_parking: optionalBoolQuery,
    has_aircon: optionalBoolQuery,
    is_pet_friendly: optionalBoolQuery,
    has_outdoor_seating: optionalBoolQuery,
    has_indoor_seating: optionalBoolQuery,
    has_restroom: optionalBoolQuery,
    has_bidet: optionalBoolQuery,
    has_non_dairy: optionalBoolQuery,
    has_decaf: optionalBoolQuery,
    is_work_friendly: optionalBoolQuery,
    is_24_7: optionalBoolQuery,
    is_halal_certified: optionalBoolQuery,
    isHalalCertified: optionalBoolQuery,
    price_level: optionalQueryString,
    priceLevel: optionalQueryString,
    coffee_style: optionalQueryString,
    coffeeStyle: optionalQueryString,
    region: optionalQueryString,
    near_me_city: optionalQueryString,
    nearMeCity: optionalQueryString,
    city: optionalQueryString,
    near_me_province: optionalQueryString,
    nearMeProvince: optionalQueryString,
    province: optionalQueryString,
    near_me_region: optionalQueryString,
    nearMeRegion: optionalQueryString,
    tags: optionalListQuery,
    payment_methods: optionalListQuery,
    paymentMethods: optionalListQuery,
    exclude_hidden_gems: optionalBoolQuery,
    excludeHiddenGems: optionalBoolQuery,
    include_chains: optionalBoolQuery,
    includeChains: optionalBoolQuery,
}

const listQuery = listQuerySchema({
    list: CAFE_LIST,
    filters: cafeFilterFields,
})

const countQuery = t.Object(cafeFilterFields)

const bulkQuery = t.Object({
    ids: optionalListQuery,
    id: optionalListQuery,
    slugs: optionalListQuery,
    slug: optionalListQuery,
})

const detailParams = t.Object({
    slug: t.String({ minLength: 1, maxLength: 200 }),
})

const detailIncludes = defineIncludes(CAFE_DETAIL_INCLUDES)

const detailQuery = t.Object({
    include: detailIncludes.querySchema,
})

function readIdentifiers(value: unknown): string[] {
    if (value === undefined || value === null) return []
    const entries = Array.isArray(value) ? value : [value]
    const result: string[] = []
    for (const entry of entries) {
        if (typeof entry !== "string") continue
        for (const part of entry.split(",")) {
            const token = part.trim()
            if (token.length > 0) result.push(token)
        }
    }
    return result
}

function unique(values: readonly string[]): string[] {
    return [...new Set(values)]
}

export function registerCafeRoutes(app: unknown): void {
    const host = app as {
        get(
            path: string,
            handler: (context: any) => unknown | Promise<unknown>,
            options?: Record<string, unknown>,
        ): unknown
    }

    host.get(
        "/v1/cafes",
        async ({ query }: { query: Record<string, unknown> }) =>
            listCafes(query),
        {
            query: listQuery,
            response: { 200: cafeListResponseSchema },
            auth: "public",
            detail: {
                tags: ["cafes"],
                summary:
                    "Browse published cafes with the catalogue's filters and cursor pagination",
            },
        },
    )

    host.get(
        "/v1/cafes/count",
        async ({ query }: { query: Record<string, unknown> }) => ({
            count: await countCafes(query),
        }),
        {
            query: countQuery,
            response: { 200: cafeCountResponseSchema },
            auth: "public",
            detail: {
                tags: ["cafes"],
                summary: "Count of published cafes a visitor can see",
            },
        },
    )

    host.get(
        "/v1/cafes/bulk",
        async ({ query }: { query: Record<string, unknown> }) => {
            const rawIds = [
                ...readIdentifiers(query.ids),
                ...readIdentifiers(query.id),
            ]
            const rawSlugs = [
                ...readIdentifiers(query.slugs),
                ...readIdentifiers(query.slug),
            ]
            const total = rawIds.length + rawSlugs.length
            if (total === 0) {
                failValidation("ids", "Provide at least one id or slug.")
            }
            if (total > CAFE_BULK_MAX_IDENTIFIERS) {
                failValidation(
                    rawIds.length > 0 ? "ids" : "slugs",
                    `At most ${CAFE_BULK_MAX_IDENTIFIERS} identifiers per request.`,
                )
            }
            const data = await getCafesBulk(unique(rawIds), unique(rawSlugs))
            return { data }
        },
        {
            query: bulkQuery,
            response: { 200: cafeBulkResponseSchema },
            auth: "public",
            detail: {
                tags: ["cafes"],
                summary:
                    "Resolve up to 100 cafes by identifier or slug in one request",
            },
        },
    )

    host.get(
        "/v1/cafes/:slug",
        async ({
            params,
            query,
        }: {
            params: { slug: string }
            query: Record<string, unknown>
        }) => {
            const cafe = await getCafeDetailBySlug(params.slug)
            if (!cafe) throw new ApiError("not_found")
            const include = detailIncludes.parse(
                typeof query.include === "string" ? query.include : undefined,
            )
            return detailWithIncludes(cafe, include, cafe.id, {
                menu: getCafeMenuItemsForDetail,
                reviews: (cafeId) => getCafeReviewsForDetail(cafeId),
                story: getCafeStoryByCafeId,
                contributions: (cafeId) =>
                    getCafeContributionsForDetail(cafeId),
                visits: getCafeVisitsForDetail,
            })
        },
        {
            params: detailParams,
            query: detailQuery,
            response: { 200: cafeDetailResponseSchema },
            auth: "public",
            detail: {
                tags: ["cafes"],
                summary:
                    "Read a published cafe by slug, with an include parameter for related data",
            },
        },
    )
}
