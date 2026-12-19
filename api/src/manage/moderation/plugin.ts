import { Elysia, t } from "elysia"
import { ApiError } from "../../contract/errors"
import { parseListQuery, listQuerySchema } from "../../query"
import type { Viewer } from "../../identity/types"
import {
    BLOG_REPORT_LIST,
    BLOG_REPORT_STATUSES,
    MODERATION_POST_LIST,
    REPORTED_REVIEW_LIST,
    REPORT_RESOLUTIONS,
    REVIEW_MODERATION_LIST,
    REVIEW_MODERATION_STATUSES,
    archiveBlogPostForModeration,
    deleteReviewAsAdmin,
    getModerationStats,
    getReviewCafeRegion,
    listBlogReports,
    listPendingCommunityPosts,
    listReportedReviewPage,
    listReviewsForModeration,
    moderateReview,
    rejectCommunityPost,
    resolveBlogReport,
    type BlogReportStatus,
    type ReportResolution,
    type ReviewModerationStatus,
} from "./repository"

function recordOf(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {}
    return value as Record<string, unknown>
}

function requireViewer(viewer: Viewer | null | undefined): Viewer {
    if (!viewer) throw new ApiError("unauthenticated")
    return viewer
}

function userAgentOf(request: Request): string | null {
    return request.headers.get("user-agent")
}

const reportedQuery = listQuerySchema({ list: REPORTED_REVIEW_LIST })
const flaggedQuery = listQuerySchema({ list: REVIEW_MODERATION_LIST })
const moderationReviewsQuery = t.Object({
    status: t.Optional(t.Union([t.Literal("published"), t.Literal("hidden"), t.Literal("flagged")])),
    sort: t.Optional(t.Union([t.Literal("newest"), t.Literal("oldest")])),
    limit: t.Optional(t.Numeric({ minimum: 1, maximum: 100 })),
    cursor: t.Optional(t.String()),
})
const moderationPostsQuery = listQuerySchema({ list: MODERATION_POST_LIST })
const blogReportsQuery = t.Object({
    status: t.Optional(t.Union([t.Literal("pending"), t.Literal("reviewed"), t.Literal("dismissed")])),
    sort: t.Optional(t.Union([t.Literal("newest"), t.Literal("oldest")])),
    limit: t.Optional(t.Numeric({ minimum: 1, maximum: 100 })),
    cursor: t.Optional(t.String()),
})

const moderateBody = t.Object({
    status: t.Union([t.Literal("published"), t.Literal("hidden"), t.Literal("flagged")]),
})
const rejectBody = t.Object({
    reason: t.String({ minLength: 1, maxLength: 2000 }),
})
const resolveBody = t.Object({
    resolution: t.Union([t.Literal("review"), t.Literal("dismiss")]),
    admin_notes: t.Optional(t.Union([t.String({ maxLength: 4000 }), t.Null()])),
})

export function manageModerationPlugin() {
    return new Elysia({ name: "grounds-manage-moderation" })
        .get(
            "/v1/manage/reviews/reported",
            async (context: any) => {
                const viewer = requireViewer(context.viewer) as Viewer
                const parsed = parseListQuery(recordOf(context.query), REPORTED_REVIEW_LIST)
                const result = await listReportedReviewPage(viewer, parsed)
                return {
                    data: result.reviews,
                    reviews: result.reviews,
                    page: result.page,
                }
            },
            {
                query: reportedQuery,
                auth: { staff: true },
                detail: {
                    tags: ["manage"],
                    summary: "Reviews reported by the community, region-scoped for moderators",
                },
            } as any,
        )
        .get(
            "/v1/manage/reviews/flagged",
            async (context: any) => {
                const viewer = requireViewer(context.viewer) as Viewer
                const parsed = parseListQuery(recordOf(context.query), REVIEW_MODERATION_LIST)
                const result = await listReviewsForModeration(viewer, parsed, "flagged")
                return {
                    data: result.data,
                    reviews: result.data,
                    page: result.page,
                }
            },
            {
                query: flaggedQuery,
                auth: { staff: true },
                detail: {
                    tags: ["manage"],
                    summary: "Flagged reviews, region-scoped for moderators",
                },
            } as any,
        )
        .get(
            "/v1/manage/reviews/moderation",
            async (context: any) => {
                const viewer = requireViewer(context.viewer) as Viewer
                const query = recordOf(context.query)
                const parsed = parseListQuery(query, REVIEW_MODERATION_LIST)
                const rawStatus =
                    typeof query.status === "string" && query.status !== ""
                        ? query.status
                        : undefined
                if (
                    rawStatus !== undefined &&
                    !(REVIEW_MODERATION_STATUSES as readonly string[]).includes(rawStatus)
                ) {
                    throw new ApiError("validation_failed", {
                        details: {
                            issues: [
                                {
                                    path: "status",
                                    message: `Status must be one of: ${REVIEW_MODERATION_STATUSES.join(", ")}.`,
                                },
                            ],
                        },
                    })
                }
                const result = await listReviewsForModeration(
                    viewer,
                    parsed,
                    rawStatus as ReviewModerationStatus | undefined,
                )
                return {
                    data: result.data,
                    reviews: result.data,
                    page: result.page,
                }
            },
            {
                query: moderationReviewsQuery,
                auth: { staff: true },
                detail: {
                    tags: ["manage"],
                    summary: "Reviews in the moderation queue, region-scoped for moderators",
                },
            } as any,
        )
        .post(
            "/v1/manage/reviews/:id/moderate",
            async (context: any) => {
                const viewer = requireViewer(context.viewer) as Viewer
                const body = recordOf(context.body)
                const rawStatus = String(body.status ?? "")
                if (
                    !(REVIEW_MODERATION_STATUSES as readonly string[]).includes(rawStatus)
                ) {
                    throw new ApiError("validation_failed", {
                        details: {
                            issues: [
                                {
                                    path: "status",
                                    message: `Status must be one of: ${REVIEW_MODERATION_STATUSES.join(", ")}.`,
                                },
                            ],
                        },
                    })
                }
                return moderateReview({
                    viewer,
                    reviewId: String(context.params?.id ?? ""),
                    status: rawStatus as ReviewModerationStatus,
                    userAgent: userAgentOf(context.request),
                })
            },
            {
                body: moderateBody,
                auth: {
                    staff: true,
                    region: ({ params }: { params: { id?: string } }) =>
                        getReviewCafeRegion(String(params.id ?? "")),
                },
                detail: {
                    tags: ["manage"],
                    summary: "Moderate a review's status",
                },
            } as any,
        )
        .delete(
            "/v1/manage/reviews/:id",
            async (context: any) => {
                const viewer = requireViewer(context.viewer) as Viewer
                return deleteReviewAsAdmin({
                    viewer,
                    reviewId: String(context.params?.id ?? ""),
                    userAgent: userAgentOf(context.request),
                })
            },
            {
                auth: {
                    staff: true,
                    region: ({ params }: { params: { id?: string } }) =>
                        getReviewCafeRegion(String(params.id ?? "")),
                },
                detail: {
                    tags: ["manage"],
                    summary: "Delete a review",
                },
            } as any,
        )
        .get(
            "/v1/manage/moderation/posts",
            async (context: any) => {
                const viewer = requireViewer(context.viewer) as Viewer
                const parsed = parseListQuery(recordOf(context.query), MODERATION_POST_LIST)
                const result = await listPendingCommunityPosts(viewer, parsed)
                return {
                    data: result.posts,
                    posts: result.posts,
                    page: result.page,
                }
            },
            {
                query: moderationPostsQuery,
                auth: { staff: true },
                detail: {
                    tags: ["manage"],
                    summary: "Community posts awaiting moderation",
                },
            } as any,
        )
        .post(
            "/v1/manage/moderation/posts/:id/reject",
            async (context: any) => {
                const viewer = requireViewer(context.viewer) as Viewer
                const body = recordOf(context.body)
                return rejectCommunityPost({
                    viewer,
                    postId: String(context.params?.id ?? ""),
                    reason: String(body.reason ?? ""),
                    userAgent: userAgentOf(context.request),
                })
            },
            {
                body: rejectBody,
                auth: { staff: true },
                detail: {
                    tags: ["manage"],
                    summary: "Reject a community post with a reason",
                },
            } as any,
        )
        .get(
            "/v1/manage/moderation/stats",
            async (context: any) => {
                const viewer = requireViewer(context.viewer) as Viewer
                return getModerationStats(viewer)
            },
            {
                auth: { staff: true },
                detail: {
                    tags: ["manage"],
                    summary: "Moderation queue statistics",
                },
            } as any,
        )
        .get(
            "/v1/manage/blog/reports",
            async (context: any) => {
                const viewer = requireViewer(context.viewer) as Viewer
                const query = recordOf(context.query)
                const parsed = parseListQuery(query, BLOG_REPORT_LIST)
                const rawStatus =
                    typeof query.status === "string" && query.status !== ""
                        ? query.status
                        : undefined
                if (
                    rawStatus !== undefined &&
                    !(BLOG_REPORT_STATUSES as readonly string[]).includes(rawStatus)
                ) {
                    throw new ApiError("validation_failed", {
                        details: {
                            issues: [
                                {
                                    path: "status",
                                    message: `Status must be one of: ${BLOG_REPORT_STATUSES.join(", ")}.`,
                                },
                            ],
                        },
                    })
                }
                const result = await listBlogReports(
                    viewer,
                    parsed,
                    rawStatus as BlogReportStatus | undefined,
                )
                return {
                    data: result.reports,
                    reports: result.reports,
                    page: result.page,
                }
            },
            {
                query: blogReportsQuery,
                auth: { staff: true },
                detail: {
                    tags: ["manage"],
                    summary: "Blog reports awaiting resolution",
                },
            } as any,
        )
        .post(
            "/v1/manage/blog/reports/:id/resolve",
            async (context: any) => {
                const viewer = requireViewer(context.viewer) as Viewer
                const body = recordOf(context.body)
                const resolution = String(body.resolution ?? "")
                if (!(REPORT_RESOLUTIONS as readonly string[]).includes(resolution)) {
                    throw new ApiError("validation_failed", {
                        details: {
                            issues: [
                                {
                                    path: "resolution",
                                    message: `Resolution must be one of: ${REPORT_RESOLUTIONS.join(", ")}.`,
                                },
                            ],
                        },
                    })
                }
                return resolveBlogReport({
                    viewer,
                    reportId: String(context.params?.id ?? ""),
                    resolution: resolution as ReportResolution,
                    adminNotes:
                        typeof body.admin_notes === "string" ? body.admin_notes : null,
                    userAgent: userAgentOf(context.request),
                })
            },
            {
                body: resolveBody,
                auth: { staff: true },
                detail: {
                    tags: ["manage"],
                    summary: "Resolve a blog report and optionally archive its post",
                },
            } as any,
        )
        .post(
            "/v1/manage/blog/posts/:id/archive",
            async (context: any) => {
                const viewer = requireViewer(context.viewer) as Viewer
                return archiveBlogPostForModeration({
                    viewer,
                    postId: String(context.params?.id ?? ""),
                    userAgent: userAgentOf(context.request),
                })
            },
            {
                auth: { staff: true },
                detail: {
                    tags: ["manage"],
                    summary: "Archive a blog post for moderation",
                },
            } as any,
        )
}
