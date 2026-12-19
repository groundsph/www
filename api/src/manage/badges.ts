import { Elysia, t } from "elysia"
import { ApiError } from "../contract/errors"
import type { Viewer } from "../identity"
import { failValidation, listQuerySchema } from "../query"
import {
    awardBadge,
    awardBadgeToAllUsers,
    backfillBadges,
    BADGE_USERS_LIST,
    BADGES_LIST,
    createBadge,
    deleteBadge,
    listBadges,
    listUsersWithBadge,
    parseBadgeListParams,
    parseBadgeUsersListParams,
    revokeBadge,
    searchUsersForBadge,
    updateBadge,
    UUID_RE,
    type CreateBadgeInput,
    type UpdateBadgeInput,
} from "./badges-repository"

const categorySchema = t.Union([
    t.Literal("achievement"),
    t.Literal("monetary"),
    t.Literal("social"),
])

const raritySchema = t.Union([
    t.Literal("common"),
    t.Literal("rare"),
    t.Literal("legendary"),
])

const metadataSchema = t.Union([t.Record(t.String(), t.Any()), t.Null()])

const createBadgeBody = t.Object({
    name: t.String(),
    description: t.String(),
    image_url: t.String(),
    category: categorySchema,
    rarity: raritySchema,
    metadata: t.Optional(metadataSchema),
})

const updateBadgeBody = t.Object({
    name: t.Optional(t.String()),
    description: t.Optional(t.String()),
    image_url: t.Optional(t.String()),
    category: t.Optional(categorySchema),
    rarity: t.Optional(raritySchema),
    metadata: t.Optional(metadataSchema),
})

const awardBody = t.Object({
    user_id: t.String(),
    evidence_url: t.Optional(t.Union([t.String(), t.Null()])),
})

const revokeBody = t.Object({
    user_id: t.String(),
})

const searchQuerySchema = t.Object({
    q: t.Optional(t.String()),
    query: t.Optional(t.String()),
    limit: t.Optional(t.Numeric({ minimum: 1, maximum: 50 })),
})

function requireId(id: string | undefined): string {
    if (!id || !UUID_RE.test(id)) throw new ApiError("not_found")
    return id
}

function requireUuidField(value: string, field: string): string {
    if (!UUID_RE.test(value)) {
        failValidation(field, `${field} must be a UUID.`)
    }
    return value
}

function requireViewer(context: unknown): Viewer {
    const viewer = (context as { viewer?: Viewer | null }).viewer ?? null
    if (!viewer) throw new ApiError("unauthenticated")
    return viewer
}

export function manageBadgesPlugin() {
    return new Elysia({ name: "grounds-manage-badges" })
        .get(
            "/v1/manage/badges",
            ({ query }) => {
                const params = parseBadgeListParams(query as Record<string, unknown>)
                return listBadges(params)
            },
            {
                query: listQuerySchema({ list: BADGES_LIST, access: "admin" }),
                auth: { role: "admin" },
                detail: { tags: ["manage"], summary: "List badge definitions" },
            },
        )
        .get(
            "/v1/manage/badges/search-users",
            async ({ query }) => {
                const raw = query.q ?? query.query ?? ""
                const limit = query.limit === undefined ? 10 : Number(query.limit)
                return { data: await searchUsersForBadge(raw, limit) }
            },
            {
                query: searchQuerySchema,
                auth: { role: "admin" },
                detail: { tags: ["manage"], summary: "Search people for badge awarding" },
            },
        )
        .post(
            "/v1/manage/badges/backfill",
            async (context) => {
                const viewer = requireViewer(context)
                const result = await backfillBadges({
                    actorId: viewer.id,
                    userAgent: context.request.headers.get("user-agent"),
                })
                return { data: result }
            },
            {
                body: t.Optional(t.Object({})),
                auth: { role: "admin" },
                detail: { tags: ["manage"], summary: "Backfill earned badges for all users" },
            },
        )
        .post(
            "/v1/manage/badges",
            async (context) => {
                const viewer = requireViewer(context)
                const badge = await createBadge(
                    context.body as CreateBadgeInput,
                    {
                        id: viewer.id,
                        userAgent: context.request.headers.get("user-agent"),
                    },
                )
                if (context.set) context.set.status = 201
                return { data: badge }
            },
            {
                body: createBadgeBody,
                auth: { role: "admin" },
                detail: { tags: ["manage"], summary: "Create a badge definition" },
            },
        )
        .patch(
            "/v1/manage/badges/:id",
            async (context) => {
                const viewer = requireViewer(context)
                const id = requireId(context.params.id)
                const badge = await updateBadge(
                    id,
                    context.body as UpdateBadgeInput,
                    {
                        id: viewer.id,
                        userAgent: context.request.headers.get("user-agent"),
                    },
                )
                if (!badge) throw new ApiError("not_found")
                return { data: badge }
            },
            {
                params: t.Object({ id: t.String() }),
                body: updateBadgeBody,
                auth: { role: "admin" },
                detail: { tags: ["manage"], summary: "Edit a badge definition" },
            },
        )
        .delete(
            "/v1/manage/badges/:id",
            async (context) => {
                const viewer = requireViewer(context)
                const id = requireId(context.params.id)
                const deleted = await deleteBadge(id, {
                    id: viewer.id,
                    userAgent: context.request.headers.get("user-agent"),
                })
                if (!deleted) throw new ApiError("not_found")
                return { data: { id: deleted.id, deleted: true } }
            },
            {
                params: t.Object({ id: t.String() }),
                auth: { role: "admin" },
                detail: { tags: ["manage"], summary: "Delete a badge definition" },
            },
        )
        .post(
            "/v1/manage/badges/:id/award",
            async (context) => {
                const viewer = requireViewer(context)
                const badgeId = requireId(context.params.id)
                const body = context.body as {
                    user_id: string
                    evidence_url?: string | null
                }
                const userId = requireUuidField(body.user_id, "user_id")
                const result = await awardBadge({
                    badgeId,
                    userId,
                    evidenceUrl: body.evidence_url ?? null,
                    actorId: viewer.id,
                    userAgent: context.request.headers.get("user-agent"),
                })
                if (!result.ok) throw new ApiError("not_found")
                return {
                    data: {
                        ...result.award,
                        awarded: result.inserted,
                    },
                }
            },
            {
                params: t.Object({ id: t.String() }),
                body: awardBody,
                auth: { role: "admin" },
                detail: { tags: ["manage"], summary: "Award a badge to a person" },
            },
        )
        .post(
            "/v1/manage/badges/:id/revoke",
            async (context) => {
                const viewer = requireViewer(context)
                const badgeId = requireId(context.params.id)
                const body = context.body as { user_id: string }
                const userId = requireUuidField(body.user_id, "user_id")
                const result = await revokeBadge({
                    badgeId,
                    userId,
                    actorId: viewer.id,
                    userAgent: context.request.headers.get("user-agent"),
                })
                if (!result.ok) throw new ApiError("not_found")
                return {
                    data: {
                        badge_id: badgeId,
                        user_id: userId,
                        revoked: result.revoked,
                    },
                }
            },
            {
                params: t.Object({ id: t.String() }),
                body: revokeBody,
                auth: { role: "admin" },
                detail: { tags: ["manage"], summary: "Revoke a badge from a person" },
            },
        )
        .post(
            "/v1/manage/badges/:id/award-all",
            async (context) => {
                const viewer = requireViewer(context)
                const badgeId = requireId(context.params.id)
                const result = await awardBadgeToAllUsers({
                    badgeId,
                    actorId: viewer.id,
                    userAgent: context.request.headers.get("user-agent"),
                })
                if (!result.ok) throw new ApiError("not_found")
                return {
                    data: {
                        badge_id: badgeId,
                        awarded_count: result.awardedCount,
                        total_users: result.totalUsers,
                    },
                }
            },
            {
                params: t.Object({ id: t.String() }),
                auth: { role: "admin" },
                detail: { tags: ["manage"], summary: "Award a badge to every account" },
            },
        )
        .get(
            "/v1/manage/badges/:id/users",
            async (context) => {
                const badgeId = requireId(context.params.id)
                const params = parseBadgeUsersListParams(
                    context.query as Record<string, unknown>,
                )
                const result = await listUsersWithBadge(badgeId, params)
                if (!result) throw new ApiError("not_found")
                return result
            },
            {
                params: t.Object({ id: t.String() }),
                query: listQuerySchema({ list: BADGE_USERS_LIST, access: "admin" }),
                auth: { role: "admin" },
                detail: { tags: ["manage"], summary: "People holding a badge" },
            },
        )
}
