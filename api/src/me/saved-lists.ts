import { t } from "elysia"
import { and, eq, inArray, sql } from "drizzle-orm"
import { cafeVisits, cafes, favoriteIdempotencyKeys, user } from "@/db/schema"
import { omitTestCafes } from "@/utils/filters"
import { getDatabase } from "../db"
import { ApiError } from "../contract/errors"
import type { Viewer } from "../identity"
import { apiPath } from "../platform"
import {
    defineList,
    defineSorts,
    encodeCursor,
    failValidation,
    listQuerySchema,
    parseListQuery,
} from "../query"
import { visitsList } from "../profiles/lists"
import { readUserVisits } from "../profiles/repository"
import type { RouteRegistrar } from "./types"

const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const nullableString = t.Union([t.String(), t.Null()])

const SAVED_LIST = defineList({
    sorts: defineSorts({
        saved: { direction: "asc" },
    }),
    defaultSort: "saved",
    defaultLimit: 100,
    maxLimit: 100,
})

const savedListQuerySchema = listQuerySchema({ list: SAVED_LIST })
const visitsQuerySchema = listQuerySchema({ list: visitsList })

const cafeParamsSchema = t.Object({
    cafeId: t.String({ minLength: 1, maxLength: 64 }),
})

const pageSchema = t.Object({
    next_cursor: nullableString,
    has_more: t.Boolean(),
    limit: t.Number(),
})

const savedCafeSchema = t.Object({
    id: t.String(),
    name: t.String(),
    slug: t.String(),
    thumbnail: nullableString,
})

const visitedCafeSchema = t.Object({
    id: t.String(),
    name: t.String(),
    slug: t.String(),
    thumbnail: nullableString,
    visited_at: nullableString,
})

const savedListResponseSchema = t.Object({
    data: t.Array(savedCafeSchema),
    page: pageSchema,
})

const visitedListResponseSchema = t.Object({
    data: t.Array(visitedCafeSchema),
    page: pageSchema,
})

const toggleWishlistResponseSchema = t.Object({ added: t.Boolean() })
const toggleFavoriteResponseSchema = t.Object({ favorited: t.Boolean() })
const toggleVisitedResponseSchema = t.Object({ visited: t.Boolean() })

const setFavoriteBodySchema = t.Object({ favorited: t.Boolean() })
const setFavoriteHeadersSchema = t.Object({
    "idempotency-key": t.String({ minLength: 1, maxLength: 255 }),
})

function parseSetFavoriteBody(body: unknown): { favorited: boolean } {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
        failValidation("body", "A JSON object body is required.")
    }
    const record = body as Record<string, unknown>
    if (typeof record.favorited !== "boolean") {
        failValidation("favorited", "favorited must be a boolean.")
    }
    return { favorited: record.favorited }
}

const visitSchema = t.Object({
    cafeId: t.String(),
    cafeName: t.String(),
    cafeSlug: t.String(),
    cafeThumbnail: nullableString,
    visitCount: t.Number(),
    lastVisit: nullableString,
})

const visitListResponseSchema = t.Object({
    data: t.Array(visitSchema),
    page: pageSchema,
})

const visitCountResponseSchema = t.Object({
    visit_count: t.Number(),
    cafes_visited: t.Number(),
})

type SavedListKind = "wishlist" | "favourite" | "visited"

const PASSPORT_KEYS: Record<SavedListKind, string> = {
    wishlist: "wishlist_ids",
    favourite: "favorite_ids",
    visited: "visited_ids",
}

interface PassportVisit {
    cafe_id: string
    visited_at: string
}

function defaultPassport(kind: SavedListKind): Record<string, unknown> {
    if (kind === "visited") {
        return {
            visited_ids: [],
            visits: [],
            wishlist_ids: [],
            favorite_ids: [],
        }
    }
    return {
        visited_ids: [],
        wishlist_ids: [],
        favorite_ids: [],
    }
}

function passportRecord(value: unknown): Record<string, unknown> | null {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null
    return value as Record<string, unknown>
}

function stringArray(value: unknown): string[] {
    return Array.isArray(value)
        ? value.filter((entry): entry is string => typeof entry === "string")
        : []
}

function visitEntries(value: unknown): PassportVisit[] {
    if (!Array.isArray(value)) return []
    return value.filter(
        (entry): entry is PassportVisit =>
            !!entry &&
            typeof entry === "object" &&
            typeof (entry as { cafe_id?: unknown }).cafe_id === "string" &&
            typeof (entry as { visited_at?: unknown }).visited_at === "string",
    )
}

function requireViewer(viewer: Viewer | null): Viewer {
    if (!viewer) throw new ApiError("unauthenticated")
    return viewer
}

function readIdempotencyKey(request: Request): string {
    const raw = request.headers.get("idempotency-key")
    const key = raw?.trim() ?? ""
    if (key.length === 0 || key.length > 255) {
        failValidation(
            "idempotency-key",
            "Idempotency key must be between 1 and 255 characters",
        )
    }
    return key
}

function parseStoredResponse<T>(value: unknown): T {
    if (typeof value === "string") return JSON.parse(value) as T
    return value as T
}

async function loadPassport(userId: string): Promise<Record<string, unknown> | null> {
    const db = getDatabase()
    const [row] = await db
        .select({ passport: user.passport })
        .from(user)
        .where(eq(user.id, userId))
        .limit(1)
    if (!row) throw new ApiError("not_found")
    return passportRecord(row.passport)
}

export async function listSavedCafes(
    userId: string,
    kind: SavedListKind,
    query: Record<string, unknown>,
): Promise<{
    data: Array<{
        id: string
        name: string
        slug: string
        thumbnail: string | null
        visited_at?: string | null
    }>
    page: { next_cursor: string | null; has_more: boolean; limit: number }
}> {
    const parsed = parseListQuery(query, SAVED_LIST)
    const passport = await loadPassport(userId)
    const ids = passport ? stringArray(passport[PASSPORT_KEYS[kind]]) : []
    if (ids.length === 0) {
        return {
            data: [],
            page: { next_cursor: null, has_more: false, limit: parsed.limit },
        }
    }

    const db = getDatabase()
    const rows = await db
        .select({
            id: cafes.id,
            name: cafes.name,
            slug: cafes.slug,
            thumbnail: cafes.thumbnail,
        })
        .from(cafes)
        .where(and(inArray(cafes.id, [...new Set(ids)]), ...omitTestCafes([])))
    const byId = new Map(rows.map((row) => [row.id, row]))

    const visits = kind === "visited" && passport ? visitEntries(passport.visits) : []
    const items = ids
        .map((id) => {
            const cafe = byId.get(id)
            if (!cafe) return null
            if (kind !== "visited") return cafe
            const matchingVisits = visits.filter((visit) => visit.cafe_id === id)
            return {
                ...cafe,
                visited_at: matchingVisits.at(-1)?.visited_at ?? null,
            }
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)

    let start = 0
    if (parsed.cursor) {
        if (typeof parsed.cursor.value !== "number") {
            failValidation("cursor", "Cursor is malformed.")
        }
        start = parsed.cursor.value + 1
    }
    const window = items.slice(start, start + parsed.limit)
    const hasMore = items.length > start + parsed.limit
    const lastIndex = start + window.length - 1
    const last = window.at(-1)
    const nextCursor =
        hasMore && last
            ? encodeCursor({
                  sort: parsed.sort,
                  direction: parsed.direction,
                  value: lastIndex,
                  id: last.id,
              })
            : null

    return {
        data: window,
        page: {
            next_cursor: nextCursor,
            has_more: hasMore,
            limit: parsed.limit,
        },
    }
}

export async function toggleSavedList(
    userId: string,
    cafeId: string,
    kind: SavedListKind,
): Promise<{ added: boolean; favorited: boolean; visited: boolean }> {
    if (!UUID_RE.test(cafeId)) throw new ApiError("not_found")
    const db = getDatabase()

    return db.transaction(async (tx) => {
        const [cafe] = await tx
            .select({ id: cafes.id })
            .from(cafes)
            .where(eq(cafes.id, cafeId))
            .limit(1)
        if (!cafe) throw new ApiError("not_found")

        const [existingRow] = await tx
            .select({ passport: user.passport })
            .from(user)
            .where(eq(user.id, userId))
            .limit(1)
            .for("update")
        if (!existingRow) throw new ApiError("not_found")

        const raw = passportRecord(existingRow.passport)
        const base = raw ?? defaultPassport(kind)
        const key = PASSPORT_KEYS[kind]
        const ids = new Set(stringArray(base[key]))
        const isPresent = ids.has(cafeId)
        if (isPresent) {
            ids.delete(cafeId)
        } else {
            ids.add(cafeId)
        }
        const nextIds = Array.from(ids)

        let next: Record<string, unknown>
        if (kind === "visited") {
            const existingVisits = visitEntries(base.visits)
            const nextVisits = isPresent
                ? existingVisits.filter((visit) => visit.cafe_id !== cafeId)
                : [
                      ...existingVisits,
                      { cafe_id: cafeId, visited_at: new Date().toISOString() },
                  ]
            next = {
                ...base,
                visited_ids: nextIds,
                visits: nextVisits,
            }
        } else {
            next = {
                ...base,
                [key]: nextIds,
            }
        }

        await tx.update(user).set({ passport: next }).where(eq(user.id, userId))
        return {
            added: kind === "wishlist" ? !isPresent : false,
            favorited: kind === "favourite" ? !isPresent : false,
            visited: kind === "visited" ? !isPresent : false,
        }
    })
}

export async function setFavorite(input: {
    userId: string
    cafeId: string
    favorited: boolean
    idempotencyKey: string
}): Promise<{ favorited: boolean }> {
    if (!UUID_RE.test(input.cafeId)) throw new ApiError("not_found")
    const idempotencyKey = input.idempotencyKey.trim()
    if (idempotencyKey.length === 0 || idempotencyKey.length > 255) {
        failValidation(
            "idempotency-key",
            "Idempotency key must be between 1 and 255 characters",
        )
    }
    const operation = `set_favourite:${input.cafeId}`
    const db = getDatabase()

    return db.transaction(async (tx) => {
        await tx.execute(
            sql`SELECT pg_advisory_xact_lock(hashtextextended(${`favourites:set:${input.userId}:${operation}:${idempotencyKey}`}, 0))`,
        )
        const [existing] = await tx
            .select({
                responseBody: favoriteIdempotencyKeys.responseBody,
            })
            .from(favoriteIdempotencyKeys)
            .where(
                and(
                    eq(favoriteIdempotencyKeys.userId, input.userId),
                    eq(favoriteIdempotencyKeys.operation, operation),
                    eq(favoriteIdempotencyKeys.idempotencyKey, idempotencyKey),
                ),
            )
            .limit(1)
        if (existing) {
            return parseStoredResponse<{ favorited: boolean }>(
                existing.responseBody,
            )
        }

        const [cafe] = await tx
            .select({ id: cafes.id })
            .from(cafes)
            .where(eq(cafes.id, input.cafeId))
            .limit(1)
        if (!cafe) throw new ApiError("not_found")

        const [existingRow] = await tx
            .select({ passport: user.passport })
            .from(user)
            .where(eq(user.id, input.userId))
            .limit(1)
            .for("update")
        if (!existingRow) throw new ApiError("not_found")

        const raw = passportRecord(existingRow.passport)
        const base = raw ?? defaultPassport("favourite")
        const ids = new Set(stringArray(base.favorite_ids))
        if (input.favorited) {
            ids.add(input.cafeId)
        } else {
            ids.delete(input.cafeId)
        }
        const next = {
            ...base,
            favorite_ids: Array.from(ids),
        }
        await tx.update(user).set({ passport: next }).where(eq(user.id, input.userId))
        const body = { favorited: ids.has(input.cafeId) }

        await tx.insert(favoriteIdempotencyKeys).values({
            userId: input.userId,
            operation,
            idempotencyKey,
            responseStatus: 200,
            responseBody: body,
        })
        return body
    })
}

async function visitStatsFor(userId: string): Promise<{
    visit_count: number
    cafes_visited: number
}> {
    const db = getDatabase()
    const [row] = await db
        .select({
            visitCount: sql<number>`count(distinct (${cafeVisits.visitedAt} AT TIME ZONE 'Asia/Manila')::date)`,
            cafesVisited: sql<number>`count(distinct ${cafeVisits.cafeId})`,
        })
        .from(cafeVisits)
        .where(eq(cafeVisits.userId, userId))
    return {
        visit_count: Number(row?.visitCount ?? 0),
        cafes_visited: Number(row?.cafesVisited ?? 0),
    }
}

export function registerSavedListRoutes(app: RouteRegistrar): void {
    app.get(
        apiPath("/me/wishlist"),
        async ({
            viewer,
            query,
        }: {
            viewer: Viewer | null
            query: Record<string, unknown>
        }) => {
            const current = requireViewer(viewer)
            return listSavedCafes(current.id, "wishlist", query)
        },
        {
            query: savedListQuerySchema,
            auth: "session",
            response: { 200: savedListResponseSchema },
            detail: {
                tags: ["me"],
                summary: "The caller's wishlist",
            },
        },
    )

    app.post(
        apiPath("/me/wishlist/:cafeId"),
        async ({
            viewer,
            params,
        }: {
            viewer: Viewer | null
            params: { cafeId: string }
        }) => {
            const current = requireViewer(viewer)
            const result = await toggleSavedList(current.id, params.cafeId, "wishlist")
            return { added: result.added }
        },
        {
            params: cafeParamsSchema,
            auth: "session",
            response: { 200: toggleWishlistResponseSchema },
            detail: {
                tags: ["me"],
                summary: "Add or remove a cafe from the caller's wishlist",
            },
        },
    )

    app.get(
        apiPath("/me/favourites"),
        async ({
            viewer,
            query,
        }: {
            viewer: Viewer | null
            query: Record<string, unknown>
        }) => {
            const current = requireViewer(viewer)
            return listSavedCafes(current.id, "favourite", query)
        },
        {
            query: savedListQuerySchema,
            auth: "session",
            response: { 200: savedListResponseSchema },
            detail: {
                tags: ["me"],
                summary: "The caller's favourites list",
            },
        },
    )

    app.post(
        apiPath("/me/favourites/:cafeId"),
        async ({
            viewer,
            params,
        }: {
            viewer: Viewer | null
            params: { cafeId: string }
        }) => {
            const current = requireViewer(viewer)
            const result = await toggleSavedList(current.id, params.cafeId, "favourite")
            return { favorited: result.favorited }
        },
        {
            params: cafeParamsSchema,
            auth: "session",
            response: { 200: toggleFavoriteResponseSchema },
            detail: {
                tags: ["me"],
                summary: "Add or remove a cafe from the caller's favourites",
            },
        },
    )

    app.put(
        apiPath("/me/favourites/:cafeId"),
        async ({
            viewer,
            params,
            body,
            request,
        }: {
            viewer: Viewer | null
            params: { cafeId: string }
            body: { favorited: boolean }
            request: Request
        }) => {
            const current = requireViewer(viewer)
            const parsed = parseSetFavoriteBody(body)
            return setFavorite({
                userId: current.id,
                cafeId: params.cafeId,
                favorited: parsed.favorited,
                idempotencyKey: readIdempotencyKey(request),
            })
        },
        {
            params: cafeParamsSchema,
            headers: setFavoriteHeadersSchema,
            auth: "session",
            response: { 200: toggleFavoriteResponseSchema },
            detail: {
                tags: ["me"],
                summary: "Set whether a cafe is in the caller's favourites",
                "x-request-body": {
                    contentType: "application/json",
                    required: true,
                    schema: setFavoriteBodySchema,
                },
            },
        } as never,
    )

    app.get(
        apiPath("/me/visited"),
        async ({
            viewer,
            query,
        }: {
            viewer: Viewer | null
            query: Record<string, unknown>
        }) => {
            const current = requireViewer(viewer)
            return listSavedCafes(current.id, "visited", query)
        },
        {
            query: savedListQuerySchema,
            auth: "session",
            response: { 200: visitedListResponseSchema },
            detail: {
                tags: ["me"],
                summary: "The caller's visited list",
            },
        },
    )

    app.post(
        apiPath("/me/visited/:cafeId"),
        async ({
            viewer,
            params,
        }: {
            viewer: Viewer | null
            params: { cafeId: string }
        }) => {
            const current = requireViewer(viewer)
            const result = await toggleSavedList(current.id, params.cafeId, "visited")
            return { visited: result.visited }
        },
        {
            params: cafeParamsSchema,
            auth: "session",
            response: { 200: toggleVisitedResponseSchema },
            detail: {
                tags: ["me"],
                summary: "Add or remove a cafe from the caller's visited list",
            },
        },
    )

    app.get(
        apiPath("/me/visits"),
        async ({
            viewer,
            query,
        }: {
            viewer: Viewer | null
            query: Record<string, unknown>
        }) => {
            const current = requireViewer(viewer)
            const parsed = parseListQuery(query, visitsList)
            return readUserVisits(current.id, parsed)
        },
        {
            query: visitsQuerySchema,
            auth: "session",
            response: { 200: visitListResponseSchema },
            detail: {
                tags: ["me"],
                summary: "The caller's visits grouped by cafe",
            },
        },
    )

    app.get(
        apiPath("/me/visits/count"),
        async ({ viewer }: { viewer: Viewer | null }) => {
            const current = requireViewer(viewer)
            return visitStatsFor(current.id)
        },
        {
            auth: "session",
            response: { 200: visitCountResponseSchema },
            detail: {
                tags: ["me"],
                summary: "The caller's visit count in days and distinct cafes visited",
            },
        },
    )
}
