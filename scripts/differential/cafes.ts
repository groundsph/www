import type { DifferentialContext, DifferentialOperation } from "@/utils/differential"

const DEFAULT_LIST_LIMIT = 12

function listLimit(input: unknown): number {
    if (input && typeof input === "object" && "limit" in input) {
        const value = Number((input as { limit?: unknown }).limit)
        if (Number.isInteger(value) && value > 0) return value
    }
    return DEFAULT_LIST_LIMIT
}

async function withSystemDatabase<T>(
    ctx: DifferentialContext,
    run: () => Promise<T>,
): Promise<T> {
    const previous = process.env.DATABASE_URL
    process.env.DATABASE_URL = ctx.databaseUrl
    process.env.RESEND_API_KEY ??= "re_differential_placeholder"
    try {
        return await run()
    } finally {
        if (previous === undefined) delete process.env.DATABASE_URL
        else process.env.DATABASE_URL = previous
    }
}

async function selectPublicCafeSlug(ctx: DifferentialContext): Promise<string> {
    const rows = await ctx.query<{ slug: string }>(
        `SELECT slug
           FROM cafes
          WHERE is_published = true
            AND is_active = true
            AND is_test = false
          ORDER BY slug
          LIMIT 1`,
    )
    const slug = rows[0]?.slug
    if (!slug) {
        throw new Error("No public cafe found in the target database")
    }
    return slug
}

// `getAllCafes`' default branch returns `story` and `contributor` as null
// placeholders (it never loads them) and does not select the straw columns,
// while the API list deliberately omits relation placeholders and returns the
// real straw fields. Those list-only presentation details are excluded from
// the parity comparison.
const LIST_OMITTED_FIELDS = [
    "story",
    "contributor",
    "straw_type",
    "straw_type_other",
] as const

function normalizeCafeList(value: unknown): unknown {
    if (!Array.isArray(value)) return value
    return value
        .map((raw) => {
            if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw
            const row = { ...(raw as Record<string, unknown>) }
            for (const field of LIST_OMITTED_FIELDS) delete row[field]
            return row
        })
        .sort((left, right) => {
            const leftId = String((left as { id?: unknown })?.id ?? "")
            const rightId = String((right as { id?: unknown })?.id ?? "")
            return leftId.localeCompare(rightId)
        })
}

/**
 * Discovery parity operations. The System's list has no id tie-breaker on
 * equal timestamps, so both sides are compared in id order; every other field
 * is compared as returned.
 */
export const cafeOperations: DifferentialOperation[] = [
    {
        name: "cafes:list",
        kind: "read",
        description:
            "The published cafe list through the website's getAllCafes and GET /v1/cafes",
        input: { limit: DEFAULT_LIST_LIMIT },
        system: async (input, ctx) => {
            const limit = listLimit(input)
            return withSystemDatabase(ctx, async () => {
                const { getAllCafes } = await import("@/app/api/actions/cafe")
                return await getAllCafes(1, limit, {})
            })
        },
        api: async (input, ctx) => {
            const limit = listLimit(input)
            const response = await ctx.fetch(
                `${ctx.apiBaseUrl}/v1/cafes?limit=${limit}`,
            )
            if (!response.ok) {
                throw new Error(
                    `API returned ${response.status}: ${await response.text()}`,
                )
            }
            const body = (await response.json()) as { data?: unknown }
            return body.data
        },
        normalize: normalizeCafeList,
    },
    {
        name: "cafes:detail",
        kind: "read",
        description:
            "A cafe's full detail through the website's getCafeBySlug and GET /v1/cafes/:slug",
        input: {},
        system: async (_input, ctx) => {
            const slug = await selectPublicCafeSlug(ctx)
            return withSystemDatabase(ctx, async () => {
                const { getCafeBySlug } = await import("@/app/api/actions/cafe")
                return await getCafeBySlug(slug)
            })
        },
        api: async (_input, ctx) => {
            const slug = await selectPublicCafeSlug(ctx)
            const response = await ctx.fetch(
                `${ctx.apiBaseUrl}/v1/cafes/${encodeURIComponent(slug)}`,
            )
            if (!response.ok) {
                throw new Error(
                    `API returned ${response.status}: ${await response.text()}`,
                )
            }
            const body = (await response.json()) as { data?: unknown }
            return body.data
        },
    },
]

export const operations = cafeOperations
export default cafeOperations
