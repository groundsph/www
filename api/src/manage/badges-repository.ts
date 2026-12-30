import {
    and,
    count as drizzleCount,
    eq,
    ilike,
    inArray,
    isNotNull,
    or,
    sql,
    type SQLWrapper,
} from "drizzle-orm"
import { db } from "@/db"
import {
    badgeDefinitions,
    cafeVisits,
    cafes,
    reviews,
    systemLogs,
    user,
    userBadges,
} from "@/db/schema"
import {
    buildPage,
    defineList,
    defineSorts,
    failValidation,
    keysetAfter,
    keysetOrderBy,
    parseListQuery,
    type CursorValue,
    type DecodedCursor,
    type PageResult,
} from "../query"
import { auditValues } from "./audit-log"
import { earnedBadgeNames } from "./badge-rules"
import {
    expireUserWidgetSnapshots,
    refreshUserWidgetSnapshots,
} from "../widgets/refresh"

const badgeDefinitionColumns = {
    id: badgeDefinitions.id,
    name: badgeDefinitions.name,
    description: badgeDefinitions.description,
    imageUrl: badgeDefinitions.imageUrl,
    category: badgeDefinitions.category,
    rarity: badgeDefinitions.rarity,
    metadata: badgeDefinitions.metadata,
    createdAt: badgeDefinitions.createdAt,
} as const

const userBadgeColumns = {
    id: userBadges.id,
    userId: userBadges.userId,
    badgeId: userBadges.badgeId,
    awardedAt: userBadges.awardedAt,
    evidenceUrl: userBadges.evidenceUrl,
} as const

export const BADGE_CATEGORIES = ["achievement", "monetary", "social"] as const
export const BADGE_RARITIES = ["common", "rare", "legendary"] as const
export type BadgeCategory = (typeof BADGE_CATEGORIES)[number]
export type BadgeRarity = (typeof BADGE_RARITIES)[number]

export const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface BadgeDefinitionRow {
    id: string
    name: string
    description: string
    image_url: string
    category: BadgeCategory
    rarity: BadgeRarity
    metadata: Record<string, unknown> | null
    created_at: string | null
}

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0]

function writeAudit(
    tx: Transaction,
    entry: Parameters<typeof auditValues>[0],
): Promise<unknown> {
    return tx.insert(systemLogs).values(auditValues(entry))
}

function toBadgeDefinition(row: {
    id: string
    name: string
    description: string
    imageUrl: string
    category: string
    rarity: string
    metadata: unknown
    createdAt: Date | null
}): BadgeDefinitionRow {
    return {
        id: row.id,
        name: row.name,
        description: row.description,
        image_url: row.imageUrl,
        category: row.category as BadgeCategory,
        rarity: row.rarity as BadgeRarity,
        metadata:
            row.metadata && typeof row.metadata === "object"
                ? (row.metadata as Record<string, unknown>)
                : null,
        created_at: row.createdAt?.toISOString() ?? null,
    }
}

// ============================================
// Badge definitions
// ============================================

const BADGE_SORTS = defineSorts({
    rarity: { direction: "asc" },
    name: { direction: "asc" },
})

export const BADGES_LIST = defineList({
    sorts: BADGE_SORTS,
    defaultSort: "rarity",
    defaultLimit: 50,
    maxLimit: 100,
})

export interface BadgeListParams {
    sort: string
    direction: "asc" | "desc"
    limit: number
    cursor: DecodedCursor | null
}

export function parseBadgeListParams(
    query: Record<string, unknown>,
): BadgeListParams {
    const parsed = parseListQuery(query, BADGES_LIST, { access: "admin" })
    return {
        sort: parsed.sort,
        direction: parsed.direction,
        limit: parsed.limit,
        cursor: parsed.cursor as DecodedCursor | null,
    }
}

function rarityRank(rarity: string): number {
    return rarity === "common" ? 1 : rarity === "rare" ? 2 : 3
}

function badgeSortExpression(sort: string): SQLWrapper {
    switch (sort) {
        case "rarity":
            return sql<number>`CASE ${badgeDefinitions.rarity}
                WHEN 'common' THEN 1 WHEN 'rare' THEN 2 ELSE 3 END`
        case "name":
            return badgeDefinitions.name
        default:
            throw new Error(`Unsupported badge sort: ${sort}`)
    }
}

function badgeCursorValue(
    sort: string,
    row: { rarity: string; name: string },
): CursorValue {
    switch (sort) {
        case "rarity":
            return rarityRank(row.rarity)
        case "name":
            return row.name
        default:
            throw new Error(`Unsupported badge sort: ${sort}`)
    }
}

export async function listBadges(
    params: BadgeListParams,
): Promise<PageResult<BadgeDefinitionRow>> {
    const sortColumn = badgeSortExpression(params.sort)
    const idText = sql<string>`${badgeDefinitions.id}::text`
    const base = db
        .select({
            id: badgeDefinitions.id,
            name: badgeDefinitions.name,
            description: badgeDefinitions.description,
            imageUrl: badgeDefinitions.imageUrl,
            category: badgeDefinitions.category,
            rarity: badgeDefinitions.rarity,
            metadata: badgeDefinitions.metadata,
            createdAt: badgeDefinitions.createdAt,
        })
        .from(badgeDefinitions)
    const filtered = params.cursor
        ? base.where(keysetAfter(sortColumn, idText, params.cursor))
        : base
    const rows = await filtered
        .orderBy(...keysetOrderBy(sortColumn, idText, params.direction))
        .limit(params.limit + 1)

    const page = buildPage(rows, params.limit, (row) => ({
        sort: params.sort,
        direction: params.direction,
        value: badgeCursorValue(params.sort, row),
        id: row.id,
    }))

    return {
        data: page.data.map(toBadgeDefinition),
        page: page.page,
    }
}

export interface CreateBadgeInput {
    name: string
    description: string
    image_url: string
    category: BadgeCategory
    rarity: BadgeRarity
    metadata?: Record<string, unknown> | null
}

export async function createBadge(
    input: CreateBadgeInput,
    actor: { id: string; userAgent: string | null },
): Promise<BadgeDefinitionRow> {
    const name = input.name.trim()
    const description = input.description.trim()
    const imageUrl = input.image_url.trim()
    if (!name) failValidation("name", "Badge name is required.")
    if (!description) failValidation("description", "Badge description is required.")
    if (!imageUrl) failValidation("image_url", "Badge image is required.")

    return db.transaction(async (tx) => {
        const [inserted] = await tx
            .insert(badgeDefinitions)
            .values({
                name,
                description,
                imageUrl,
                category: input.category,
                rarity: input.rarity,
                metadata: input.metadata ?? null,
            })
            .returning(badgeDefinitionColumns)
        if (!inserted) throw new Error("Badge insert returned no row")

        await writeAudit(tx, {
            actorId: actor.id,
            action: "create",
            entityType: "badge",
            entityId: inserted.id,
            beforeValue: null,
            afterValue: {
                name: inserted.name,
                description: inserted.description,
                image_url: inserted.imageUrl,
                category: inserted.category,
                rarity: inserted.rarity,
                metadata: inserted.metadata,
            },
            metadata: { reason: "Badge definition created by admin" },
            userAgent: actor.userAgent,
        })

        return toBadgeDefinition(inserted)
    })
}

export interface UpdateBadgeInput {
    name?: string
    description?: string
    image_url?: string
    category?: BadgeCategory
    rarity?: BadgeRarity
    metadata?: Record<string, unknown> | null
}

export async function updateBadge(
    badgeId: string,
    input: UpdateBadgeInput,
    actor: { id: string; userAgent: string | null },
): Promise<BadgeDefinitionRow | null> {
    return db.transaction(async (tx) => {
        const [existing] = await tx
            .select(badgeDefinitionColumns)
            .from(badgeDefinitions)
            .where(eq(badgeDefinitions.id, badgeId))
            .limit(1)
        if (!existing) return null

        const updates: Partial<typeof badgeDefinitions.$inferInsert> = {}
        if (input.name !== undefined) {
            const name = input.name.trim()
            if (!name) failValidation("name", "Badge name is required.")
            updates.name = name
        }
        if (input.description !== undefined) {
            const description = input.description.trim()
            if (!description) failValidation("description", "Badge description is required.")
            updates.description = description
        }
        if (input.image_url !== undefined) {
            const imageUrl = input.image_url.trim()
            if (!imageUrl) failValidation("image_url", "Badge image is required.")
            updates.imageUrl = imageUrl
        }
        if (input.category !== undefined) updates.category = input.category
        if (input.rarity !== undefined) updates.rarity = input.rarity
        if (input.metadata !== undefined) updates.metadata = input.metadata

        if (Object.keys(updates).length === 0) {
            failValidation("body", "At least one badge field is required.")
        }

        const [updated] = await tx
            .update(badgeDefinitions)
            .set(updates)
            .where(eq(badgeDefinitions.id, badgeId))
            .returning(badgeDefinitionColumns)
        if (!updated) return null

        await writeAudit(tx, {
            actorId: actor.id,
            action: "update",
            entityType: "badge",
            entityId: badgeId,
            beforeValue: {
                name: existing.name,
                description: existing.description,
                image_url: existing.imageUrl,
                category: existing.category,
                rarity: existing.rarity,
                metadata: existing.metadata,
            },
            afterValue: {
                name: updated.name,
                description: updated.description,
                image_url: updated.imageUrl,
                category: updated.category,
                rarity: updated.rarity,
                metadata: updated.metadata,
            },
            metadata: { reason: "Badge definition updated by admin" },
            userAgent: actor.userAgent,
        })

        return toBadgeDefinition(updated)
    })
}

export async function deleteBadge(
    badgeId: string,
    actor: { id: string; userAgent: string | null },
): Promise<{ id: string } | null> {
    return db.transaction(async (tx) => {
        const [existing] = await tx
            .select(badgeDefinitionColumns)
            .from(badgeDefinitions)
            .where(eq(badgeDefinitions.id, badgeId))
            .limit(1)
        if (!existing) return null

        // user_badges.badge_id is ON DELETE CASCADE, so awards are removed with
        // the definition and never left orphaned.
        await tx.delete(badgeDefinitions).where(eq(badgeDefinitions.id, badgeId))

        await writeAudit(tx, {
            actorId: actor.id,
            action: "delete",
            entityType: "badge",
            entityId: badgeId,
            beforeValue: {
                name: existing.name,
                description: existing.description,
                image_url: existing.imageUrl,
                category: existing.category,
                rarity: existing.rarity,
            },
            afterValue: null,
            metadata: { reason: "Badge definition deleted by admin" },
            userAgent: actor.userAgent,
        })

        return { id: badgeId }
    })
}

// ============================================
// Awards and revocations
// ============================================

export type AwardBadgeResult =
    | { ok: true; inserted: boolean; award: UserBadgeRow }
    | { ok: false; reason: "badge_not_found" | "user_not_found" }

export interface UserBadgeRow {
    id: string
    user_id: string
    badge_id: string
    awarded_at: string | null
    evidence_url: string | null
}

function toUserBadge(row: {
    id: string
    userId: string
    badgeId: string
    awardedAt: Date | null
    evidenceUrl: string | null
}): UserBadgeRow {
    return {
        id: row.id,
        user_id: row.userId,
        badge_id: row.badgeId,
        awarded_at: row.awardedAt?.toISOString() ?? null,
        evidence_url: row.evidenceUrl,
    }
}

export async function awardBadge(input: {
    badgeId: string
    userId: string
    evidenceUrl?: string | null
    actorId: string
    userAgent: string | null
}): Promise<AwardBadgeResult> {
    const result: AwardBadgeResult = await db.transaction(async (tx) => {
        const [badge] = await tx
            .select({ id: badgeDefinitions.id, name: badgeDefinitions.name })
            .from(badgeDefinitions)
            .where(eq(badgeDefinitions.id, input.badgeId))
            .limit(1)
        if (!badge) return { ok: false, reason: "badge_not_found" }

        const [target] = await tx
            .select({ id: user.id })
            .from(user)
            .where(eq(user.id, input.userId))
            .limit(1)
        if (!target) return { ok: false, reason: "user_not_found" }

        const evidenceUrl =
            input.evidenceUrl === undefined || input.evidenceUrl === null
                ? null
                : input.evidenceUrl.trim() || null

        const insertedRows = await tx
            .insert(userBadges)
            .values({
                userId: input.userId,
                badgeId: input.badgeId,
                evidenceUrl,
                awardedAt: new Date(),
            })
            .onConflictDoNothing({
                target: [userBadges.userId, userBadges.badgeId],
            })
            .returning(userBadgeColumns)

        const inserted = insertedRows.length > 0
        let row = insertedRows[0]
        if (!row) {
            const [existing] = await tx
                .select(userBadgeColumns)
                .from(userBadges)
                .where(
                    and(
                        eq(userBadges.userId, input.userId),
                        eq(userBadges.badgeId, input.badgeId),
                    ),
                )
                .limit(1)
            if (!existing) throw new Error("Badge award missing after conflict")
            row = existing
        }

        if (inserted) {
            await writeAudit(tx, {
                actorId: input.actorId,
                action: "create",
                entityType: "badge",
                entityId: input.badgeId,
                beforeValue: null,
                afterValue: {
                    user_id: input.userId,
                    badge_id: input.badgeId,
                    evidence_url: row.evidenceUrl,
                    awarded_at: row.awardedAt?.toISOString() ?? null,
                },
                metadata: {
                    reason: "Badge awarded by admin",
                    badgeName: badge.name,
                    userId: input.userId,
                },
                userAgent: input.userAgent,
            })
        }

        return { ok: true, inserted, award: toUserBadge(row) }
    })
    if (result.ok && result.inserted) {
        try {
            await refreshUserWidgetSnapshots({
                userId: input.userId,
                kinds: ["journey"],
            })
        } catch (error) {
            console.error("[api] widget snapshot refresh failed", error)
        }
    }
    return result
}

export async function revokeBadge(input: {
    badgeId: string
    userId: string
    actorId: string
    userAgent: string | null
}): Promise<
    | { ok: true; revoked: boolean }
    | { ok: false; reason: "badge_not_found" | "user_not_found" }
> {
    const result:
        | { ok: true; revoked: boolean }
        | { ok: false; reason: "badge_not_found" | "user_not_found" } =
        await db.transaction(async (tx) => {
            const [badge] = await tx
                .select({ id: badgeDefinitions.id, name: badgeDefinitions.name })
                .from(badgeDefinitions)
                .where(eq(badgeDefinitions.id, input.badgeId))
                .limit(1)
            if (!badge) return { ok: false, reason: "badge_not_found" }

            const [target] = await tx
                .select({ id: user.id })
                .from(user)
                .where(eq(user.id, input.userId))
                .limit(1)
            if (!target) return { ok: false, reason: "user_not_found" }

            const deleted = await tx
                .delete(userBadges)
                .where(
                    and(
                        eq(userBadges.userId, input.userId),
                        eq(userBadges.badgeId, input.badgeId),
                    ),
                )
                .returning(userBadgeColumns)

            const revoked = deleted.length > 0
            if (revoked) {
                const previous = deleted[0]!
                await writeAudit(tx, {
                    actorId: input.actorId,
                    action: "delete",
                    entityType: "badge",
                    entityId: input.badgeId,
                    beforeValue: {
                        user_id: previous.userId,
                        badge_id: previous.badgeId,
                        evidence_url: previous.evidenceUrl,
                        awarded_at: previous.awardedAt?.toISOString() ?? null,
                    },
                    afterValue: null,
                    metadata: {
                        reason: "Badge revoked by admin",
                        badgeName: badge.name,
                        userId: input.userId,
                    },
                    userAgent: input.userAgent,
                })
            }

            return { ok: true, revoked }
        })
    if (result.ok && result.revoked) {
        try {
            await refreshUserWidgetSnapshots({
                userId: input.userId,
                kinds: ["journey"],
            })
        } catch (error) {
            console.error("[api] widget snapshot refresh failed", error)
        }
    }
    return result
}

// ============================================
// Users holding / searchable for a badge
// ============================================

const BADGE_USER_SORTS = defineSorts({
    awarded: { direction: "desc" },
    username: { direction: "asc" },
})

export const BADGE_USERS_LIST = defineList({
    sorts: BADGE_USER_SORTS,
    defaultSort: "awarded",
    defaultLimit: 20,
    maxLimit: 100,
})

export interface BadgeUsersListParams {
    sort: string
    direction: "asc" | "desc"
    limit: number
    cursor: DecodedCursor | null
}

export function parseBadgeUsersListParams(
    query: Record<string, unknown>,
): BadgeUsersListParams {
    const parsed = parseListQuery(query, BADGE_USERS_LIST, { access: "admin" })
    return {
        sort: parsed.sort,
        direction: parsed.direction,
        limit: parsed.limit,
        cursor: parsed.cursor as DecodedCursor | null,
    }
}

function badgeUserSortExpression(sort: string): SQLWrapper {
    switch (sort) {
        case "awarded":
            return sql<Date>`coalesce(${userBadges.awardedAt}, to_timestamp(0))`
        case "username":
            return sql<string>`coalesce(${user.username}, '')`
        default:
            throw new Error(`Unsupported badge user sort: ${sort}`)
    }
}

function badgeUserCursorValue(
    sort: string,
    row: { awardedAt: Date | null; username: string | null },
): CursorValue {
    switch (sort) {
        case "awarded":
            return (row.awardedAt ?? new Date(0)).toISOString()
        case "username":
            return row.username ?? ""
        default:
            throw new Error(`Unsupported badge user sort: ${sort}`)
    }
}

export interface BadgeUserRow {
    user_id: string
    username: string
    display_name: string
    avatar_url: string | null
    awarded_at: string | null
    evidence_url: string | null
}

export async function listUsersWithBadge(
    badgeId: string,
    params: BadgeUsersListParams,
): Promise<PageResult<BadgeUserRow> | null> {
    const [badge] = await db
        .select({ id: badgeDefinitions.id })
        .from(badgeDefinitions)
        .where(eq(badgeDefinitions.id, badgeId))
        .limit(1)
    if (!badge) return null

    const sortColumn = badgeUserSortExpression(params.sort)
    const idText = sql<string>`${userBadges.id}::text`
    const conditions = [eq(userBadges.badgeId, badgeId)]
    if (params.cursor) {
        conditions.push(keysetAfter(sortColumn, idText, params.cursor))
    }

    const rows = await db
        .select({
            id: userBadges.id,
            userId: userBadges.userId,
            awardedAt: userBadges.awardedAt,
            evidenceUrl: userBadges.evidenceUrl,
            username: user.username,
            displayName: user.name,
            avatarUrl: user.image,
        })
        .from(userBadges)
        .leftJoin(user, eq(userBadges.userId, user.id))
        .where(and(...conditions))
        .orderBy(...keysetOrderBy(sortColumn, idText, params.direction))
        .limit(params.limit + 1)

    const page = buildPage(rows, params.limit, (row) => ({
        sort: params.sort,
        direction: params.direction,
        value: badgeUserCursorValue(params.sort, row),
        id: row.id,
    }))

    return {
        data: page.data.map((row) => ({
            user_id: row.userId,
            username: row.username ?? "",
            display_name: row.displayName ?? "",
            avatar_url: row.avatarUrl ?? null,
            awarded_at: row.awardedAt?.toISOString() ?? null,
            evidence_url: row.evidenceUrl ?? null,
        })),
        page: page.page,
    }
}

export interface BadgeSearchUserRow {
    id: string
    username: string
    display_name: string
    avatar_url: string | null
}

export async function searchUsersForBadge(
    query: string,
    limit: number,
): Promise<BadgeSearchUserRow[]> {
    const trimmed = query.trim()
    if (trimmed.length < 2) return []
    const term = `%${trimmed}%`
    const rows = await db
        .select({
            id: user.id,
            username: user.username,
            name: user.name,
            image: user.image,
        })
        .from(user)
        .where(or(ilike(user.username, term), ilike(user.name, term)))
        .limit(limit)

    return rows.map((row) => ({
        id: row.id,
        username: row.username ?? "",
        display_name: row.name ?? "",
        avatar_url: row.image,
    }))
}

// ============================================
// Bulk award and backfill
// ============================================

export async function awardBadgeToAllUsers(input: {
    badgeId: string
    actorId: string
    userAgent: string | null
}): Promise<
    | { ok: true; awardedCount: number; totalUsers: number }
    | { ok: false; reason: "badge_not_found" }
> {
    const outcome = await db.transaction(async (tx) => {
        const [badge] = await tx
            .select({ id: badgeDefinitions.id, name: badgeDefinitions.name })
            .from(badgeDefinitions)
            .where(eq(badgeDefinitions.id, input.badgeId))
            .limit(1)
        if (!badge) {
            return {
                result: { ok: false as const, reason: "badge_not_found" as const },
                awardedUserIds: [] as string[],
            }
        }

        const allUsers = await tx.select({ id: user.id }).from(user)
        const CHUNK_SIZE = 1000
        let awardedCount = 0
        const awardedUserIds: string[] = []

        for (let index = 0; index < allUsers.length; index += CHUNK_SIZE) {
            const chunk = allUsers.slice(index, index + CHUNK_SIZE)
            if (chunk.length === 0) continue
            const inserted = await tx
                .insert(userBadges)
                .values(
                    chunk.map((row) => ({
                        userId: row.id,
                        badgeId: input.badgeId,
                        awardedAt: new Date(),
                    })),
                )
                .onConflictDoNothing({
                    target: [userBadges.userId, userBadges.badgeId],
                })
                .returning({ id: userBadges.id, userId: userBadges.userId })
            awardedCount += inserted.length
            for (const row of inserted) awardedUserIds.push(row.userId)
        }

        await writeAudit(tx, {
            actorId: input.actorId,
            action: "create",
            entityType: "badge",
            entityId: input.badgeId,
            beforeValue: null,
            afterValue: {
                badge_id: input.badgeId,
                total_users: allUsers.length,
                awarded_count: awardedCount,
            },
            metadata: {
                reason: "Badge awarded to all users by admin",
                badgeName: badge.name,
                kind: "award_all",
            },
            userAgent: input.userAgent,
        })

        return {
            result: {
                ok: true as const,
                awardedCount,
                totalUsers: allUsers.length,
            },
            awardedUserIds,
        }
    })
    try {
        await expireUserWidgetSnapshots({
            userIds: outcome.awardedUserIds,
            kinds: ["journey"],
        })
    } catch (error) {
        console.error("[api] widget snapshot expiry failed", error)
    }
    return outcome.result
}

export interface BackfillResult {
    success: boolean
    users_processed: number
    badges_awarded: number
    errors: string[]
}

export async function backfillBadges(input: {
    actorId: string
    userAgent: string | null
}): Promise<BackfillResult> {
    const allUsers = await db
        .select({
            id: user.id,
            isSupporter: user.isSupporter,
            passport: user.passport,
        })
        .from(user)

    if (allUsers.length === 0) {
        return {
            success: false,
            users_processed: 0,
            badges_awarded: 0,
            errors: ["No users found"],
        }
    }

    const badgeRows = await db
        .select({ id: badgeDefinitions.id, name: badgeDefinitions.name })
        .from(badgeDefinitions)
    const badgeIdByName = new Map<string, string>()
    for (const row of badgeRows) badgeIdByName.set(row.name, row.id)

    const scoutCounts = new Map<string, number>()
    const scoutRows = await db
        .select({
            userId: cafes.contributorId,
            total: drizzleCount(),
        })
        .from(cafes)
        .where(and(eq(cafes.isPublished, true), isNotNull(cafes.contributorId)))
        .groupBy(cafes.contributorId)
    for (const row of scoutRows) {
        if (row.userId) scoutCounts.set(row.userId, Number(row.total))
    }

    const reviewCounts = new Map<string, number>()
    const reviewRows = await db
        .select({ userId: reviews.userId, total: drizzleCount() })
        .from(reviews)
        .where(eq(reviews.status, "published"))
        .groupBy(reviews.userId)
    for (const row of reviewRows) {
        reviewCounts.set(row.userId, Number(row.total))
    }

    const maxVisitsByUser = new Map<string, number>()
    const visitRows = await db
        .select({
            userId: cafeVisits.userId,
            cafeId: cafeVisits.cafeId,
            total: drizzleCount(),
        })
        .from(cafeVisits)
        .groupBy(cafeVisits.userId, cafeVisits.cafeId)
    for (const row of visitRows) {
        const total = Number(row.total)
        const current = maxVisitsByUser.get(row.userId) ?? 0
        if (total > current) maxVisitsByUser.set(row.userId, total)
    }

    const regionsByUser = new Map<string, string[]>()
    const addRegion = (userId: string, region: string | null) => {
        if (!region) return
        const list = regionsByUser.get(userId) ?? []
        list.push(region)
        regionsByUser.set(userId, list)
    }

    const visitRegions = await db
        .selectDistinct({
            userId: cafeVisits.userId,
            region: cafes.region,
        })
        .from(cafeVisits)
        .innerJoin(cafes, eq(cafeVisits.cafeId, cafes.id))
    for (const row of visitRegions) addRegion(row.userId, row.region)

    const reviewRegions = await db
        .selectDistinct({ userId: reviews.userId, region: cafes.region })
        .from(reviews)
        .innerJoin(cafes, eq(reviews.cafeId, cafes.id))
        .where(eq(reviews.status, "published"))
    for (const row of reviewRegions) addRegion(row.userId, row.region)

    const visitedIdsByUser = new Map<string, string[]>()
    const allVisitedIds = new Set<string>()
    for (const row of allUsers) {
        const passport = row.passport as { visited_ids?: unknown } | null
        const ids = Array.isArray(passport?.visited_ids)
            ? passport.visited_ids.filter(
                  (value): value is string =>
                      typeof value === "string" && UUID_RE.test(value),
              )
            : []
        if (ids.length > 0) {
            visitedIdsByUser.set(row.id, ids)
            for (const id of ids) allVisitedIds.add(id)
        }
    }

    if (allVisitedIds.size > 0) {
        const passportCafes = await db
            .select({ id: cafes.id, region: cafes.region })
            .from(cafes)
            .where(inArray(cafes.id, [...allVisitedIds]))
        const regionByCafeId = new Map<string, string>()
        for (const cafe of passportCafes) {
            if (cafe.region) regionByCafeId.set(cafe.id, cafe.region)
        }
        for (const [userId, ids] of visitedIdsByUser) {
            for (const id of ids) {
                const region = regionByCafeId.get(id)
                if (region) addRegion(userId, region)
            }
        }
    }

    const pairs = new Map<string, { userId: string; badgeId: string }>()
    for (const row of allUsers) {
        const names = earnedBadgeNames({
            scoutCount: scoutCounts.get(row.id) ?? 0,
            reviewCount: reviewCounts.get(row.id) ?? 0,
            isSupporter: row.isSupporter ?? false,
            maxVisitsAtOneCafe: maxVisitsByUser.get(row.id) ?? 0,
            visitedRegions: regionsByUser.get(row.id) ?? [],
        })
        for (const name of names) {
            const badgeId = badgeIdByName.get(name)
            if (!badgeId) continue
            pairs.set(`${row.id}:${badgeId}`, { userId: row.id, badgeId })
        }
    }

    let badgesAwarded = 0
    const awardedUserIds = new Set<string>()
    await db.transaction(async (tx) => {
        const values = [...pairs.values()]
        const CHUNK_SIZE = 1000
        for (let index = 0; index < values.length; index += CHUNK_SIZE) {
            const chunk = values.slice(index, index + CHUNK_SIZE)
            if (chunk.length === 0) continue
            const inserted = await tx
                .insert(userBadges)
                .values(
                    chunk.map((row) => ({
                        userId: row.userId,
                        badgeId: row.badgeId,
                        awardedAt: new Date(),
                    })),
                )
                .onConflictDoNothing({
                    target: [userBadges.userId, userBadges.badgeId],
                })
                .returning({ id: userBadges.id, userId: userBadges.userId })
            badgesAwarded += inserted.length
            for (const row of inserted) awardedUserIds.add(row.userId)
        }

        await writeAudit(tx, {
            actorId: input.actorId,
            action: "update",
            entityType: "badge",
            entityId: input.actorId,
            beforeValue: null,
            afterValue: {
                users_processed: allUsers.length,
                badges_awarded: badgesAwarded,
            },
            metadata: { reason: "Badge backfill run by admin", kind: "backfill" },
            userAgent: input.userAgent,
        })
    })

    try {
        await expireUserWidgetSnapshots({
            userIds: [...awardedUserIds],
            kinds: ["journey"],
        })
    } catch (error) {
        console.error("[api] widget snapshot expiry failed", error)
    }

    return {
        success: true,
        users_processed: allUsers.length,
        badges_awarded: badgesAwarded,
        errors: [],
    }
}
