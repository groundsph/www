import { Elysia, t } from "elysia"
import { ApiError } from "../contract/errors"
import {
    USER_ROLES,
    type UserRole,
    type Viewer,
} from "../identity"
import {
    failValidation,
    listQuerySchema,
    parseListQuery,
    type DecodedCursor,
} from "../query"
import { ACCOUNT_DELETION_RETENTION_POLICY } from "./audit-log"
import {
    deleteUser,
    listProfiles,
    listStaff,
    listUsers,
    PROFILES_LIST,
    searchUsersForRoleAssignment,
    STAFF_LIST,
    updateModeratorRegions,
    updateUserActivityStats,
    updateUserRole,
    USERS_LIST,
    type UserListParams,
} from "./users-repository"

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const searchFilter = {
    search: t.Optional(t.String()),
    role: t.Optional(t.String()),
}

function requireId(id: string): string {
    if (!UUID_RE.test(id)) throw new ApiError("not_found")
    return id
}

function viewerFrom(context: unknown): Viewer | null {
    return (context as { viewer?: Viewer | null }).viewer ?? null
}

function requireViewer(viewer: Viewer | null): Viewer {
    if (!viewer) throw new ApiError("unauthenticated")
    return viewer
}

function isUserRole(value: string): value is UserRole {
    return (USER_ROLES as readonly string[]).includes(value)
}

function listParams(
    query: Record<string, unknown>,
    list: typeof USERS_LIST | typeof STAFF_LIST | typeof PROFILES_LIST,
    access: "admin",
): UserListParams {
    const parsed = parseListQuery(query, list, { access })
    const rawRole = typeof query.role === "string" ? query.role : undefined
    if (rawRole !== undefined && !isUserRole(rawRole)) {
        failValidation("role", `Role must be one of: ${USER_ROLES.join(", ")}.`)
    }
    const role = rawRole as UserRole | undefined
    return {
        sort: parsed.sort,
        direction: parsed.direction,
        limit: parsed.limit,
        cursor: parsed.cursor as DecodedCursor | null,
        search: typeof query.search === "string" ? query.search : undefined,
        role,
    }
}

const roleBodySchema = t.Object({
    role: t.String(),
})

const regionsBodySchema = t.Object({
    regions: t.Array(t.String()),
})

const deleteBodySchema = t.Object({
    confirmation: t.Optional(t.String()),
})

const searchQuerySchema = t.Object({
    q: t.Optional(t.String()),
    query: t.Optional(t.String()),
    limit: t.Optional(t.Numeric({ minimum: 1, maximum: 50 })),
})

const nullableString = t.Union([t.String(), t.Null()])

const pageSchema = t.Object({
    next_cursor: nullableString,
    has_more: t.Boolean(),
    limit: t.Number(),
})

const managedUserSchema = t.Object({
    id: t.String(),
    username: nullableString,
    name: t.String(),
    email: t.String(),
    image: nullableString,
    role: t.String(),
    created_at: t.String(),
    is_banned: t.Boolean(),
})

const usersListResponseSchema = t.Object({
    data: t.Array(managedUserSchema),
    page: pageSchema,
})

const staffUserSchema = t.Object({
    id: t.String(),
    username: nullableString,
    name: t.String(),
    image: nullableString,
    role: t.String(),
    created_at: t.String(),
    moderator_regions: t.Array(t.String()),
})

const staffListResponseSchema = t.Object({
    data: t.Array(staffUserSchema),
    page: pageSchema,
})

const profileAdminSchema = t.Object({
    id: t.String(),
    email: t.String(),
    username: t.String(),
    name: t.String(),
    image: nullableString,
    role: t.String(),
    is_supporter: t.Boolean(),
    total_contribution: t.Number(),
    created_at: t.String(),
})

const profilesListResponseSchema = t.Object({
    data: t.Array(profileAdminSchema),
    page: pageSchema,
    stats: t.Object({
        total: t.Number(),
        total_supporters: t.Number(),
        total_contribution: t.Number(),
    }),
})

const roleSearchUserSchema = t.Object({
    id: t.String(),
    username: nullableString,
    name: t.String(),
    image: nullableString,
    role: t.String(),
    created_at: t.String(),
    moderator_regions: t.Array(t.String()),
})

const roleSearchResponseSchema = t.Object({
    data: t.Array(roleSearchUserSchema),
})

const roleAssignmentResponseSchema = t.Object({
    data: t.Object({
        id: t.String(),
        role: t.String(),
        moderator_regions: t.Array(t.String()),
    }),
})

const userDeleteResponseSchema = t.Object({
    data: t.Object({
        id: t.String(),
        deleted: t.Boolean(),
        retention_policy: t.String(),
    }),
})

const activityStatsResponseSchema = t.Object({
    data: t.Object({
        id: t.String(),
        stats: t.Object({
            scout_rank: t.String(),
            activity_points: t.Number(),
            total_photos: t.Number(),
            total_reviews: t.Number(),
            total_scouted: t.Number(),
        }),
    }),
})

const confirmDeletion = (confirmation: string | undefined): void => {
    if (confirmation !== "DELETE") {
        failValidation("confirmation", "Confirmation is required. Send {\"confirmation\":\"DELETE\"}.")
    }
}

export function manageUsersPlugin() {
    return new Elysia({ name: "grounds-manage-users" })
        .get(
            "/v1/manage/users",
            async ({ query }) => {
                const params = listParams(query as Record<string, unknown>, USERS_LIST, "admin")
                return listUsers(params)
            },
            {
                query: listQuerySchema({ list: USERS_LIST, access: "admin", filters: searchFilter }),
                response: { 200: usersListResponseSchema },
                auth: { role: "admin" },
                detail: { tags: ["manage"], summary: "List people for administration" },
            },
        )
        .get(
            "/v1/manage/users/staff",
            async ({ query }) => {
                const params = listParams(query as Record<string, unknown>, STAFF_LIST, "admin")
                return listStaff(params)
            },
            {
                query: listQuerySchema({ list: STAFF_LIST, access: "admin", filters: searchFilter }),
                response: { 200: staffListResponseSchema },
                auth: { role: "admin" },
                detail: { tags: ["manage"], summary: "List admins, moderators and writers" },
            },
        )
        .get(
            "/v1/manage/users/profiles",
            async ({ query }) => {
                const params = listParams(query as Record<string, unknown>, PROFILES_LIST, "admin")
                return listProfiles(params)
            },
            {
                query: listQuerySchema({
                    list: PROFILES_LIST,
                    access: "admin",
                    filters: searchFilter,
                }),
                response: { 200: profilesListResponseSchema },
                auth: { role: "admin" },
                detail: { tags: ["manage"], summary: "List profiles with contribution totals" },
            },
        )
        .get(
            "/v1/manage/users/search",
            async ({ query }) => {
                const raw = query.q ?? query.query ?? ""
                const limit = query.limit === undefined ? 10 : Number(query.limit)
                return { data: await searchUsersForRoleAssignment(raw, limit) }
            },
            {
                query: searchQuerySchema,
                response: { 200: roleSearchResponseSchema },
                auth: { role: "admin" },
                detail: { tags: ["manage"], summary: "Search people for role assignment" },
            },
        )
        .patch(
            "/v1/manage/users/:id/role",
            async (context) => {
                const { params, body, request } = context
                const actor = requireViewer(viewerFrom(context))
                if (!isUserRole(body.role)) {
                    failValidation(
                        "role",
                        `Role must be one of: ${USER_ROLES.join(", ")}.`,
                    )
                }
                if (actor.id === params.id) {
                    throw new ApiError("forbidden", {
                        message: "You cannot change your own role.",
                    })
                }
                const id = requireId(params.id)
                const updated = await updateUserRole({
                    targetId: id,
                    newRole: body.role,
                    actorId: actor.id,
                    userAgent: request.headers.get("user-agent"),
                })
                if (!updated) throw new ApiError("not_found")
                return { data: updated }
            },
            {
                params: t.Object({ id: t.String() }),
                body: roleBodySchema,
                response: { 200: roleAssignmentResponseSchema },
                auth: { role: "admin" },
                detail: { tags: ["manage"], summary: "Assign a role to a person" },
            },
        )
        .patch(
            "/v1/manage/users/:id/regions",
            async (context) => {
                const { params, body, request } = context
                const actor = requireViewer(viewerFrom(context))
                if (actor.id === params.id) {
                    throw new ApiError("forbidden", {
                        message: "You cannot change your own regions.",
                    })
                }
                const id = requireId(params.id)
                const result = await updateModeratorRegions({
                    targetId: id,
                    regions: body.regions,
                    actorId: actor.id,
                    userAgent: request.headers.get("user-agent"),
                })
                if (!result.ok) {
                    if (result.reason === "not_found") throw new ApiError("not_found")
                    failValidation("regions", "Target user is not a moderator.")
                }
                return { data: result.user }
            },
            {
                params: t.Object({ id: t.String() }),
                body: regionsBodySchema,
                response: { 200: roleAssignmentResponseSchema },
                auth: { role: "admin" },
                detail: { tags: ["manage"], summary: "Assign the regions a moderator may act in" },
            },
        )
        .delete(
            "/v1/manage/users/:id",
            async (context) => {
                const { params, body, request } = context
                const actor = requireViewer(viewerFrom(context))
                confirmDeletion(body.confirmation)
                const id = requireId(params.id)
                const deleted = await deleteUser({
                    targetId: id,
                    actorId: actor.id,
                    userAgent: request.headers.get("user-agent"),
                })
                if (!deleted) throw new ApiError("not_found")
                return {
                    data: {
                        id: deleted.id,
                        deleted: true,
                        retention_policy: ACCOUNT_DELETION_RETENTION_POLICY,
                    },
                }
            },
            {
                params: t.Object({ id: t.String() }),
                body: deleteBodySchema,
                response: { 200: userDeleteResponseSchema },
                auth: { role: "admin" },
                detail: { tags: ["manage"], summary: "Delete an account after explicit confirmation" },
            },
        )
        .post(
            "/v1/manage/users/:id/activity-stats",
            async ({ params }) => {
                const id = requireId(params.id)
                const stats = await updateUserActivityStats(id)
                if (!stats) throw new ApiError("not_found")
                return { data: { id, stats } }
            },
            {
                params: t.Object({ id: t.String() }),
                response: { 200: activityStatsResponseSchema },
                auth: { role: "admin" },
                detail: { tags: ["manage"], summary: "Recompute a person's activity points and rank" },
            },
        )
}
