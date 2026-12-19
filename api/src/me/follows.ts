import { t } from "elysia"
import { and, count, eq } from "drizzle-orm"
import { followRequests, user, userFollows } from "@/db/schema"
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

const FOLLOW_REQUEST_SORTS = defineSorts({
    newest: { direction: "desc" },
})

const FOLLOW_REQUEST_LIST = defineList({
    sorts: FOLLOW_REQUEST_SORTS,
    defaultSort: "newest",
    defaultLimit: 20,
    maxLimit: 100,
})

const followRequestQuerySchema = listQuerySchema({ list: FOLLOW_REQUEST_LIST })

const nullableString = t.Union([t.String(), t.Null()])

const followRequestSchema = t.Object({
    id: t.String(),
    requester: t.Object({
        id: t.String(),
        username: t.String(),
        display_name: t.String(),
        avatar_url: nullableString,
    }),
    created_at: t.String(),
})

const followRequestPageSchema = t.Object({
    next_cursor: nullableString,
    has_more: t.Boolean(),
    limit: t.Number(),
})

const followRequestListResponseSchema = t.Object({
    data: t.Array(followRequestSchema),
    page: followRequestPageSchema,
})

const followRequestCountResponseSchema = t.Object({ count: t.Number() })

const followRequestDecisionResponseSchema = t.Object({
    id: t.String(),
    status: t.String(),
})

const followResponseSchema = t.Object({
    following: t.Boolean(),
    requires_approval: t.Boolean(),
    request_id: nullableString,
})

const unfollowResponseSchema = t.Object({ following: t.Boolean() })

const followCountsResponseSchema = t.Object({
    followers: t.Number(),
    following: t.Number(),
})

const followRelationshipResponseSchema = t.Object({
    is_following: t.Boolean(),
    is_follower: t.Boolean(),
    has_pending_request: t.Boolean(),
    is_private: t.Boolean(),
})

function requireViewer(viewer: Viewer | null): Viewer {
    if (!viewer) throw new ApiError("unauthenticated")
    return viewer
}

interface TargetUser {
    id: string
    username: string | null
    isPrivate: boolean
}

async function resolveTargetUser(username: string): Promise<TargetUser> {
    const db = getDatabase()
    const [row] = await db
        .select({
            id: user.id,
            username: user.username,
            isPrivate: user.isPrivate,
        })
        .from(user)
        .where(eq(user.username, username))
        .limit(1)
    if (!row) throw new ApiError("not_found")
    return {
        id: row.id,
        username: row.username,
        isPrivate: row.isPrivate ?? false,
    }
}

function alreadyFollowingError(): never {
    throw new ApiError("validation_failed", {
        details: {
            issues: [{ path: "username", message: "Already following this user." }],
        },
    })
}

function pendingRequestError(): never {
    throw new ApiError("validation_failed", {
        details: {
            issues: [
                {
                    path: "username",
                    message: "Follow request already pending.",
                },
            ],
        },
    })
}

export async function followUserByUsername(
    viewer: Viewer,
    username: string,
) {
    const db = getDatabase()
    const target = await resolveTargetUser(username)
    if (viewer.id === target.id) {
        throw new ApiError("validation_failed", {
            details: {
                issues: [
                    { path: "username", message: "Cannot follow yourself." },
                ],
            },
        })
    }

    const [existingFollow] = await db
        .select({ id: userFollows.id })
        .from(userFollows)
        .where(
            and(
                eq(userFollows.followerId, viewer.id),
                eq(userFollows.followingId, target.id),
            ),
        )
        .limit(1)
    if (existingFollow) alreadyFollowingError()

    const [existingRequest] = await db
        .select({
            id: followRequests.id,
            status: followRequests.status,
        })
        .from(followRequests)
        .where(
            and(
                eq(followRequests.requesterId, viewer.id),
                eq(followRequests.targetId, target.id),
            ),
        )
        .limit(1)

    if (existingRequest) {
        if (existingRequest.status === "pending") pendingRequestError()
        // A declined request is re-sent by returning it to pending.
        await db
            .update(followRequests)
            .set({ status: "pending", updatedAt: new Date() })
            .where(eq(followRequests.id, existingRequest.id))
        return {
            following: false,
            requires_approval: true,
            request_id: existingRequest.id,
        }
    }

    if (target.isPrivate) {
        const [created] = await db
            .insert(followRequests)
            .values({
                requesterId: viewer.id,
                targetId: target.id,
                status: "pending",
            })
            .returning({ id: followRequests.id })
        return {
            following: false,
            requires_approval: true,
            request_id: created!.id,
        }
    }

    await db
        .insert(userFollows)
        .values({
            followerId: viewer.id,
            followingId: target.id,
        })
        .onConflictDoNothing()
    return {
        following: true,
        requires_approval: false,
        request_id: null,
    }
}

export async function unfollowUserByUsername(
    viewer: Viewer,
    username: string,
) {
    const db = getDatabase()
    const target = await resolveTargetUser(username)
    await db
        .delete(userFollows)
        .where(
            and(
                eq(userFollows.followerId, viewer.id),
                eq(userFollows.followingId, target.id),
            ),
        )
    return { following: false }
}

interface FollowRequestRow {
    id: string
    requesterId: string
    createdAt: Date | null
    requesterUsername: string | null
    requesterDisplayName: string
    requesterAvatarUrl: string | null
}

function serializeFollowRequest(row: FollowRequestRow) {
    return {
        id: row.id,
        requester: {
            id: row.requesterId,
            username: row.requesterUsername ?? "",
            display_name: row.requesterDisplayName,
            avatar_url: row.requesterAvatarUrl,
        },
        created_at: (row.createdAt ?? new Date()).toISOString(),
    }
}

export async function listFollowRequests(
    userId: string,
    query: Record<string, unknown>,
) {
    const db = getDatabase()
    const parsed = parseListQuery(query, FOLLOW_REQUEST_LIST)
    const cursorCondition = parsed.cursor
        ? keysetAfter(followRequests.createdAt, followRequests.id, parsed.cursor)
        : undefined
    const rows = await db
        .select({
            id: followRequests.id,
            requesterId: followRequests.requesterId,
            createdAt: followRequests.createdAt,
            requesterUsername: user.username,
            requesterDisplayName: user.name,
            requesterAvatarUrl: user.image,
        })
        .from(followRequests)
        .innerJoin(user, eq(followRequests.requesterId, user.id))
        .where(
            and(
                eq(followRequests.targetId, userId),
                eq(followRequests.status, "pending"),
                cursorCondition,
            ),
        )
        .orderBy(
            ...keysetOrderBy(
                followRequests.createdAt,
                followRequests.id,
                parsed.direction,
            ),
        )
        .limit(parsed.limit + 1)

    const page = buildPage(rows, parsed.limit, (row) => ({
        sort: parsed.sort,
        direction: parsed.direction,
        value: (row.createdAt ?? new Date()).toISOString(),
        id: row.id,
    }))
    return {
        data: page.data.map(serializeFollowRequest),
        page: page.page,
    }
}

export async function pendingFollowRequestCount(
    userId: string,
): Promise<number> {
    const db = getDatabase()
    const [row] = await db
        .select({ count: count() })
        .from(followRequests)
        .where(
            and(
                eq(followRequests.targetId, userId),
                eq(followRequests.status, "pending"),
            ),
        )
    return Number(row?.count ?? 0)
}

export async function acceptFollowRequest(
    viewer: Viewer,
    requestId: string,
) {
    if (!UUID_RE.test(requestId)) throw new ApiError("not_found")
    const db = getDatabase()
    const accepted = await db.transaction(async (tx) => {
        const [request] = await tx
            .select({
                id: followRequests.id,
                requesterId: followRequests.requesterId,
            })
            .from(followRequests)
            .where(
                and(
                    eq(followRequests.id, requestId),
                    eq(followRequests.targetId, viewer.id),
                    eq(followRequests.status, "pending"),
                ),
            )
            .limit(1)
        if (!request) return null

        await tx
            .insert(userFollows)
            .values({
                followerId: request.requesterId,
                followingId: viewer.id,
            })
            .onConflictDoNothing()
        await tx
            .update(followRequests)
            .set({ status: "accepted", updatedAt: new Date() })
            .where(eq(followRequests.id, requestId))
        return request
    })
    if (!accepted) throw new ApiError("not_found")
    return { id: requestId, status: "accepted" }
}

export async function declineFollowRequest(
    viewer: Viewer,
    requestId: string,
) {
    if (!UUID_RE.test(requestId)) throw new ApiError("not_found")
    const db = getDatabase()
    const updated = await db
        .update(followRequests)
        .set({ status: "declined", updatedAt: new Date() })
        .where(
            and(
                eq(followRequests.id, requestId),
                eq(followRequests.targetId, viewer.id),
                eq(followRequests.status, "pending"),
            ),
        )
        .returning({ id: followRequests.id })
    if (updated.length === 0) throw new ApiError("not_found")
    return { id: requestId, status: "declined" }
}

export async function followCountsForUsername(username: string) {
    const db = getDatabase()
    const target = await resolveTargetUser(username)
    const [[followersRow], [followingRow]] = await Promise.all([
        db
            .select({ count: count() })
            .from(userFollows)
            .where(eq(userFollows.followingId, target.id)),
        db
            .select({ count: count() })
            .from(userFollows)
            .where(eq(userFollows.followerId, target.id)),
    ])
    return {
        followers: Number(followersRow?.count ?? 0),
        following: Number(followingRow?.count ?? 0),
    }
}

export async function followRelationshipForUsername(
    viewer: Viewer,
    username: string,
) {
    const db = getDatabase()
    const target = await resolveTargetUser(username)
    const empty = {
        is_following: false,
        is_follower: false,
        has_pending_request: false,
        is_private: false,
    }
    if (viewer.id === target.id) return empty

    const [followingRows, followerRows, requestRows] = await Promise.all([
        db
            .select({ id: userFollows.id })
            .from(userFollows)
            .where(
                and(
                    eq(userFollows.followerId, viewer.id),
                    eq(userFollows.followingId, target.id),
                ),
            )
            .limit(1),
        db
            .select({ id: userFollows.id })
            .from(userFollows)
            .where(
                and(
                    eq(userFollows.followerId, target.id),
                    eq(userFollows.followingId, viewer.id),
                ),
            )
            .limit(1),
        db
            .select({ id: followRequests.id })
            .from(followRequests)
            .where(
                and(
                    eq(followRequests.requesterId, viewer.id),
                    eq(followRequests.targetId, target.id),
                    eq(followRequests.status, "pending"),
                ),
            )
            .limit(1),
    ])

    return {
        is_following: followingRows.length > 0,
        is_follower: followerRows.length > 0,
        has_pending_request: requestRows.length > 0,
        is_private: target.isPrivate,
    }
}

export function registerFollowRoutes(app: RouteRegistrar) {
    app.post(
        apiPath("/users/:username/follow"),
        async ({
            viewer,
            params,
        }: {
            viewer: Viewer | null
            params: { username: string }
        }) => {
            const current = requireViewer(viewer)
            return followUserByUsername(current, params.username)
        },
        {
            response: { 200: followResponseSchema },
            auth: "session",
            detail: {
                tags: ["users"],
                summary: "Follow a person, or request to follow a private profile",
            },
        },
    )

    app.delete(
        apiPath("/users/:username/follow"),
        async ({
            viewer,
            params,
        }: {
            viewer: Viewer | null
            params: { username: string }
        }) => {
            const current = requireViewer(viewer)
            return unfollowUserByUsername(current, params.username)
        },
        {
            response: { 200: unfollowResponseSchema },
            auth: "session",
            detail: {
                tags: ["users"],
                summary: "Unfollow a person",
            },
        },
    )

    app.get(
        apiPath("/users/:username/follow-counts"),
        async ({ params }: { params: { username: string } }) =>
            followCountsForUsername(params.username),
        {
            response: { 200: followCountsResponseSchema },
            auth: "public",
            detail: {
                tags: ["users"],
                summary: "Follower and following counts for a person",
            },
        },
    )

    app.get(
        apiPath("/users/:username/follow-relationship"),
        async ({
            viewer,
            params,
        }: {
            viewer: Viewer | null
            params: { username: string }
        }) => {
            const current = requireViewer(viewer)
            return followRelationshipForUsername(current, params.username)
        },
        {
            response: { 200: followRelationshipResponseSchema },
            auth: "session",
            detail: {
                tags: ["users"],
                summary: "The caller's follow relationship with a person",
            },
        },
    )

    app.get(
        apiPath("/me/follow-requests"),
        async ({
            viewer,
            query,
        }: {
            viewer: Viewer | null
            query: Record<string, unknown>
        }) => {
            const current = requireViewer(viewer)
            return listFollowRequests(current.id, query)
        },
        {
            query: followRequestQuerySchema,
            response: { 200: followRequestListResponseSchema },
            auth: "session",
            detail: {
                tags: ["me"],
                summary: "Pending follow requests for the caller",
            },
        },
    )

    app.get(
        apiPath("/me/follow-requests/count"),
        async ({ viewer }: { viewer: Viewer | null }) => {
            const current = requireViewer(viewer)
            return { count: await pendingFollowRequestCount(current.id) }
        },
        {
            response: { 200: followRequestCountResponseSchema },
            auth: "session",
            detail: {
                tags: ["me"],
                summary: "Count of the caller's pending follow requests",
            },
        },
    )

    app.post(
        apiPath("/me/follow-requests/:id/accept"),
        async ({
            viewer,
            params,
        }: {
            viewer: Viewer | null
            params: { id: string }
        }) => {
            const current = requireViewer(viewer)
            return acceptFollowRequest(current, params.id)
        },
        {
            response: { 200: followRequestDecisionResponseSchema },
            auth: "session",
            detail: {
                tags: ["me"],
                summary: "Accept a follow request",
            },
        },
    )

    app.post(
        apiPath("/me/follow-requests/:id/decline"),
        async ({
            viewer,
            params,
        }: {
            viewer: Viewer | null
            params: { id: string }
        }) => {
            const current = requireViewer(viewer)
            return declineFollowRequest(current, params.id)
        },
        {
            response: { 200: followRequestDecisionResponseSchema },
            auth: "session",
            detail: {
                tags: ["me"],
                summary: "Decline a follow request",
            },
        },
    )
}
