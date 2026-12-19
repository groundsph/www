import { Elysia, t } from "elysia"
import { ApiError } from "../../contract/errors"
import type { Viewer } from "../../identity/types"
import { apiPath } from "../../platform"
import { parsePagination } from "../events-blog/shared"
import {
    approveBlogPost,
    createBlogPost,
    deleteBlogPost,
    getWriterBlogPost,
    listAdminBlogPosts,
    listWriterBlogPosts,
    setBlogFeatured,
    updateBlogPost,
} from "./repository"

interface ManageRouteContext {
    params: Record<string, string | undefined>
    query: Record<string, unknown>
    body: unknown
    viewer?: Viewer | null
    set?: { status?: number | string }
}

interface ManageRouteHost {
    get(
        path: string,
        handler: (context: ManageRouteContext) => unknown | Promise<unknown>,
        options: Record<string, unknown>,
    ): unknown
    post(
        path: string,
        handler: (context: ManageRouteContext) => unknown | Promise<unknown>,
        options: Record<string, unknown>,
    ): unknown
    patch(
        path: string,
        handler: (context: ManageRouteContext) => unknown | Promise<unknown>,
        options: Record<string, unknown>,
    ): unknown
    delete(
        path: string,
        handler: (context: ManageRouteContext) => unknown | Promise<unknown>,
        options: Record<string, unknown>,
    ): unknown
}

const blogStatusSchema = t.Union([
    t.Literal("pending"),
    t.Literal("draft"),
    t.Literal("published"),
    t.Literal("rejected"),
    t.Literal("archived"),
])

const blogCategorySchema = t.Union([
    t.Literal("news"),
    t.Literal("guides"),
    t.Literal("events"),
    t.Literal("promotions"),
    t.Literal("community"),
    t.Literal("cafe_update"),
])

const nullableString = t.Union([t.String(), t.Null()])
const nullableStringArray = t.Union([t.Array(t.String()), t.Null()])

const blogPostSchema = t.Object({
    id: t.String(),
    title: t.String(),
    slug: t.String(),
    excerpt: nullableString,
    content: t.String(),
    blocks: t.Any(),
    rejection_reason: nullableString,
    rejected_by: nullableString,
    rejected_at: nullableString,
    cover_image: nullableString,
    author_id: t.String(),
    cafe_id: nullableString,
    category: blogCategorySchema,
    status: blogStatusSchema,
    tags: nullableStringArray,
    images: nullableStringArray,
    tagged_cafe_ids: nullableStringArray,
    crawl_id: nullableString,
    featured: t.Boolean(),
    views_count: t.Number(),
    published_at: nullableString,
    created_at: nullableString,
    updated_at: nullableString,
})

const blogListResponseSchema = t.Object({
    data: t.Array(blogPostSchema),
    posts: t.Array(blogPostSchema),
    total: t.Number(),
    page: t.Number(),
    page_size: t.Number(),
    has_more: t.Boolean(),
})

const blogPostMutationResponseSchema = t.Object({
    success: t.Boolean(),
    post: blogPostSchema,
})

const blogPostResponseSchema = t.Object({
    post: blogPostSchema,
})

const blogDeleteResponseSchema = t.Object({
    success: t.Boolean(),
    id: t.String(),
})

const listBlogQuerySchema = t.Object({
    page: t.Optional(t.Numeric({ minimum: 1 })),
    page_size: t.Optional(t.Numeric({ minimum: 1, maximum: 100 })),
    limit: t.Optional(t.Numeric({ minimum: 1, maximum: 100 })),
    pageSize: t.Optional(t.Numeric({ minimum: 1, maximum: 100 })),
    status: t.Optional(t.String()),
    category: t.Optional(t.String()),
    search: t.Optional(t.String()),
})

const idParamsSchema = t.Object({ id: t.String() })

const createBlogPostBodySchema = t.Object({
    title: t.String({ minLength: 1 }),
    slug: t.Optional(t.String()),
    excerpt: t.Optional(nullableString),
    content: t.Optional(t.String()),
    blocks: t.Optional(t.Union([t.Array(t.Any()), t.Null()])),
    cover_image: t.Optional(nullableString),
    cafe_id: t.Optional(nullableString),
    category: t.Optional(blogCategorySchema),
    status: t.Optional(blogStatusSchema),
    tags: t.Optional(nullableStringArray),
    images: t.Optional(nullableStringArray),
    tagged_cafe_ids: t.Optional(nullableStringArray),
    crawl_id: t.Optional(nullableString),
    featured: t.Optional(t.Boolean()),
})

const updateBlogPostBodySchema = t.Object({
    title: t.Optional(t.String({ minLength: 1 })),
    slug: t.Optional(t.String()),
    excerpt: t.Optional(nullableString),
    content: t.Optional(t.String()),
    blocks: t.Optional(t.Union([t.Array(t.Any()), t.Null()])),
    cover_image: t.Optional(nullableString),
    cafe_id: t.Optional(nullableString),
    category: t.Optional(blogCategorySchema),
    status: t.Optional(blogStatusSchema),
    tags: t.Optional(nullableStringArray),
    images: t.Optional(nullableStringArray),
    tagged_cafe_ids: t.Optional(nullableStringArray),
    crawl_id: t.Optional(nullableString),
    featured: t.Optional(t.Boolean()),
})

const featuredBlogPostBodySchema = t.Optional(
    t.Object({
        featured: t.Optional(t.Boolean()),
    }),
)

function requireViewer(viewer: Viewer | null | undefined): Viewer {
    if (!viewer) throw new ApiError("unauthenticated")
    return viewer
}

function requireWriter(viewer: Viewer | null | undefined): Viewer {
    const resolved = requireViewer(viewer)
    if (resolved.role !== "writer" && resolved.role !== "admin") {
        throw new ApiError("forbidden")
    }
    return resolved
}

function queryString(value: unknown): string | undefined {
    return typeof value === "string" ? value : undefined
}

function registerManageBlogRoutes(host: ManageRouteHost) {
    host.get(
        apiPath("/manage/blog/writer-posts"),
        (context) => {
            const viewer = requireWriter(context.viewer)
            const pagination = parsePagination(context.query)
            return listWriterBlogPosts({
                authorId: viewer.id,
                ...pagination,
                status: queryString(context.query.status),
                category: queryString(context.query.category),
                search: queryString(context.query.search),
            })
        },
        {
            query: listBlogQuerySchema,
            response: { 200: blogListResponseSchema },
            auth: "session",
            detail: {
                tags: ["manage"],
                summary: "The writer's own blog posts",
            },
        },
    )
    host.get(
        apiPath("/manage/blog/writer-posts/:id"),
        async (context) => {
            const viewer = requireWriter(context.viewer)
            const post = await getWriterBlogPost(viewer.id, context.params.id ?? "")
            return { post }
        },
        {
            params: idParamsSchema,
            response: { 200: blogPostResponseSchema },
            auth: "session",
            detail: {
                tags: ["manage"],
                summary: "One of the writer's own blog posts",
            },
        },
    )
    host.get(
        apiPath("/manage/blog/posts"),
        (context) => {
            const pagination = parsePagination(context.query)
            return listAdminBlogPosts({
                ...pagination,
                status: queryString(context.query.status),
                category: queryString(context.query.category),
                search: queryString(context.query.search),
            })
        },
        {
            query: listBlogQuerySchema,
            response: { 200: blogListResponseSchema },
            auth: { staff: true },
            detail: {
                tags: ["manage"],
                summary: "All blog posts for administration",
            },
        },
    )
    host.post(
        apiPath("/manage/blog/posts"),
        async (context) => {
            const viewer = requireViewer(context.viewer)
            const post = await createBlogPost(context.body, viewer.id)
            if (context.set) context.set.status = 201
            return { success: true, post }
        },
        {
            body: createBlogPostBodySchema,
            response: { 201: blogPostMutationResponseSchema },
            auth: { staff: true },
            detail: {
                tags: ["manage"],
                summary: "Create a blog post as staff",
            },
        },
    )
    host.patch(
        apiPath("/manage/blog/posts/:id"),
        async (context) => {
            const viewer = requireViewer(context.viewer)
            const post = await updateBlogPost(context.params.id ?? "", context.body, viewer.id)
            return { success: true, post }
        },
        {
            params: idParamsSchema,
            body: updateBlogPostBodySchema,
            response: { 200: blogPostMutationResponseSchema },
            auth: { staff: true },
            detail: {
                tags: ["manage"],
                summary: "Edit a blog post as staff",
            },
        },
    )
    host.delete(
        apiPath("/manage/blog/posts/:id"),
        async (context) => {
            const viewer = requireViewer(context.viewer)
            return deleteBlogPost(context.params.id ?? "", viewer.id)
        },
        {
            params: idParamsSchema,
            response: { 200: blogDeleteResponseSchema },
            auth: { staff: true },
            detail: {
                tags: ["manage"],
                summary: "Delete a blog post as staff",
            },
        },
    )
    host.post(
        apiPath("/manage/blog/posts/:id/approve"),
        async (context) => {
            const viewer = requireViewer(context.viewer)
            const post = await approveBlogPost(context.params.id ?? "", viewer.id)
            return { success: true, post }
        },
        {
            params: idParamsSchema,
            response: { 200: blogPostMutationResponseSchema },
            auth: { staff: true },
            detail: {
                tags: ["manage"],
                summary: "Approve a community blog post",
            },
        },
    )
    host.post(
        apiPath("/manage/blog/posts/:id/featured"),
        async (context) => {
            const viewer = requireViewer(context.viewer)
            const post = await setBlogFeatured(context.params.id ?? "", context.body, viewer.id)
            return { success: true, post }
        },
        {
            params: idParamsSchema,
            body: featuredBlogPostBodySchema,
            response: { 200: blogPostMutationResponseSchema },
            auth: { role: "admin" },
            detail: {
                tags: ["manage"],
                summary: "Feature or unfeature a blog post (admin only)",
            },
        },
    )
}

export function manageBlogPlugin() {
    const app = new Elysia({ name: "grounds-manage-blog" })
    registerManageBlogRoutes(app as unknown as ManageRouteHost)
    return app
}
