import { Elysia, t } from "elysia"
import { ApiError } from "../contract/errors"
import type { Viewer } from "../identity/types"
import { apiPath } from "../platform"
import { listQuerySchema, parseListQuery } from "../query"
import {
    BLOG_LIST,
    BLOG_CATEGORIES,
    createCommunityPost,
    getPublishedPostBySlug,
    incrementViewCount,
    listFeaturedPosts,
    listPublishedPosts,
    reportBlogPost,
    type BlogCategoryValue,
} from "./repository"
import {
    BLOG_REPORT_RATE_LIMIT,
    BLOG_VIEW_RATE_LIMIT,
} from "./rates"

interface RouteHeaders {
    [key: string]: string | number | undefined
}

interface BlogRouteContext {
    params: Record<string, string>
    query: Record<string, unknown>
    body: unknown
    viewer: Viewer | null
    set: { headers: RouteHeaders; status?: number | string }
}

interface BlogRouteOptions {
    auth: "public" | "session"
    query?: unknown
    body?: unknown
    response?: unknown
    rateLimit?: typeof BLOG_VIEW_RATE_LIMIT | typeof BLOG_REPORT_RATE_LIMIT
    detail?: { tags: string[]; summary: string }
}

interface BlogRouteRegistrar {
    get(
        path: string,
        handler: (context: any) => unknown | Promise<unknown>,
        options: BlogRouteOptions,
    ): unknown
    post(
        path: string,
        handler: (context: any) => unknown | Promise<unknown>,
        options: BlogRouteOptions,
    ): unknown
}

function recordOf(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {}
    return value as Record<string, unknown>
}

function requireViewer(viewer: Viewer | null | undefined): Viewer {
    if (!viewer) throw new ApiError("unauthenticated")
    return viewer
}

function parseBooleanFilter(
    value: unknown,
    field: string,
): boolean | undefined {
    if (value === undefined) return undefined
    if (typeof value === "boolean") return value
    if (typeof value === "string") {
        if (value === "true") return true
        if (value === "false") return false
    }
    throw new ApiError("validation_failed", {
        details: {
            issues: [{ path: field, message: `${field} must be true or false.` }],
        },
    })
}

function optionalString(value: unknown): string | undefined {
    return typeof value === "string" && value.trim() !== ""
        ? value.trim()
        : undefined
}

const listQuery = listQuerySchema({
    list: BLOG_LIST,
    filters: {
        category: t.Optional(
            t.String({
                maxLength: 32,
                description: `Blog category filter: ${BLOG_CATEGORIES.join(", ")}.`,
            }),
        ),
        cafe_id: t.Optional(t.String({ maxLength: 64 })),
        search: t.Optional(t.String({ maxLength: 200 })),
        featured: t.Optional(t.String({ maxLength: 16 })),
    },
})

const featuredQuery = t.Object({
    limit: t.Optional(t.String({ maxLength: 8 })),
})

const communityPostBody = t.Object({
    title: t.String({ minLength: 1, maxLength: 300 }),
    excerpt: t.Optional(t.Union([t.String({ maxLength: 2000 }), t.Null()])),
    content: t.Optional(t.String({ maxLength: 200_000 })),
    cover_image: t.Optional(t.Union([t.String({ maxLength: 2048 }), t.Null()])),
    blocks: t.Optional(t.Union([t.Array(t.Any()), t.Null()])),
    images: t.Optional(t.Array(t.String({ maxLength: 2048 }))),
})

const reportBody = t.Object({
    reason: t.String({
        minLength: 1,
        maxLength: 32,
        description:
            "Why the post is being reported: spam, harassment, misinformation, inappropriate, copyright or other.",
    }),
    details: t.Optional(t.Union([t.String({ maxLength: 4000 }), t.Null()])),
    blog_post_id: t.Optional(t.String({ maxLength: 64 })),
})

const nullableString = t.Union([t.String(), t.Null()])
const nullableNumber = t.Union([t.Number(), t.Null()])
const nullableStringArray = t.Union([t.Array(t.String()), t.Null()])

const blogAuthorSchema = t.Object({
    id: t.String(),
    display_name: t.String(),
    avatar_url: nullableString,
    is_supporter: t.Optional(t.Boolean()),
    username: t.String(),
})

const blogCafeSchema = t.Object({
    id: t.String(),
    name: t.String(),
    slug: t.String(),
    thumbnail: t.String(),
    average_rating: nullableNumber,
})

const blogPostSchema = t.Object({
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
    author: t.Union([blogAuthorSchema, t.Null()]),
    cafe: t.Union([blogCafeSchema, t.Null()]),
})

const blogPageSchema = t.Object({
    next_cursor: nullableString,
    has_more: t.Boolean(),
    limit: t.Number(),
})

const blogListResponseSchema = t.Object({
    data: t.Array(blogPostSchema),
    posts: t.Array(blogPostSchema),
    page: blogPageSchema,
})

const blogFeaturedResponseSchema = t.Object({
    data: t.Array(blogPostSchema),
    posts: t.Array(blogPostSchema),
    count: t.Number(),
})

const blogCommunityPostResponseSchema = t.Object({
    success: t.Boolean(),
    id: t.String(),
    slug: t.String(),
    status: nullableString,
    category: nullableString,
    post: blogPostSchema,
})

const blogViewResponseSchema = t.Object({
    success: t.Boolean(),
    post_id: t.String(),
    views_count: t.Number(),
})

const blogReportResponseSchema = t.Object({
    success: t.Boolean(),
    report_id: t.String(),
    post_id: t.String(),
    status: t.String(),
})

export function registerBlogRoutes(app: BlogRouteRegistrar) {
    app.get(
        apiPath("/blog/posts"),
        async (context: BlogRouteContext) => {
            const query = recordOf(context.query)
            const parsed = parseListQuery(query, BLOG_LIST)
            const featured = parseBooleanFilter(query.featured, "featured")
            const category = optionalString(query.category) as
                | BlogCategoryValue
                | undefined
            if (category && !BLOG_CATEGORIES.includes(category)) {
                throw new ApiError("validation_failed", {
                    details: {
                        issues: [
                            {
                                path: "category",
                                message: `Category must be one of: ${BLOG_CATEGORIES.join(", ")}.`,
                            },
                        ],
                    },
                })
            }
            const result = await listPublishedPosts({
                parsed,
                category,
                cafeId: optionalString(query.cafe_id) ?? null,
                search: optionalString(query.search) ?? null,
                featured,
            })
            context.set.headers["cache-control"] = "public, max-age=30"
            return {
                data: result.posts,
                posts: result.posts,
                page: result.page,
            }
        },
        {
            auth: "public",
            query: listQuery,
            response: { 200: blogListResponseSchema },
            detail: {
                tags: ["blog"],
                summary: "Published blog posts with stable cursor pagination",
            },
        },
    )

    app.get(
        apiPath("/blog/posts/featured"),
        async (context: BlogRouteContext) => {
            const query = recordOf(context.query)
            const rawLimit = query.limit
            let limit = 5
            if (rawLimit !== undefined && rawLimit !== "") {
                const parsed = Number(rawLimit)
                if (!Number.isInteger(parsed) || parsed < 1 || parsed > 50) {
                    throw new ApiError("validation_failed", {
                        details: {
                            issues: [
                                {
                                    path: "limit",
                                    message: "limit must be an integer between 1 and 50.",
                                },
                            ],
                        },
                    })
                }
                limit = parsed
            }
            const posts = await listFeaturedPosts(limit)
            context.set.headers["cache-control"] = "public, max-age=30"
            return { data: posts, posts, count: posts.length }
        },
        {
            auth: "public",
            query: featuredQuery,
            response: { 200: blogFeaturedResponseSchema },
            detail: {
                tags: ["blog"],
                summary: "Featured published blog posts",
            },
        },
    )

    app.post(
        apiPath("/blog/posts/community"),
        async (context: BlogRouteContext) => {
            const viewer = requireViewer(context.viewer)
            const body = recordOf(context.body)
            const post = await createCommunityPost({
                authorId: viewer.id,
                title: String(body.title ?? ""),
                excerpt:
                    typeof body.excerpt === "string" ? body.excerpt : null,
                content:
                    typeof body.content === "string" ? body.content : null,
                coverImage:
                    typeof body.cover_image === "string"
                        ? body.cover_image
                        : null,
                blocks: body.blocks,
                images: Array.isArray(body.images)
                    ? body.images.filter(
                          (value): value is string =>
                              typeof value === "string",
                      )
                    : [],
            })
            context.set.status = 201
            return {
                success: true,
                id: post.id,
                slug: post.slug,
                status: post.status,
                category: post.category,
                post,
            }
        },
        {
            auth: "session",
            body: communityPostBody,
            response: { 201: blogCommunityPostResponseSchema },
            detail: {
                tags: ["blog"],
                summary: "Submit a community blog post for moderation",
            },
        },
    )

    app.post(
        apiPath("/blog/posts/:id/view"),
        async (context: BlogRouteContext) => {
            const postId = String(context.params?.id ?? "")
            const viewsCount = await incrementViewCount(postId)
            if (viewsCount === null) throw new ApiError("not_found")
            return {
                success: true,
                post_id: postId,
                views_count: viewsCount,
            }
        },
        {
            auth: "public",
            rateLimit: BLOG_VIEW_RATE_LIMIT,
            response: { 200: blogViewResponseSchema },
            detail: {
                tags: ["blog"],
                summary: "Increment a published post's view count",
            },
        },
    )

    app.post(
        apiPath("/blog/posts/:id/reports"),
        async (context: BlogRouteContext) => {
            const viewer = requireViewer(context.viewer)
            const body = recordOf(context.body)
            const postId = String(context.params?.id ?? "")
            const report = await reportBlogPost({
                postId,
                reporterId: viewer.id,
                reason: String(body.reason ?? ""),
                details:
                    typeof body.details === "string" ? body.details : null,
            })
            context.set.status = 201
            return {
                success: true,
                report_id: report.id,
                post_id: postId,
                status: report.status,
            }
        },
        {
            auth: "session",
            body: reportBody,
            rateLimit: BLOG_REPORT_RATE_LIMIT,
            response: { 201: blogReportResponseSchema },
            detail: {
                tags: ["blog"],
                summary: "Report a blog post",
            },
        },
    )

    app.get(
        apiPath("/blog/posts/:slug"),
        async (context: BlogRouteContext) => {
            const slug = String(context.params?.slug ?? "")
            const post = await getPublishedPostBySlug(slug)
            if (!post) throw new ApiError("not_found")
            context.set.headers["cache-control"] = "public, max-age=30"
            return post
        },
        {
            auth: "public",
            response: { 200: blogPostSchema },
            detail: {
                tags: ["blog"],
                summary: "Read a published blog post by slug",
            },
        },
    )
}

export function blogPlugin() {
    const app = new Elysia({ name: "grounds-blog" })
    registerBlogRoutes(app as unknown as BlogRouteRegistrar)
    return app
}
