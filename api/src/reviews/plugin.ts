import { Elysia, t } from "elysia"
import type { MediaObjectStorage } from "../media"
import { applyPublicReadCacheHeaders, type HeaderBag } from "../contract"
import { ApiError } from "../contract/errors"
import type { Viewer } from "../identity"
import { apiPath } from "../platform"
import { failValidation } from "../query"
import {
    createReview,
    deleteReview,
    getRecentReviews,
    getUserReviewForCafe,
    reportReview,
    toggleReviewLike,
    updateReview,
    type ReviewStorage,
} from "./repository"

export interface ReviewsOptions {
    storage?: MediaObjectStorage | ReviewStorage
}

const nullableString = t.Union([t.String(), t.Null()])
const nullableStringArray = t.Union([t.Array(t.String()), t.Null()])

const reviewViewSchema = t.Object({
    id: t.String(),
    cafe_id: t.String(),
    user_id: t.String(),
    rating: t.Number(),
    comment: t.String(),
    images: nullableStringArray,
    status: t.String(),
    is_edited: t.Boolean(),
    is_verified_visit: t.Boolean(),
    is_pinned_by_owner: t.Boolean(),
    pinned_at: nullableString,
    likes_count: t.Number(),
    created_at: nullableString,
    updated_at: nullableString,
})

const createReviewResponseSchema = t.Object({
    success: t.Literal(true),
    ...reviewViewSchema.properties,
    review: reviewViewSchema,
    data: reviewViewSchema,
    awarded_badges: t.Array(t.String()),
    awardedBadges: t.Array(t.String()),
})

const updateReviewResponseSchema = t.Object({
    success: t.Literal(true),
    ...reviewViewSchema.properties,
    review: reviewViewSchema,
    data: reviewViewSchema,
})

const authoredReviewSchema = t.Object({
    ...reviewViewSchema.properties,
    author: t.Optional(
        t.Object({
            display_name: t.String(),
            username: t.String(),
            avatar_url: nullableString,
            is_supporter: t.Optional(t.Boolean()),
        }),
    ),
})

const mineReviewResponseSchema = t.Object({
    success: t.Literal(true),
    ...authoredReviewSchema.properties,
    review: authoredReviewSchema,
    data: authoredReviewSchema,
})

const deleteReviewResponseSchema = t.Object({
    success: t.Literal(true),
    deleted: t.Literal(true),
    id: t.String(),
})

const likeResponseSchema = t.Object({
    success: t.Literal(true),
    liked: t.Boolean(),
    likes_count: t.Number(),
    likesCount: t.Number(),
    review_id: t.String(),
})

const reportResponseSchema = t.Object({
    success: t.Literal(true),
    reported: t.Literal(true),
    report_count: t.Number(),
    flagged: t.Boolean(),
    review_id: t.String(),
    status: t.String(),
})

const recentReviewSchema = t.Object({
    id: t.String(),
    rating: t.Number(),
    comment: t.String(),
    created_at: nullableString,
    author: t.Object({
        display_name: t.String(),
        username: t.String(),
        avatar_url: nullableString,
        is_supporter: t.Optional(t.Boolean()),
    }),
    cafe: t.Object({
        name: t.String(),
        slug: t.String(),
        thumbnail: nullableString,
    }),
})

const recentReviewsResponseSchema = t.Object({
    data: t.Array(recentReviewSchema),
    reviews: t.Array(recentReviewSchema),
})

const reviewBodySchema = t.Optional(
    t.Object({
        rating: t.Optional(t.Number()),
        comment: t.Optional(t.String()),
        images: t.Optional(t.Any()),
        image_urls: t.Optional(t.Any()),
        imageUrls: t.Optional(t.Any()),
        photos: t.Optional(t.Any()),
        photo_urls: t.Optional(t.Any()),
        image_upload_ids: t.Optional(t.Any()),
        imageUploadIds: t.Optional(t.Any()),
        image_upload_id: t.Optional(t.String()),
        imageUploadId: t.Optional(t.String()),
        photo_upload_ids: t.Optional(t.Any()),
    }),
)

const slugParamsSchema = t.Object({
    slug: t.String({ minLength: 1, maxLength: 255 }),
})

const idParamsSchema = t.Object({ id: t.String() })

const recentQuerySchema = t.Object({
    limit: t.Optional(t.String()),
})

function requireViewer(viewer: Viewer | null | undefined): Viewer {
    if (!viewer) throw new ApiError("unauthenticated")
    return viewer
}

function readIdempotencyKey(request: Request): string | null {
    const raw = request.headers.get("idempotency-key")
    if (raw === null) return null
    const key = raw.trim()
    if (key.length === 0 || key.length > 255) {
        failValidation(
            "idempotency-key",
            "Idempotency key must be between 1 and 255 characters",
        )
    }
    return key
}

function parseLimit(raw: unknown): number {
    if (raw === undefined || raw === null || raw === "") return 6
    if (typeof raw !== "string" || !/^\d+$/.test(raw.trim())) {
        failValidation("limit", "Limit must be an integer between 1 and 100.")
    }
    const value = Number(raw.trim())
    if (!Number.isInteger(value) || value < 1 || value > 100) {
        failValidation("limit", "Limit must be an integer between 1 and 100.")
    }
    return value
}

export function reviewsPlugin(options: ReviewsOptions = {}) {
    const storage = options.storage as ReviewStorage | undefined
    return new Elysia({ name: "grounds-reviews" })
        .get(
            apiPath("/reviews/recent"),
            async ({
                query,
                request,
                set,
            }: {
                query: Record<string, unknown>
                request: Request
                set: { headers: HeaderBag }
            }) => {
                const data = await getRecentReviews({
                    limit: parseLimit(query.limit),
                })
                applyPublicReadCacheHeaders(set.headers, request)
                return { data, reviews: data }
            },
            {
                query: recentQuerySchema,
                response: { 200: recentReviewsResponseSchema },
                auth: "public",
                detail: {
                    tags: ["reviews"],
                    summary:
                        "Recent published reviews across the public catalogue",
                },
            },
        )
        .post(
            apiPath("/cafes/:slug/reviews"),
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                const result = await createReview({
                    userId: viewer.id,
                    cafeSlug: context.params.slug,
                    body: context.body,
                    idempotencyKey: readIdempotencyKey(context.request),
                })
                context.set.status = result.status
                return result.body
            },
            {
                params: slugParamsSchema,
                body: reviewBodySchema,
                response: { 201: createReviewResponseSchema },
                auth: "session",
                detail: {
                    tags: ["reviews"],
                    summary: "Create a review for a cafe as the signed-in person",
                },
            },
        )
        .get(
            apiPath("/cafes/:slug/reviews/mine"),
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                return getUserReviewForCafe(
                    viewer.id,
                    context.params.slug,
                )
            },
            {
                params: slugParamsSchema,
                response: { 200: mineReviewResponseSchema },
                auth: "session",
                detail: {
                    tags: ["reviews"],
                    summary: "The caller's own review for a cafe",
                },
            },
        )
        .patch(
            apiPath("/reviews/:id"),
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                return updateReview({
                    userId: viewer.id,
                    reviewId: context.params.id,
                    body: context.body,
                })
            },
            {
                params: idParamsSchema,
                body: reviewBodySchema,
                response: { 200: updateReviewResponseSchema },
                auth: "session",
                detail: {
                    tags: ["reviews"],
                    summary: "Edit the caller's own review",
                },
            },
        )
        .delete(
            apiPath("/reviews/:id"),
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                return deleteReview({
                    userId: viewer.id,
                    reviewId: context.params.id,
                    storage,
                })
            },
            {
                params: idParamsSchema,
                response: { 200: deleteReviewResponseSchema },
                auth: "session",
                detail: {
                    tags: ["reviews"],
                    summary: "Delete the caller's own review",
                },
            },
        )
        .post(
            apiPath("/reviews/:id/like"),
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                return toggleReviewLike({
                    userId: viewer.id,
                    reviewId: context.params.id,
                })
            },
            {
                params: idParamsSchema,
                response: { 200: likeResponseSchema },
                auth: "session",
                detail: {
                    tags: ["reviews"],
                    summary: "Toggle a like on a review",
                },
            },
        )
        .post(
            apiPath("/reviews/:id/report"),
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                return reportReview({
                    userId: viewer.id,
                    reviewId: context.params.id,
                })
            },
            {
                params: idParamsSchema,
                response: { 200: reportResponseSchema },
                auth: "session",
                detail: {
                    tags: ["reviews"],
                    summary: "Report a review for moderation",
                },
            },
        )
}

