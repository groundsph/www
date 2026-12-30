import { t } from "elysia"

const nullableString = t.Union([t.String(), t.Null()])
const nullableNumber = t.Union([t.Number(), t.Null()])

const authorSchema = t.Object({
    id: t.String(),
    username: t.String(),
    display_name: t.String(),
    avatar_url: nullableString,
    displayName: t.String(),
    avatarUrl: nullableString,
    is_supporter: t.Optional(t.Boolean()),
})

const pageSchema = t.Object({
    next_cursor: nullableString,
    has_more: t.Boolean(),
    limit: t.Number(),
})

const collectionBaseFields = {
    id: t.String(),
    title: t.String(),
    slug: t.String(),
    description: nullableString,
    cover_image: nullableString,
    coverImage: nullableString,
    item_count: t.Number(),
    itemCount: t.Number(),
    is_public: t.Boolean(),
    isPublic: t.Boolean(),
    views_count: t.Number(),
    viewsCount: t.Number(),
    likes_count: t.Number(),
    likesCount: t.Number(),
    saves_count: t.Number(),
    savesCount: t.Number(),
    created_at: t.String(),
    createdAt: t.String(),
    updated_at: t.String(),
    updatedAt: t.String(),
    author: authorSchema,
    user_id: t.String(),
}

const collectionMemberCafeSchema = t.Object({
    id: t.String(),
    name: t.String(),
    slug: t.String(),
    thumbnail: t.String(),
    city_municipality: t.String(),
    cityMunicipality: t.String(),
    region: t.String(),
    average_rating: nullableNumber,
    averageRating: nullableNumber,
    total_reviews: nullableNumber,
    totalReviews: nullableNumber,
    note: nullableString,
})

export const collectionListItemSchema = t.Object({
    ...collectionBaseFields,
})

export const collectionDetailSchema = t.Object({
    ...collectionBaseFields,
    cafes: t.Array(collectionMemberCafeSchema),
    items: t.Array(collectionMemberCafeSchema),
    has_liked: t.Boolean(),
    hasLiked: t.Boolean(),
    has_saved: t.Boolean(),
    hasSaved: t.Boolean(),
    is_owner: t.Boolean(),
    isOwner: t.Boolean(),
})

export const collectionEditSchema = t.Object({
    id: t.String(),
    user_id: t.String(),
    userId: t.String(),
    title: t.String(),
    slug: t.String(),
    description: nullableString,
    cover_image: nullableString,
    coverImage: nullableString,
    items: t.Array(
        t.Object({
            cafe_id: t.String(),
            cafeId: t.String(),
            note: nullableString,
        }),
    ),
    item_count: t.Number(),
    itemCount: t.Number(),
    is_public: t.Boolean(),
    isPublic: t.Boolean(),
    views_count: t.Number(),
    viewsCount: t.Number(),
    likes_count: t.Number(),
    likesCount: t.Number(),
    saves_count: t.Number(),
    savesCount: t.Number(),
    created_at: t.String(),
    createdAt: t.String(),
    updated_at: t.String(),
    updatedAt: t.String(),
})

const savedCollectionListItemSchema = t.Object({
    ...collectionBaseFields,
    saved_at: nullableString,
    savedAt: nullableString,
})

export const collectionListResponseSchema = t.Object({
    data: t.Array(collectionListItemSchema),
    page: pageSchema,
})

export const savedCollectionListResponseSchema = t.Object({
    data: t.Array(savedCollectionListItemSchema),
    page: pageSchema,
})

export const collectionCreateResponseSchema = collectionListItemSchema

export const collectionUpdateResponseSchema = t.Object({
    success: t.Boolean(),
    id: t.String(),
    slug: t.String(),
    title: t.String(),
})

export const collectionDeleteResponseSchema = t.Object({
    success: t.Boolean(),
    deleted: t.Boolean(),
    id: t.String(),
})

export const collectionCafeMutationResponseSchema = t.Object({
    success: t.Boolean(),
    already_exists: t.Boolean(),
    alreadyExists: t.Boolean(),
    item_count: t.Number(),
    itemCount: t.Number(),
})

export const collectionCafeRemovalResponseSchema = t.Object({
    success: t.Boolean(),
    item_count: t.Number(),
    itemCount: t.Number(),
})

export const collectionLikeResponseSchema = t.Object({
    success: t.Boolean(),
    liked: t.Boolean(),
    likes_count: t.Number(),
    likesCount: t.Number(),
})

export const collectionSaveResponseSchema = t.Object({
    success: t.Boolean(),
    saved: t.Boolean(),
    saves_count: t.Number(),
    savesCount: t.Number(),
})

const crawlBaseFields = {
    id: t.String(),
    title: t.String(),
    slug: t.String(),
    description: nullableString,
    cover_image: nullableString,
    coverImage: nullableString,
    status: t.String(),
    item_count: t.Number(),
    itemCount: t.Number(),
    is_public: t.Boolean(),
    isPublic: t.Boolean(),
    views_count: t.Number(),
    viewsCount: t.Number(),
    saves_count: t.Number(),
    savesCount: t.Number(),
    likes_count: t.Number(),
    likesCount: t.Number(),
    created_at: t.String(),
    createdAt: t.String(),
    updated_at: t.String(),
    updatedAt: t.String(),
    author: authorSchema,
    user_id: t.String(),
}

const crawlItemSchema = t.Object({
    id: t.String(),
    crawl_id: t.String(),
    crawlId: t.String(),
    cafe_id: t.String(),
    cafeId: t.String(),
    name: t.String(),
    slug: t.String(),
    thumbnail: t.String(),
    city_municipality: t.String(),
    cityMunicipality: t.String(),
    region: t.String(),
    lat: nullableNumber,
    lng: nullableNumber,
    average_rating: nullableNumber,
    averageRating: nullableNumber,
    total_reviews: nullableNumber,
    totalReviews: nullableNumber,
    sort_order: t.Number(),
    sortOrder: t.Number(),
    note: nullableString,
})

export const crawlListItemSchema = t.Object({
    ...crawlBaseFields,
})

export const crawlDetailSchema = t.Object({
    ...crawlBaseFields,
    items: t.Array(crawlItemSchema),
    has_liked: t.Boolean(),
    hasLiked: t.Boolean(),
    has_saved: t.Boolean(),
    hasSaved: t.Boolean(),
    is_owner: t.Boolean(),
    isOwner: t.Boolean(),
})

const savedCrawlListItemSchema = t.Object({
    ...crawlBaseFields,
    saved_at: nullableString,
    savedAt: nullableString,
})

export const crawlListResponseSchema = t.Object({
    data: t.Array(crawlListItemSchema),
    page: pageSchema,
})

export const savedCrawlListResponseSchema = t.Object({
    data: t.Array(savedCrawlListItemSchema),
    page: pageSchema,
})

export const crawlCreateResponseSchema = crawlListItemSchema

export const crawlUpdateResponseSchema = t.Object({
    success: t.Boolean(),
    id: t.String(),
    slug: t.String(),
    title: t.String(),
})

export const crawlReorderResponseSchema = t.Object({
    success: t.Boolean(),
    id: t.String(),
})

export const crawlDeleteResponseSchema = t.Object({
    success: t.Boolean(),
    deleted: t.Boolean(),
    id: t.String(),
})

export const crawlLikeResponseSchema = t.Object({
    success: t.Boolean(),
    liked: t.Boolean(),
    likes_count: t.Number(),
    likesCount: t.Number(),
})

export const crawlSaveResponseSchema = t.Object({
    success: t.Boolean(),
    saved: t.Boolean(),
    saves_count: t.Number(),
    savesCount: t.Number(),
})

export const crawlReportResponseSchema = t.Object({
    success: t.Boolean(),
    reported: t.Boolean(),
    already_reported: t.Boolean(),
    alreadyReported: t.Boolean(),
    report_id: t.String(),
})
