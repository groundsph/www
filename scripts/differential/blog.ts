import type { DifferentialContext, DifferentialOperation } from "@/utils/differential"

const DEFAULT_LIST_LIMIT = 12

function listLimit(input: unknown): number {
    if (input && typeof input === "object" && "limit" in input) {
        const value = Number((input as { limit?: unknown }).limit)
        if (Number.isInteger(value) && value > 0) return value
    }
    return DEFAULT_LIST_LIMIT
}

function extractPosts(value: unknown): unknown[] {
    if (!value || typeof value !== "object") return []
    const record = value as Record<string, unknown>
    if (Array.isArray(record.posts)) return record.posts
    if (Array.isArray(record.data)) return record.data
    return []
}

/**
 * The API returns `{ data, posts, page }` and the System returns
 * `{ posts, total, page, pageSize, hasMore }`. Both expose the same mapped
 * post shape; the System orders ties only by published_at, so equal
 * timestamps are compared in id order rather than failing on arbitrary
 * database tie order.
 */
function normalizePublishedList(value: unknown): unknown {
    return extractPosts(value)
        .map((post) => {
            if (!post || typeof post !== "object") return post
            return post
        })
        .sort((left, right) => {
            const a = String((left as { id?: unknown })?.id ?? "")
            const b = String((right as { id?: unknown })?.id ?? "")
            return a.localeCompare(b)
        })
}

export const blogOperations: DifferentialOperation[] = [
    {
        name: "blog:published-posts",
        kind: "read",
        description:
            "The published blog post list through the website's getPublishedBlogPosts and GET /v1/blog/posts",
        input: { limit: DEFAULT_LIST_LIMIT },
        system: async (input, ctx: DifferentialContext) => {
            const limit = listLimit(input)
            const previous = process.env.DATABASE_URL
            process.env.DATABASE_URL = ctx.databaseUrl
            try {
                const { getPublishedBlogPosts } = await import(
                    "@/app/api/actions/blog"
                )
                return await getPublishedBlogPosts({ page: 1, pageSize: limit })
            } finally {
                if (previous === undefined) delete process.env.DATABASE_URL
                else process.env.DATABASE_URL = previous
            }
        },
        api: async (input, ctx: DifferentialContext) => {
            const limit = listLimit(input)
            const response = await ctx.fetch(
                `${ctx.apiBaseUrl}/v1/blog/posts?limit=${limit}`,
            )
            if (!response.ok) {
                throw new Error(
                    `API returned ${response.status}: ${await response.text()}`,
                )
            }
            return await response.json()
        },
        normalize: normalizePublishedList,
    },
]

export const operations = blogOperations
export default blogOperations
