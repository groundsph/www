import { Elysia, t } from "elysia"
import { ApiError } from "../contract/errors"
import { listPostsForCafe } from "../blog/repository"
import { isStaffRole } from "../identity/types"
import { queryRows } from "../pg"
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
import {
    CAFE_REPORT_RATE_LIMIT,
    CAFE_REVIEW_LIST,
    getCafeCollectionsForViewer,
    getCafeContributionsBySlug,
    getCafeMenuBySlug,
    getCafeStoryBySlug,
    getCafeVisitsBySlug,
    listCafeReviewsBySlug,
    parseContributionsLimit,
    resolveVisibleCafeBySlug,
    submitCafeReport,
} from "./subresources"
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

const sizeOptionSchema = t.Object({
    label: t.String(),
    price: t.Number(),
})

const nullableSizeOptions = t.Union([
    t.Array(sizeOptionSchema),
    t.Null(),
])

const menuItemSchema = t.Object({
    id: t.String(),
    cafe_id: t.String(),
    name: t.String(),
    description: nullableString,
    category: t.String(),
    price: t.Number(),
    image_url: nullableString,
    is_available: t.Boolean(),
    isAvailable: t.Boolean(),
    is_signature: t.Boolean(),
    isSignature: t.Boolean(),
    is_showcased: t.Boolean(),
    isShowcased: t.Boolean(),
    is_food: t.Boolean(),
    isFood: t.Boolean(),
    is_hot: t.Boolean(),
    isHot: t.Boolean(),
    is_cold: t.Boolean(),
    isCold: t.Boolean(),
    calories: nullableNumber,
    is_vegan: t.Boolean(),
    is_vegetarian: t.Boolean(),
    allergens: nullableStringArray,
    size_options: nullableSizeOptions,
    last_updated_by: nullableString,
    community_submitted: t.Boolean(),
    sort_order: t.Number(),
    sortOrder: t.Number(),
    created_at: nullableString,
    updated_at: nullableString,
})

const cafeMenuResponseSchema = t.Object({
    data: t.Array(menuItemSchema),
    menu: t.Array(menuItemSchema),
})

const authorSchema = t.Object({
    display_name: t.String(),
    username: t.String(),
    avatar_url: nullableString,
})

const ownerResponseSchema = t.Object({
    id: t.String(),
    response_text: t.String(),
    created_at: nullableString,
    updated_at: nullableString,
    owner: t.Object({
        display_name: t.String(),
        avatar_url: nullableString,
    }),
})

const reviewInteractionSchema = t.Object({
    user_id: t.String(),
    interaction_type: t.String(),
})

const cafeReviewSchema = t.Object({
    id: t.String(),
    rating: t.Number(),
    comment: t.String(),
    created_at: nullableString,
    user_id: t.String(),
    images: nullableStringArray,
    likes_count: t.Number(),
    is_edited: t.Boolean(),
    is_pinned_by_owner: t.Boolean(),
    pinned_at: nullableString,
    review_interactions: t.Array(reviewInteractionSchema),
    author: authorSchema,
    owner_response: t.Union([ownerResponseSchema, t.Null()]),
})

const cafeReviewsResponseSchema = t.Object({
    data: t.Array(cafeReviewSchema),
    reviews: t.Array(cafeReviewSchema),
    total: t.Number(),
    page: pageSchema,
    has_more: t.Boolean(),
    hasMore: t.Boolean(),
})

const storyContentSchema = t.Object({ content: t.String() })

const cafeStoryResponseSchema = t.Object({
    id: nullableString,
    content: nullableString,
    story: t.Union([storyContentSchema, t.Null()]),
    data: t.Union([
        t.Object({ id: t.String(), content: t.String() }),
        t.Null(),
    ]),
})

const contributionSchema = t.Object({
    id: t.String(),
    user_id: t.String(),
    cafe_id: t.String(),
    action_type: t.String(),
    details: t.Any(),
    created_at: nullableString,
    author: t.Object({
        id: t.String(),
        username: t.String(),
        display_name: t.String(),
        avatar_url: nullableString,
    }),
})

const cafeContributionsResponseSchema = t.Object({
    data: t.Array(contributionSchema),
    contributions: t.Array(contributionSchema),
})

const visitorSchema = t.Object({
    userId: t.String(),
    username: t.String(),
    displayName: t.String(),
    avatarUrl: nullableString,
    visitedAt: t.String(),
    user_id: t.String(),
    display_name: t.String(),
    avatar_url: nullableString,
    visited_at: nullableString,
})

const cafeVisitsResponseSchema = t.Object({
    total_visits: t.Number(),
    unique_visitors: t.Number(),
    totalVisits: t.Number(),
    uniqueVisitors: t.Number(),
    today: t.Object({
        day: t.String(),
        visitors: t.Array(visitorSchema),
    }),
    visitors: t.Array(visitorSchema),
})

const cafeCollectionSchema = t.Object({
    id: t.String(),
    title: t.String(),
    slug: t.String(),
    cover_image: nullableString,
    coverImage: nullableString,
    item_count: t.Number(),
    itemCount: t.Number(),
    is_public: t.Boolean(),
    isPublic: t.Boolean(),
    has_cafe: t.Boolean(),
    hasCafe: t.Boolean(),
})

const cafeCollectionsResponseSchema = t.Object({
    data: t.Array(cafeCollectionSchema),
    collections: t.Array(cafeCollectionSchema),
})

const cafeReportBodySchema = t.Object({
    reason: t.Union([
        t.Literal("permanently_closed"),
        t.Literal("does_not_exist"),
        t.Literal("other"),
    ]),
    details: t.Optional(
        t.Union([t.String({ maxLength: 4000 }), t.Null()]),
    ),
})

const cafeReportResponseSchema = t.Object({
    success: t.Boolean(),
    report_id: t.String(),
    cafe_id: t.String(),
    status: t.String(),
    hidden: t.Boolean(),
    message: t.String(),
})

const cafeReviewQuery = listQuerySchema({ list: CAFE_REVIEW_LIST })

const contributionsQuery = t.Object({
    limit: t.Optional(
        t.Numeric({
            minimum: 1,
            maximum: 100,
            description: "Maximum contributions to return, 1-100. Defaults to 20.",
        }),
    ),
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
        }),
        t.Null(),
    ]),
})

const cafeBlogPostsResponseSchema = t.Object({
    data: t.Array(cafeBlogPostSchema),
    posts: t.Array(cafeBlogPostSchema),
})

export function registerCafeRoutes(app: unknown): void {
    const host = app as {
        get(
            path: string,
            handler: (context: any) => unknown | Promise<unknown>,
            options?: Record<string, unknown>,
        ): unknown
        post(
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
    host.get(
        "/v1/cafes/:slug/menu",
        async ({ params }: { params: { slug: string } }) => {
            const items = await getCafeMenuBySlug(params.slug)
            return { data: items, menu: items }
        },
        {
            params: detailParams,
            response: { 200: cafeMenuResponseSchema },
            auth: "public",
            detail: {
                tags: ["cafes"],
                summary:
                    "Read a cafe's menu with showcase, signature, availability, temperature, allergen and size option fields",
            },
        },
    )

    host.get(
        "/v1/cafes/:slug/reviews",
        async ({
            params,
            query,
        }: {
            params: { slug: string }
            query: Record<string, unknown>
        }) => listCafeReviewsBySlug(params.slug, query),
        {
            params: detailParams,
            query: cafeReviewQuery,
            response: { 200: cafeReviewsResponseSchema },
            auth: "public",
            detail: {
                tags: ["cafes"],
                summary:
                    "Read a cafe's published reviews with cursor pagination",
            },
        },
    )

    host.get(
        "/v1/cafes/:slug/story",
        async ({ params }: { params: { slug: string } }) => {
            const story = await getCafeStoryBySlug(params.slug)
            return {
                id: story?.id ?? null,
                content: story?.content ?? null,
                story: story ? { content: story.content } : null,
                data: story,
            }
        },
        {
            params: detailParams,
            response: { 200: cafeStoryResponseSchema },
            auth: "public",
            detail: {
                tags: ["cafes"],
                summary: "Read a cafe's public story",
            },
        },
    )

    host.get(
        "/v1/cafes/:slug/contributions",
        async ({
            params,
            query,
        }: {
            params: { slug: string }
            query: Record<string, unknown>
        }) => {
            const limit = parseContributionsLimit(query.limit)
            const contributions = await getCafeContributionsBySlug(
                params.slug,
                limit,
            )
            return { data: contributions, contributions }
        },
        {
            params: detailParams,
            query: contributionsQuery,
            response: { 200: cafeContributionsResponseSchema },
            auth: "public",
            detail: {
                tags: ["cafes"],
                summary: "Read a cafe's contribution history",
            },
        },
    )

    host.get(
        "/v1/cafes/:slug/visits",
        async ({ params }: { params: { slug: string } }) =>
            getCafeVisitsBySlug(params.slug),
        {
            params: detailParams,
            response: { 200: cafeVisitsResponseSchema },
            auth: "public",
            detail: {
                tags: ["cafes"],
                summary:
                    "Read a cafe's visit totals and today's public visitors",
            },
        },
    )

    host.get(
        "/v1/cafes/:slug/collections",
        async (context: any) => {
            const viewer = context.viewer as { id: string } | null | undefined
            if (!viewer) throw new ApiError("unauthenticated")
            const collections = await getCafeCollectionsForViewer(
                context.params.slug,
                viewer.id,
            )
            return { data: collections, collections }
        },
        {
            params: detailParams,
            response: { 200: cafeCollectionsResponseSchema },
            auth: "session",
            detail: {
                tags: ["cafes"],
                summary:
                    "List the caller's collections and whether each contains this cafe",
            },
        },
    )

    host.post(
        "/v1/cafes/:slug/reports",
        async (context: any) => {
            const viewer = context.viewer as { id: string } | null | undefined
            if (!viewer) throw new ApiError("unauthenticated")
            const body = (context.body ?? {}) as {
                reason?: string
                details?: string | null
            }
            const result = await submitCafeReport({
                slug: String(context.params?.slug ?? ""),
                userId: viewer.id,
                reason: String(body.reason ?? ""),
                details: body.details ?? null,
            })
            context.set.status = 201
            return result
        },
        {
            params: detailParams,
            body: cafeReportBodySchema,
            response: { 201: cafeReportResponseSchema },
            auth: "session",
            rateLimit: { ...CAFE_REPORT_RATE_LIMIT },
            detail: {
                tags: ["cafes"],
                summary:
                    "Report a cafe; the fifth unique closed or missing report auto-hides it",
            },
        },
    )
    host.get(
        "/v1/cafes/:slug/blog-posts",
        async ({
            params,
            viewer,
            set,
        }: {
            params: { slug: string }
            viewer?: { id: string; role: "user" | "writer" | "moderator" | "admin" } | null
            set?: { headers: Record<string, unknown> }
        }) => {
            const cafe = await resolveVisibleCafeBySlug(params.slug)
            if (!cafe) throw new ApiError("not_found")
            if (!viewer && set) {
                set.headers["cache-control"] = "public, max-age=30"
            }
            let includeUnpublished = false
            if (viewer) {
                if (isStaffRole(viewer.role)) {
                    includeUnpublished = true
                } else {
                    const rows = await queryRows<{ owner_ids: string[] | null }>(
                        "SELECT owner_ids FROM cafes WHERE id = $1 LIMIT 1",
                        [cafe.id],
                    )
                    includeUnpublished =
                        rows[0]?.owner_ids?.includes(viewer.id) ?? false
                }
            }
            const posts = await listPostsForCafe(cafe.id, { includeUnpublished })
            return { data: posts, posts }
        },
        {
            params: detailParams,
            response: { 200: cafeBlogPostsResponseSchema },
            auth: "public_session",
            detail: {
                tags: ["cafes"],
                summary:
                    "Read blog posts attached to a published cafe; its owner or staff also sees drafts",
            },
        },
    )

}
