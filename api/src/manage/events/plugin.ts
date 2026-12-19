import { Elysia } from "elysia"
import { ApiError } from "../../contract/errors"
import type { Viewer } from "../../identity/types"
import { apiPath } from "../../platform"
import { parsePagination } from "../events-blog/shared"
import {
    approveCommunityEvent,
    cancelEvent,
    createEvent,
    deleteEvent,
    listAdminEvents,
    listCafeEvents,
    listPendingEvents,
    publishEvent,
    rejectCommunityEvent,
    updateEvent,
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

function queryString(value: unknown): string | undefined {
    return typeof value === "string" ? value : undefined
}

function registerManageEventsRoutes(host: ManageRouteHost) {
    host.get(
        apiPath("/manage/events/pending"),
        () => listPendingEvents(),
        {
            auth: { staff: true },
            detail: {
                tags: ["manage"],
                summary: "Pending community event submissions",
            },
        },
    )
    host.get(
        apiPath("/manage/events/cafe/:slug"),
        (context) => listCafeEvents(context.params.slug ?? ""),
        {
            auth: { staff: true },
            detail: {
                tags: ["manage"],
                summary: "Events attached to a cafe",
            },
        },
    )
    host.get(
        apiPath("/manage/events"),
        (context) => {
            const pagination = parsePagination(context.query)
            return listAdminEvents({
                ...pagination,
                status: queryString(context.query.status),
                search: queryString(context.query.search),
            })
        },
        {
            auth: { staff: true },
            detail: {
                tags: ["manage"],
                summary: "All events for administration",
            },
        },
    )
    host.post(
        apiPath("/manage/events"),
        async (context) => {
            const viewer = requireViewer(context.viewer)
            const event = await createEvent(context.body, viewer.id)
            if (context.set) context.set.status = 201
            return { success: true, event }
        },
        {
            auth: { staff: true },
            detail: {
                tags: ["manage"],
                summary: "Create an event as staff",
            },
        },
    )
    host.patch(
        apiPath("/manage/events/:id"),
        async (context) => {
            const viewer = requireViewer(context.viewer)
            const event = await updateEvent(context.params.id ?? "", context.body, viewer.id)
            return { success: true, event }
        },
        {
            auth: { staff: true },
            detail: {
                tags: ["manage"],
                summary: "Edit an event without changing its status",
            },
        },
    )
    host.delete(
        apiPath("/manage/events/:id"),
        async (context) => {
            const viewer = requireViewer(context.viewer)
            return deleteEvent(context.params.id ?? "", viewer.id)
        },
        {
            auth: { staff: true },
            detail: {
                tags: ["manage"],
                summary: "Delete an event as staff",
            },
        },
    )
    host.post(
        apiPath("/manage/events/:id/approve"),
        async (context) => {
            const viewer = requireViewer(context.viewer)
            const event = await approveCommunityEvent(context.params.id ?? "", viewer.id)
            return { success: true, event }
        },
        {
            auth: { staff: true },
            detail: {
                tags: ["manage"],
                summary: "Approve a pending community event",
            },
        },
    )
    host.post(
        apiPath("/manage/events/:id/reject"),
        async (context) => {
            const viewer = requireViewer(context.viewer)
            return rejectCommunityEvent(context.params.id ?? "", context.body, viewer.id)
        },
        {
            auth: { staff: true },
            detail: {
                tags: ["manage"],
                summary: "Reject a pending community event",
            },
        },
    )
    host.post(
        apiPath("/manage/events/:id/publish"),
        async (context) => {
            const viewer = requireViewer(context.viewer)
            const event = await publishEvent(context.params.id ?? "", viewer.id)
            return { success: true, event }
        },
        {
            auth: { staff: true },
            detail: {
                tags: ["manage"],
                summary: "Publish an event as staff",
            },
        },
    )
    host.post(
        apiPath("/manage/events/:id/cancel"),
        async (context) => {
            const viewer = requireViewer(context.viewer)
            const event = await cancelEvent(context.params.id ?? "", viewer.id)
            return { success: true, event }
        },
        {
            auth: { staff: true },
            detail: {
                tags: ["manage"],
                summary: "Cancel an event as staff",
            },
        },
    )
}

export function manageEventsPlugin() {
    const app = new Elysia({ name: "grounds-manage-events" })
    registerManageEventsRoutes(app as unknown as ManageRouteHost)
    return app
}
