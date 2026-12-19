import { t } from "elysia"
import { and, count, eq } from "drizzle-orm"
import { notifications } from "@/db/schema"
import { getDatabase } from "../db"
import { ApiError } from "../contract/errors"
import type { Viewer } from "../identity"
import { apiPath } from "../platform"
import {
    buildPage,
    defineList,
    defineSorts,
    keysetAfter,
    keysetOrderBy,
    listQuerySchema,
    parseListQuery,
} from "../query"
import type { RouteRegistrar } from "./types"

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const NOTIFICATION_SORTS = defineSorts({
    newest: { direction: "desc" },
})

const NOTIFICATION_LIST = defineList({
    sorts: NOTIFICATION_SORTS,
    defaultSort: "newest",
    defaultLimit: 50,
    maxLimit: 100,
})

const notificationQuerySchema = listQuerySchema({ list: NOTIFICATION_LIST })

const notificationSchema = t.Object({
    id: t.String(),
    type: t.String(),
    title: t.String(),
    message: t.String(),
    data: t.Any(),
    read: t.Boolean(),
    created_at: t.String(),
})

const notificationPageSchema = t.Object({
    next_cursor: t.Union([t.String(), t.Null()]),
    has_more: t.Boolean(),
    limit: t.Number(),
})

const notificationListResponseSchema = t.Object({
    data: t.Array(notificationSchema),
    page: notificationPageSchema,
})

const unreadCountResponseSchema = t.Object({ count: t.Number() })
const markReadResponseSchema = t.Object({
    id: t.String(),
    read: t.Boolean(),
})
const markAllReadResponseSchema = t.Object({ updated_count: t.Number() })

function requireViewer(viewer: Viewer | null): Viewer {
    if (!viewer) throw new ApiError("unauthenticated")
    return viewer
}

interface NotificationRow {
    id: string
    type: string
    title: string
    message: string
    data: unknown
    read: boolean | null
    createdAt: Date | null
}

function serializeNotification(row: NotificationRow) {
    return {
        id: row.id,
        type: row.type,
        title: row.title,
        message: row.message,
        data: (row.data as Record<string, unknown> | null) ?? null,
        read: row.read ?? false,
        created_at: (row.createdAt ?? new Date()).toISOString(),
    }
}

export async function listNotifications(
    userId: string,
    query: Record<string, unknown>,
) {
    const db = getDatabase()
    const parsed = parseListQuery(query, NOTIFICATION_LIST)
    const cursorCondition = parsed.cursor
        ? keysetAfter(notifications.createdAt, notifications.id, parsed.cursor)
        : undefined
    const rows = await db
        .select({
            id: notifications.id,
            type: notifications.type,
            title: notifications.title,
            message: notifications.message,
            data: notifications.data,
            read: notifications.read,
            createdAt: notifications.createdAt,
        })
        .from(notifications)
        .where(and(eq(notifications.userId, userId), cursorCondition))
        .orderBy(
            ...keysetOrderBy(
                notifications.createdAt,
                notifications.id,
                parsed.direction,
            ),
        )
        .limit(parsed.limit + 1)

    return buildPage(rows, parsed.limit, (row) => ({
        sort: parsed.sort,
        direction: parsed.direction,
        value: (row.createdAt ?? new Date()).toISOString(),
        id: row.id,
    }))
}

export async function unreadNotificationCount(userId: string): Promise<number> {
    const db = getDatabase()
    const [row] = await db
        .select({ count: count() })
        .from(notifications)
        .where(
            and(
                eq(notifications.userId, userId),
                eq(notifications.read, false),
            ),
        )
    return Number(row?.count ?? 0)
}

export async function markNotificationRead(
    userId: string,
    notificationId: string,
) {
    if (!UUID_RE.test(notificationId)) throw new ApiError("not_found")
    const db = getDatabase()
    const [updated] = await db
        .update(notifications)
        .set({ read: true })
        .where(
            and(
                eq(notifications.id, notificationId),
                eq(notifications.userId, userId),
            ),
        )
        .returning({ id: notifications.id })
    if (!updated) throw new ApiError("not_found")
    return { id: updated.id, read: true }
}

export async function markAllNotificationsRead(userId: string) {
    const db = getDatabase()
    const updated = await db
        .update(notifications)
        .set({ read: true })
        .where(
            and(
                eq(notifications.userId, userId),
                eq(notifications.read, false),
            ),
        )
        .returning({ id: notifications.id })
    return { updated_count: updated.length }
}

export function registerNotificationRoutes(app: RouteRegistrar) {
    app.get(
        apiPath("/me/notifications"),
        async ({
            viewer,
            query,
        }: {
            viewer: Viewer | null
            query: Record<string, unknown>
        }) => {
            const current = requireViewer(viewer)
            const rows = await listNotifications(current.id, query)
            return {
                data: rows.data.map(serializeNotification),
                page: rows.page,
            }
        },
        {
            query: notificationQuerySchema,
            response: { 200: notificationListResponseSchema },
            auth: "session",
            detail: {
                tags: ["me"],
                summary: "The caller's own notifications",
            },
        },
    )

    app.get(
        apiPath("/me/notifications/unread-count"),
        async ({ viewer }: { viewer: Viewer | null }) => {
            const current = requireViewer(viewer)
            return { count: await unreadNotificationCount(current.id) }
        },
        {
            response: { 200: unreadCountResponseSchema },
            auth: "session",
            detail: {
                tags: ["me"],
                summary: "Count of the caller's unread notifications",
            },
        },
    )

    app.post(
        apiPath("/me/notifications/:id/read"),
        async ({
            viewer,
            params,
        }: {
            viewer: Viewer | null
            params: { id: string }
        }) => {
            const current = requireViewer(viewer)
            return markNotificationRead(current.id, params.id)
        },
        {
            response: { 200: markReadResponseSchema },
            auth: "session",
            detail: {
                tags: ["me"],
                summary: "Mark one of the caller's notifications read",
            },
        },
    )

    app.post(
        apiPath("/me/notifications/read-all"),
        async ({ viewer }: { viewer: Viewer | null }) => {
            const current = requireViewer(viewer)
            return markAllNotificationsRead(current.id)
        },
        {
            response: { 200: markAllReadResponseSchema },
            auth: "session",
            detail: {
                tags: ["me"],
                summary: "Mark all of the caller's notifications read",
            },
        },
    )
}
