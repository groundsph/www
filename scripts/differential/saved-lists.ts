import type { DifferentialContext, DifferentialOperation } from "@/utils/differential"

interface SavedListsSnapshot {
    wishlist: string[]
    favourites: string[]
    visited: string[]
}

interface PassportShape {
    wishlist_ids?: unknown
    favorite_ids?: unknown
    visited_ids?: unknown
}

function stringArray(value: unknown): string[] {
    return Array.isArray(value)
        ? value.filter((entry): entry is string => typeof entry === "string")
        : []
}

async function selectSavedListUser(ctx: DifferentialContext): Promise<string | null> {
    const rows = await ctx.query<{ id: string }>(
        `select id::text as id
           from "user"
          where passport is not null
          order by id
          limit 1`,
    )
    if (rows[0]?.id) return rows[0].id
    const fallback = await ctx.query<{ id: string }>(
        `select id::text as id from "user" order by id limit 1`,
    )
    return fallback[0]?.id ?? null
}

async function existingNonTestCafeIds(
    ctx: DifferentialContext,
    ids: readonly string[],
): Promise<Set<string>> {
    if (ids.length === 0) return new Set()
    const rows = await ctx.query<{ id: string }>(
        `select id::text as id
           from cafes
          where id = any($1::uuid[])
            and coalesce(is_test, false) = false`,
        [[...new Set(ids)]],
    )
    return new Set(rows.map((row) => row.id))
}

function emptySnapshot(): SavedListsSnapshot {
    return { wishlist: [], favourites: [], visited: [] }
}

async function readSystemSavedLists(ctx: DifferentialContext): Promise<SavedListsSnapshot> {
    const userId = await selectSavedListUser(ctx)
    if (!userId) return emptySnapshot()

    const previous = process.env.DATABASE_URL
    process.env.DATABASE_URL = ctx.databaseUrl
    process.env.RESEND_API_KEY ??= "re_differential_placeholder"
    try {
        const { getFullProfileData } = await import("@/app/api/actions/profile")
        const result = await getFullProfileData(userId, userId)
        const passport = (result?.profile?.passport ?? null) as PassportShape | null
        const wishlist = stringArray(passport?.wishlist_ids)
        const favourites = stringArray(passport?.favorite_ids)
        const visited = stringArray(passport?.visited_ids)
        const visible = await existingNonTestCafeIds(ctx, [
            ...wishlist,
            ...favourites,
            ...visited,
        ])
        return {
            wishlist: wishlist.filter((id) => visible.has(id)),
            favourites: favourites.filter((id) => visible.has(id)),
            visited: visited.filter((id) => visible.has(id)),
        }
    } finally {
        if (previous === undefined) delete process.env.DATABASE_URL
        else process.env.DATABASE_URL = previous
    }
}

async function readApiSavedLists(ctx: DifferentialContext): Promise<SavedListsSnapshot> {
    const userId = await selectSavedListUser(ctx)
    if (!userId) return emptySnapshot()

    const previous = process.env.DATABASE_URL
    process.env.DATABASE_URL = ctx.databaseUrl
    try {
        const { listSavedCafes } = await import("../../api/src/me/saved-lists")
        const [wishlist, favourites, visited] = await Promise.all([
            listSavedCafes(userId, "wishlist", {}),
            listSavedCafes(userId, "favourite", {}),
            listSavedCafes(userId, "visited", {}),
        ])
        return {
            wishlist: wishlist.data.map((cafe) => cafe.id),
            favourites: favourites.data.map((cafe) => cafe.id),
            visited: visited.data.map((cafe) => cafe.id),
        }
    } finally {
        if (previous === undefined) delete process.env.DATABASE_URL
        else process.env.DATABASE_URL = previous
    }
}

/**
 * Saved-list operations compared by the differential harness.
 *
 * The System keeps wishlist, favourites and the visited list on
 * `user.passport`; the API reads the same stored state. Both sides are
 * normalised to the resolved, non-Test cafe ids in saved order.
 */
export const savedListOperations: DifferentialOperation[] = [
    {
        name: "me:saved-lists",
        kind: "read",
        description:
            "Wishlist, favourites and visited lists through the System's getFullProfileData and the API's saved-list reads",
        input: {},
        system: async (_input, ctx) => readSystemSavedLists(ctx),
        api: async (_input, ctx) => readApiSavedLists(ctx),
    },
]
