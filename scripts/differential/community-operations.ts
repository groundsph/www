import type { DifferentialContext, DifferentialOperation } from "@/utils/differential"

function limitFromInput(input: unknown): number {
    if (
        input &&
        typeof input === "object" &&
        "limit" in input &&
        typeof (input as { limit?: unknown }).limit === "number"
    ) {
        return (input as { limit: number }).limit
    }
    return 100
}

function systemListResult(entry: unknown, kind: "collections" | "crawls"): unknown[] {
    if (!entry || typeof entry !== "object") return []
    const values = Array.isArray(entry)
        ? entry
        : (entry as Record<string, unknown>)[kind] ?? (entry as Record<string, unknown>).data
    return Array.isArray(values) ? values : []
}

function normalizeCollection(value: unknown): unknown {
    if (!value || typeof value !== "object") return value
    const row = value as Record<string, unknown>
    const author = (row.author ?? {}) as Record<string, unknown>
    const createdAt = row.created_at ?? row.createdAt
    return {
        id: row.id,
        title: row.title,
        slug: row.slug,
        description: row.description ?? null,
        cover_image: row.cover_image ?? row.coverImage ?? null,
        item_count: row.item_count ?? row.itemCount ?? 0,
        is_public: row.is_public ?? row.isPublic ?? true,
        views_count: row.views_count ?? row.viewsCount ?? 0,
        likes_count: row.likes_count ?? row.likesCount ?? 0,
        created_at: createdAt instanceof Date ? createdAt.toISOString() : createdAt,
        author: {
            id: author.id ?? null,
            username: author.username ?? "",
            display_name: author.display_name ?? author.displayName ?? "",
            avatar_url: author.avatar_url ?? author.avatarUrl ?? null,
        },
    }
}

function normalizeCrawl(value: unknown): unknown {
    if (!value || typeof value !== "object") return value
    const row = value as Record<string, unknown>
    const author = (row.author ?? {}) as Record<string, unknown>
    const createdAt = row.created_at ?? row.createdAt
    return {
        id: row.id,
        title: row.title,
        slug: row.slug,
        description: row.description ?? null,
        cover_image: row.cover_image ?? row.coverImage ?? null,
        item_count: row.item_count ?? row.itemCount ?? 0,
        views_count: row.views_count ?? row.viewsCount ?? 0,
        likes_count: row.likes_count ?? row.likesCount ?? 0,
        saves_count: row.saves_count ?? row.savesCount ?? 0,
        created_at: createdAt instanceof Date ? createdAt.toISOString() : createdAt,
        author: {
            id: author.id ?? null,
            username: author.username ?? "",
            display_name: author.display_name ?? author.displayName ?? "",
            avatar_url: author.avatar_url ?? author.avatarUrl ?? null,
        },
    }
}

function normalizeList(
    list: unknown,
    normalizeItem: (value: unknown) => unknown,
): unknown {
    if (!Array.isArray(list)) return list
    return list
        .map(normalizeItem)
        .sort((left, right) => {
            const a = String((left as { id?: unknown })?.id ?? "")
            const b = String((right as { id?: unknown })?.id ?? "")
            return a.localeCompare(b)
        })
}

async function callSystemList<T>(
    ctx: DifferentialContext,
    load: () => Promise<T>,
): Promise<T> {
    const previous = process.env.DATABASE_URL
    process.env.DATABASE_URL = ctx.databaseUrl
    process.env.RESEND_API_KEY ??= "re_differential_placeholder"
    try {
        return await load()
    } finally {
        if (previous === undefined) delete process.env.DATABASE_URL
        else process.env.DATABASE_URL = previous
    }
}

export const communityOperations: DifferentialOperation[] = [
    {
        name: "community:collections:list",
        kind: "read",
        description:
            "Public collections listed through the System's getPublicCollections and GET /v1/community/collections",
        input: { limit: 100 },
        system: async (input, ctx) =>
            callSystemList(ctx, async () => {
                const { getPublicCollections } = await import("@/app/api/actions/community")
                const result = await getPublicCollections(
                    1,
                    limitFromInput(input),
                    "recent",
                )
                return systemListResult(result, "collections")
            }),
        api: async (input, ctx) => {
            const base = ctx.apiBaseUrl ?? "http://127.0.0.1:3001"
            const response = await ctx.fetch(
                `${base}/v1/community/collections?limit=${limitFromInput(input)}&sort=recent`,
            )
            if (!response.ok) {
                throw new Error(`GET /v1/community/collections returned ${response.status}`)
            }
            const body = (await response.json()) as { data?: unknown }
            return body.data
        },
        normalize: (value) => normalizeList(value, normalizeCollection),
    },
    {
        name: "community:crawls:list",
        kind: "read",
        description:
            "Public crawls listed through the System's getPublicCafeCrawls and GET /v1/community/crawls",
        input: { limit: 100 },
        system: async (input, ctx) =>
            callSystemList(ctx, async () => {
                const { getPublicCafeCrawls } = await import("@/app/api/actions/cafe-crawls")
                const result = await getPublicCafeCrawls(
                    1,
                    limitFromInput(input),
                    "recent",
                )
                return systemListResult(result, "crawls")
            }),
        api: async (input, ctx) => {
            const base = ctx.apiBaseUrl ?? "http://127.0.0.1:3001"
            const response = await ctx.fetch(
                `${base}/v1/community/crawls?limit=${limitFromInput(input)}&sort=recent`,
            )
            if (!response.ok) {
                throw new Error(`GET /v1/community/crawls returned ${response.status}`)
            }
            const body = (await response.json()) as { data?: unknown }
            return body.data
        },
        normalize: (value) => normalizeList(value, normalizeCrawl),
    },
]
