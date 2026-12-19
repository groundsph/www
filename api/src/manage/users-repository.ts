import {
    and,
    asc,
    count as drizzleCount,
    db,
    desc,
    eq,
    ilike,
    inArray,
    or,
    sql,
    type SQL,
    type SQLWrapper,
} from "@/db"
import {
    cafeEditSuggestions,
    cafes,
    contributionLogs,
    reviews,
    systemLogs,
    user,
} from "@/db/schema"
import { normalizeRegions, type UserRole } from "../identity"
import {
    buildPage,
    defineList,
    defineSorts,
    type CursorValue,
    type DecodedCursor,
    type PageResult,
} from "../query"
import { auditValues, ACCOUNT_DELETION_RETENTION_POLICY } from "./audit"
import { calculateActivityPoints, calculateScoutRank, visitCountFromPassport } from "./activity"

export const STAFF_ROLES = ["admin", "moderator", "writer"] as const

const COMMON_SORTS = defineSorts({
    newest: { direction: "desc" },
    name: { direction: "asc" },
    username: { direction: "asc" },
    email: { direction: "asc" },
    role: { direction: "asc" },
    updated: { direction: "desc" },
})

const PROFILE_SORTS = defineSorts({
    newest: { direction: "desc" },
    name: { direction: "asc" },
    username: { direction: "asc" },
    email: { direction: "asc" },
    role: { direction: "asc" },
    contribution: { direction: "desc" },
    updated: { direction: "desc" },
})

export const USERS_LIST = defineList({
    sorts: COMMON_SORTS,
    defaultSort: "newest",
    defaultLimit: 20,
    maxLimit: 100,
})

export const STAFF_LIST = defineList({
    sorts: COMMON_SORTS,
    defaultSort: "newest",
    defaultLimit: 20,
    maxLimit: 100,
})

export const PROFILES_LIST = defineList({
    sorts: PROFILE_SORTS,
    defaultSort: "newest",
    defaultLimit: 20,
    maxLimit: 100,
})

export interface UserListParams {
    sort: string
    direction: "asc" | "desc"
    limit: number
    cursor: DecodedCursor | null
    search?: string
    role?: UserRole
}

interface SortableUserRow {
    id: string
    username: string | null
    name: string
    email: string
    image: string | null
    role: string
    createdAt: Date
    updatedAt: Date
    contributionCount?: number | string | null
}

const idText = sql<string>`${user.id}::text`

function keysetOrderBy(
    sort: SQLWrapper,
    id: SQLWrapper,
    direction: "asc" | "desc",
): SQL[] {
    return direction === "asc" ? [asc(sort), asc(id)] : [desc(sort), desc(id)]
}

function keysetAfter(
    sort: SQLWrapper,
    id: SQLWrapper,
    cursor: DecodedCursor,
): SQL {
    const operator = sql.raw(cursor.direction === "asc" ? ">" : "<")
    return sql`(${sort}, ${id}) ${operator} (${cursor.value}, ${cursor.id})`
}

function usernameSortExpression(): SQL<string> {
    return sql<string>`coalesce(${user.username}, '')`
}

function contributionCountExpression(): SQL<number> {
    return sql<number>`(
        SELECT COUNT(*)
          FROM ${contributionLogs}
         WHERE ${contributionLogs.userId} = ${user.id}
           AND (
               ${contributionLogs.details}->>'source' IS NULL
               OR ${contributionLogs.details}->>'source' != 'admin_edit'
           )
    )`
}

function sortExpression(sort: string): SQLWrapper {
    switch (sort) {
        case "newest":
            return user.createdAt
        case "updated":
            return user.updatedAt
        case "name":
            return user.name
        case "username":
            return usernameSortExpression()
        case "email":
            return user.email
        case "role":
            return user.role
        case "contribution":
            return contributionCountExpression()
        default:
            throw new Error(`Unsupported sort: ${sort}`)
    }
}

function cursorValueFor(sort: string, row: SortableUserRow): CursorValue {
    switch (sort) {
        case "newest":
            return row.createdAt.toISOString()
        case "updated":
            return row.updatedAt.toISOString()
        case "name":
            return row.name
        case "username":
            return row.username ?? ""
        case "email":
            return row.email
        case "role":
            return row.role
        case "contribution":
            return Number(row.contributionCount ?? 0)
        default:
            throw new Error(`Unsupported sort: ${sort}`)
    }
}

function buildFilters(params: UserListParams, options?: { staffOnly?: boolean }) {
    const conditions: SQL[] = []
    if (options?.staffOnly) {
        conditions.push(inArray(user.role, [...STAFF_ROLES]))
    }
    if (params.role) {
        conditions.push(eq(user.role, params.role))
    }
    if (params.search && params.search.trim().length > 0) {
        const term = `%${params.search.trim()}%`
        conditions.push(
            or(
                ilike(user.username, term),
                ilike(user.name, term),
                ilike(user.email, term),
            )!,
        )
    }
    return conditions
}

function pageQuery<TRow extends SortableUserRow>(
    params: UserListParams,
    rows: TRow[],
): PageResult<TRow> {
    const page = buildPage(rows, params.limit, (row) => ({
        sort: params.sort,
        direction: params.direction,
        value: cursorValueFor(params.sort, row),
        id: row.id,
    }))
    return page
}

export interface ManageUserRow {
    id: string
    username: string | null
    name: string
    email: string
    image: string | null
    role: string
    created_at: string
    is_banned: boolean
}

export async function listUsers(
    params: UserListParams,
): Promise<PageResult<ManageUserRow>> {
    const conditions = buildFilters(params)
    const sortColumn = sortExpression(params.sort)
    if (params.cursor) {
        conditions.push(keysetAfter(sortColumn, idText, params.cursor))
    }
    const combinedWhere =
        conditions.length === 0
            ? undefined
            : conditions.length === 1
              ? conditions[0]
              : and(...conditions)

    const base = db
        .select({
            id: user.id,
            username: user.username,
            name: user.name,
            email: user.email,
            image: user.image,
            role: user.role,
            createdAt: user.createdAt,
            updatedAt: user.updatedAt,
            banned: user.banned,
        })
        .from(user)
    const filtered = combinedWhere ? base.where(combinedWhere) : base
    const rows = await filtered
        .orderBy(...keysetOrderBy(sortColumn, idText, params.direction))
        .limit(params.limit + 1)

    const page = pageQuery(params, rows)
    return {
        data: page.data.map((row) => ({
            id: row.id,
            username: row.username,
            name: row.name,
            email: row.email,
            image: row.image,
            role: row.role,
            created_at: row.createdAt.toISOString(),
            is_banned: row.banned ?? false,
        })),
        page: page.page,
    }
}

export interface StaffRow {
    id: string
    username: string | null
    name: string
    image: string | null
    role: string
    created_at: string
    moderator_regions: string[]
}

export async function listStaff(
    params: UserListParams,
): Promise<PageResult<StaffRow>> {
    const conditions = buildFilters(params, { staffOnly: true })
    const sortColumn = sortExpression(params.sort)
    if (params.cursor) {
        conditions.push(keysetAfter(sortColumn, idText, params.cursor))
    }
    const combinedWhere =
        conditions.length === 0
            ? undefined
            : conditions.length === 1
              ? conditions[0]
              : and(...conditions)

    const base = db
        .select({
            id: user.id,
            username: user.username,
            name: user.name,
            email: user.email,
            image: user.image,
            role: user.role,
            createdAt: user.createdAt,
            updatedAt: user.updatedAt,
            moderatorRegions: user.moderatorRegions,
        })
        .from(user)
    const filtered = combinedWhere ? base.where(combinedWhere) : base
    const rows = await filtered
        .orderBy(...keysetOrderBy(sortColumn, idText, params.direction))
        .limit(params.limit + 1)

    const page = pageQuery(params, rows)
    return {
        data: page.data.map((row) => ({
            id: row.id,
            username: row.username,
            name: row.name,
            image: row.image,
            role: row.role,
            created_at: row.createdAt.toISOString(),
            moderator_regions: normalizeRegions(row.moderatorRegions),
        })),
        page: page.page,
    }
}

export interface ProfileAdminRow {
    id: string
    email: string
    username: string
    name: string
    image: string | null
    role: string
    is_supporter: boolean
    total_contribution: number
    created_at: string
}

export interface ProfileListStats {
    total: number
    total_supporters: number
    total_contribution: number
}

export async function listProfiles(
    params: UserListParams,
): Promise<PageResult<ProfileAdminRow> & { stats: ProfileListStats }> {
    const conditions = buildFilters(params)
    const sortColumn = sortExpression(params.sort)
    if (params.cursor) {
        conditions.push(keysetAfter(sortColumn, idText, params.cursor))
    }
    const combinedWhere =
        conditions.length === 0
            ? undefined
            : conditions.length === 1
              ? conditions[0]
              : and(...conditions)

    const base = db
        .select({
            id: user.id,
            email: user.email,
            username: user.username,
            name: user.name,
            image: user.image,
            role: user.role,
            isSupporter: user.isSupporter,
            createdAt: user.createdAt,
            updatedAt: user.updatedAt,
            contributionCount: contributionCountExpression(),
        })
        .from(user)
    const filtered = combinedWhere ? base.where(combinedWhere) : base
    const rows = await filtered
        .orderBy(...keysetOrderBy(sortColumn, idText, params.direction))
        .limit(params.limit + 1)

    const page = pageQuery(params, rows)

    const [totals] = await db
        .select({
            total: drizzleCount(),
            totalSupporters: sql<number>`count(*) filter (where ${user.isSupporter} = true)`,
        })
        .from(user)
    const [contribution] = await db
        .select({
            total: sql<number>`count(*) filter (where ${contributionLogs.details}->>'source' IS NULL OR ${contributionLogs.details}->>'source' != 'admin_edit')`,
        })
        .from(contributionLogs)

    return {
        data: page.data.map((row) => ({
            id: row.id,
            email: row.email,
            username: row.username ?? "",
            name: row.name,
            image: row.image,
            role: row.role,
            is_supporter: row.isSupporter ?? false,
            total_contribution: Number(row.contributionCount ?? 0),
            created_at: row.createdAt.toISOString(),
        })),
        page: page.page,
        stats: {
            total: Number(totals?.total ?? 0),
            total_supporters: Number(totals?.totalSupporters ?? 0),
            total_contribution: Number(contribution?.total ?? 0),
        },
    }
}

export interface RoleSearchRow {
    id: string
    username: string | null
    name: string
    image: string | null
    role: string
    created_at: string
    moderator_regions: string[]
}

export async function searchUsersForRoleAssignment(
    query: string,
    limit: number,
): Promise<RoleSearchRow[]> {
    const trimmed = query.trim()
    if (trimmed.length < 2) return []
    const term = `%${trimmed}%`
    const rows = await db
        .select({
            id: user.id,
            username: user.username,
            name: user.name,
            image: user.image,
            role: user.role,
            createdAt: user.createdAt,
            moderatorRegions: user.moderatorRegions,
        })
        .from(user)
        .where(
            or(
                ilike(user.username, term),
                ilike(user.name, term),
                ilike(user.email, term),
            ),
        )
        .limit(limit)

    return rows.map((row) => ({
        id: row.id,
        username: row.username,
        name: row.name,
        image: row.image,
        role: row.role,
        created_at: row.createdAt.toISOString(),
        moderator_regions: normalizeRegions(row.moderatorRegions),
    }))
}

export type UpdateRegionsResult =
    | {
          ok: true
          user: { id: string; role: string; moderator_regions: string[] }
      }
    | { ok: false; reason: "not_found" | "not_moderator" }

export async function updateUserRole(input: {
    targetId: string
    newRole: UserRole
    actorId: string
    userAgent: string | null
}): Promise<{ id: string; role: string; moderator_regions: string[] } | null> {
    return db.transaction(async (tx) => {
        const [target] = await tx
            .select({
                id: user.id,
                role: user.role,
                moderatorRegions: user.moderatorRegions,
            })
            .from(user)
            .where(eq(user.id, input.targetId))
            .limit(1)
        if (!target) return null

        const nextRegions =
            input.newRole === "moderator" ? target.moderatorRegions : null

        await tx
            .update(user)
            .set({ role: input.newRole, moderatorRegions: nextRegions })
            .where(eq(user.id, input.targetId))

        await tx.insert(systemLogs).values(
            auditValues({
                actorId: input.actorId,
                action: "role_change",
                entityType: "user",
                entityId: input.targetId,
                beforeValue: {
                    role: target.role,
                    moderator_regions: target.moderatorRegions,
                },
                afterValue: {
                    role: input.newRole,
                    moderator_regions: nextRegions,
                },
                metadata: {
                    previousRole: target.role,
                    newRole: input.newRole,
                },
                userAgent: input.userAgent,
            }),
        )

        return {
            id: target.id,
            role: input.newRole,
            moderator_regions: normalizeRegions(nextRegions),
        }
    })
}

export async function updateModeratorRegions(input: {
    targetId: string
    regions: readonly string[]
    actorId: string
    userAgent: string | null
}): Promise<UpdateRegionsResult> {
    return db.transaction(async (tx) => {
        const [target] = await tx
            .select({
                id: user.id,
                role: user.role,
                moderatorRegions: user.moderatorRegions,
            })
            .from(user)
            .where(eq(user.id, input.targetId))
            .limit(1)
        if (!target) return { ok: false, reason: "not_found" }
        if (target.role !== "moderator") return { ok: false, reason: "not_moderator" }

        const normalized = normalizeRegions(input.regions)
        const stored = normalized.length > 0 ? normalized : null

        await tx
            .update(user)
            .set({ moderatorRegions: stored })
            .where(eq(user.id, input.targetId))

        await tx.insert(systemLogs).values(
            auditValues({
                actorId: input.actorId,
                action: "role_change",
                entityType: "user",
                entityId: input.targetId,
                beforeValue: { moderator_regions: target.moderatorRegions },
                afterValue: { moderator_regions: stored },
                metadata: {
                    reason: "Moderator regions updated by admin",
                    targetUserId: input.targetId,
                    regions: normalized,
                },
                userAgent: input.userAgent,
            }),
        )

        return {
            ok: true,
            user: {
                id: target.id,
                role: target.role,
                moderator_regions: normalizeRegions(stored),
            },
        }
    })
}

export async function deleteUser(input: {
    targetId: string
    actorId: string
    userAgent: string | null
}): Promise<{ deleted: true; id: string } | null> {
    return db.transaction(async (tx) => {
        const [target] = await tx
            .select({
                id: user.id,
                username: user.username,
                name: user.name,
                email: user.email,
                role: user.role,
            })
            .from(user)
            .where(eq(user.id, input.targetId))
            .limit(1)
        if (!target) return null

        await tx.delete(user).where(eq(user.id, input.targetId))

        await tx.insert(systemLogs).values(
            auditValues({
                actorId: input.actorId,
                action: "delete",
                entityType: "user",
                entityId: input.targetId,
                beforeValue: {
                    username: target.username,
                    name: target.name,
                    email: target.email,
                    role: target.role,
                },
                afterValue: null,
                metadata: {
                    reason: "User deleted by admin",
                    confirmation: "DELETE",
                    retention_policy: ACCOUNT_DELETION_RETENTION_POLICY,
                },
                userAgent: input.userAgent,
            }),
        )

        return { deleted: true, id: target.id }
    })
}

export interface UserStats {
    scout_rank: string
    activity_points: number
    total_photos: number
    total_reviews: number
    total_scouted: number
}

export async function updateUserActivityStats(
    targetId: string,
): Promise<UserStats | null> {
    const [target] = await db
        .select({
            id: user.id,
            stats: user.stats,
            passport: user.passport,
        })
        .from(user)
        .where(eq(user.id, targetId))
        .limit(1)
    if (!target) return null

    const [cafeCountResult] = await db
        .select({ count: drizzleCount() })
        .from(cafes)
        .where(and(eq(cafes.contributorId, targetId), eq(cafes.isPublished, true)))
    const [reviewCountResult] = await db
        .select({ count: drizzleCount() })
        .from(reviews)
        .where(eq(reviews.userId, targetId))
    const [editCountResult] = await db
        .select({ count: drizzleCount() })
        .from(cafeEditSuggestions)
        .where(
            and(
                eq(cafeEditSuggestions.userId, targetId),
                eq(cafeEditSuggestions.status, "approved"),
            ),
        )

    const totalScouted = Number(cafeCountResult?.count ?? 0)
    const totalReviews = Number(reviewCountResult?.count ?? 0)
    const totalEdits = Number(editCountResult?.count ?? 0)
    const totalVisits = visitCountFromPassport(target.passport)
    const totalPoints = calculateActivityPoints({
        totalScouted,
        totalReviews,
        totalEdits,
        totalVisits,
    })
    const newRank = calculateScoutRank(totalPoints)

    const existing = (target.stats as Partial<UserStats> | null) ?? {}
    const stats: UserStats = {
        scout_rank: newRank,
        activity_points: totalPoints,
        total_photos: existing.total_photos ?? 0,
        total_reviews: totalReviews,
        total_scouted: totalScouted,
    }

    await db.update(user).set({ stats }).where(eq(user.id, targetId))
    return stats
}
