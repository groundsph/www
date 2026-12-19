import { t } from "elysia"
import { ApiError } from "../contract/errors"
import { failValidation } from "../query"
import { apiPath } from "../platform"
import type { Viewer } from "../identity"
import {
    eventListQuerySchema,
    eventListResponseSchema,
    eventMonthQuerySchema,
    eventResponseSchema,
    eventSubmissionBodySchema,
    eventUpcomingQuerySchema,
    getPublicEventById,
    listEventsForMonth,
    listPublicEvents,
    listUpcomingEvents,
    submitCommunityEvent,
} from "./events"

export {
    EVENT_LIST,
    EVENT_SORTS,
    getPublicEventById,
    listEventsForMonth,
    listPublicEvents,
    listUpcomingEvents,
    submitCommunityEvent,
    type CommunityEvent,
    type CommunityEventSubmissionInput,
    type EventStatus,
} from "./events"
export {
    MANILA_OFFSET_MS,
    getManilaMonthWindow,
    parseManilaYearMonth,
    type ManilaMonthWindow,
} from "./manila-month"

type RouteContext = {
    params: Record<string, string | undefined>
    query: Record<string, unknown>
    body: unknown
    viewer?: Viewer | null
}

interface RouteHost {
    get(
        path: string,
        handler: (context: RouteContext) => unknown,
        options?: Record<string, unknown>,
    ): unknown
    post(
        path: string,
        handler: (context: RouteContext) => unknown,
        options?: Record<string, unknown>,
    ): unknown
}

function parseLimit(value: unknown, fallback: number): number {
    if (value === undefined || value === null || value === "") return fallback
    const parsed = typeof value === "number" ? value : Number(value)
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
        failValidation("limit", "Limit must be an integer between 1 and 100.")
    }
    return parsed
}

/**
 * Register the public and signed-in community events surface.
 *
 * Routes declare their auth requirement through the guard macro so the guard
 * boundary is the single source of truth: reads are public, submissions need a
 * session, and no status transition is reachable from this surface.
 */
export function registerCommunityEvents(app: unknown): void {
    const host = app as RouteHost

    host.get(
        apiPath("/community/events/upcoming"),
        async (context) => {
            const contextQuery = context.query as { limit?: string }
            const limit = parseLimit(contextQuery.limit, 10)
            return listUpcomingEvents(limit)
        },
        {
            query: eventUpcomingQuerySchema,
            response: { 200: t.Array(eventResponseSchema) },
            auth: "public",
            detail: {
                tags: ["community"],
                summary: "Upcoming published community events",
            },
        },
    )

    host.get(
        apiPath("/community/events/month"),
        async (context) => listEventsForMonth(context.query),
        {
            query: eventMonthQuerySchema,
            response: { 200: t.Array(eventResponseSchema) },
            auth: "public",
            detail: {
                tags: ["community"],
                summary: "Published community events for a Manila calendar month",
            },
        },
    )

    host.get(
        apiPath("/community/events"),
        async (context) => listPublicEvents(context.query),
        {
            query: eventListQuerySchema,
            response: { 200: eventListResponseSchema },
            auth: "public",
            detail: {
                tags: ["community"],
                summary: "Published community events with filters",
            },
        },
    )

    host.post(
        apiPath("/community/events/submissions"),
        async (context) => {
            const viewer = context.viewer
            if (!viewer) throw new ApiError("unauthenticated")
            const contextSet = context as { set?: { status?: number | string } }
            if (contextSet.set) contextSet.set.status = 201
            return submitCommunityEvent(
                context.body as Parameters<typeof submitCommunityEvent>[0],
                viewer,
            )
        },
        {
            body: eventSubmissionBodySchema,
            response: { 201: eventResponseSchema },
            auth: "session",
            detail: {
                tags: ["community"],
                summary: "Submit a community event for moderation or staff publication",
            },
        },
    )

    host.get(
        apiPath("/community/events/:id"),
        async (context) => getPublicEventById(context.params.id ?? ""),
        {
            params: t.Object({ id: t.String() }),
            response: { 200: eventResponseSchema },
            auth: "public",
            detail: {
                tags: ["community"],
                summary: "A published community event by id",
            },
        },
    )
}
