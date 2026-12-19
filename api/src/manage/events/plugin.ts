import { Elysia, t } from "elysia"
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

const eventStatusSchema = t.Union([
    t.Literal("pending"),
    t.Literal("draft"),
    t.Literal("published"),
    t.Literal("cancelled"),
])

const nullableString = t.Union([t.String(), t.Null()])

const eventSchema = t.Object({
    id: t.String(),
    title: t.String(),
    description: nullableString,
    start_date: t.String(),
    end_date: nullableString,
    location_name: nullableString,
    address: nullableString,
    city: nullableString,
    province: nullableString,
    region: nullableString,
    cafe_id: nullableString,
    image_url: nullableString,
    ticket_link: nullableString,
    is_national: t.Boolean(),
    status: eventStatusSchema,
    created_by: nullableString,
    created_at: t.String(),
    updated_at: t.String(),
})

const eventQueueResponseSchema = t.Object({
    data: t.Array(eventSchema),
    events: t.Array(eventSchema),
    total: t.Number(),
})

const eventListResponseSchema = t.Object({
    data: t.Array(eventSchema),
    events: t.Array(eventSchema),
    total: t.Number(),
    page: t.Number(),
    page_size: t.Number(),
    has_more: t.Boolean(),
})

const eventMutationResponseSchema = t.Object({
    success: t.Boolean(),
    event: eventSchema,
})

const eventDeleteResponseSchema = t.Object({
    success: t.Boolean(),
    id: t.String(),
})

const eventRejectResponseSchema = t.Object({
    success: t.Boolean(),
    event_id: t.String(),
    rejected: t.Boolean(),
    title: t.String(),
    reason: t.String(),
})

const paginationQueryFields = {
    page: t.Optional(t.Numeric({ minimum: 1 })),
    page_size: t.Optional(t.Numeric({ minimum: 1, maximum: 100 })),
    limit: t.Optional(t.Numeric({ minimum: 1, maximum: 100 })),
    pageSize: t.Optional(t.Numeric({ minimum: 1, maximum: 100 })),
}

const listEventsQuerySchema = t.Object({
    ...paginationQueryFields,
    status: t.Optional(t.String()),
    search: t.Optional(t.String()),
})

const idParamsSchema = t.Object({ id: t.String() })
const slugParamsSchema = t.Object({ slug: t.String() })

const createEventBodySchema = t.Object({
    title: t.String({ minLength: 1 }),
    description: t.Optional(nullableString),
    start_date: t.String(),
    end_date: t.Optional(nullableString),
    location_name: t.Optional(nullableString),
    address: t.Optional(nullableString),
    city: t.Optional(nullableString),
    province: t.Optional(nullableString),
    region: t.Optional(nullableString),
    cafe_id: t.Optional(nullableString),
    image_url: t.Optional(nullableString),
    ticket_link: t.Optional(nullableString),
    is_national: t.Optional(t.Boolean()),
    status: t.Optional(eventStatusSchema),
})

const updateEventBodySchema = t.Object({
    title: t.Optional(t.String({ minLength: 1 })),
    description: t.Optional(nullableString),
    start_date: t.Optional(t.String()),
    end_date: t.Optional(nullableString),
    location_name: t.Optional(nullableString),
    address: t.Optional(nullableString),
    city: t.Optional(nullableString),
    province: t.Optional(nullableString),
    region: t.Optional(nullableString),
    cafe_id: t.Optional(nullableString),
    image_url: t.Optional(nullableString),
    ticket_link: t.Optional(nullableString),
    is_national: t.Optional(t.Boolean()),
    status: t.Optional(t.String()),
})

const rejectEventBodySchema = t.Optional(
    t.Object({
        reason: t.Optional(t.Union([t.String(), t.Null()])),
    }),
)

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
            response: { 200: eventQueueResponseSchema },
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
            params: slugParamsSchema,
            response: { 200: eventQueueResponseSchema },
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
            query: listEventsQuerySchema,
            response: { 200: eventListResponseSchema },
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
            body: createEventBodySchema,
            response: { 201: eventMutationResponseSchema },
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
            params: idParamsSchema,
            body: updateEventBodySchema,
            response: { 200: eventMutationResponseSchema },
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
            params: idParamsSchema,
            response: { 200: eventDeleteResponseSchema },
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
            params: idParamsSchema,
            response: { 200: eventMutationResponseSchema },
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
            params: idParamsSchema,
            body: rejectEventBodySchema,
            response: { 200: eventRejectResponseSchema },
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
            params: idParamsSchema,
            response: { 200: eventMutationResponseSchema },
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
            params: idParamsSchema,
            response: { 200: eventMutationResponseSchema },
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
