import { Elysia } from "elysia"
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
