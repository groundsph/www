import type { DifferentialContext, DifferentialOperation } from "@/utils/differential"

const DEFAULT_LIST_LIMIT = 12
const DEFAULT_REVIEW_LIMIT = 10
const DEFAULT_CONTRIBUTIONS_LIMIT = 20

function listLimit(input: unknown): number {
    if (input && typeof input === "object" && "limit" in input) {
        const value = Number((input as { limit?: unknown }).limit)
        if (Number.isInteger(value) && value > 0) return value
    }
    return DEFAULT_LIST_LIMIT
}

function limitFrom(input: unknown, fallback: number): number {
    if (
        input &&
        typeof input === "object" &&
        "limit" in input &&
        typeof (input as { limit?: unknown }).limit === "number"
    ) {
        return (input as { limit: number }).limit
    }
    return fallback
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

async function selectPublicCafeHaving(
    ctx: DifferentialContext,
    condition: string,
): Promise<string> {
    const rows = await ctx.query<{ slug: string }>(
        `SELECT c.slug
           FROM cafes c
          WHERE c.is_published = true
            AND c.is_active = true
            AND c.is_test = false
            AND (${condition})
          ORDER BY c.slug
          LIMIT 1`,
    )
    return rows[0]?.slug ?? selectPublicCafeSlug(ctx)
}

async function selectPublicCafeWithSlug(
    ctx: DifferentialContext,
    slug: string,
): Promise<{ id: string; slug: string }> {
    const rows = await ctx.query<{ id: string; slug: string }>(
        `SELECT id::text AS id, slug
           FROM cafes
          WHERE slug = $1
            AND is_published = true
            AND is_active = true
            AND is_test = false
          LIMIT 1`,
        [slug],
    )
    const row = rows[0]
    if (!row) throw new Error(`Public cafe not found for slug ${slug}`)
    return row
}

// ── Lazy System auth/database mocks for session-backed actions ─────────────

let mockSessionUserId: string | null = null
let systemMocksInstalled = false

async function installSystemMocks(): Promise<void> {
    if (systemMocksInstalled) return
    const { mock } = await import("bun:test")
    mock.module("@/lib/auth", () => ({
        auth: {
            api: {
                getSession: async () =>
                    mockSessionUserId
                        ? { user: { id: mockSessionUserId } }
                        : null,
            },
        },
        getCurrentUser: async () =>
            mockSessionUserId ? { id: mockSessionUserId } : null,
    }))
    mock.module("next/headers", () => ({
        headers: async () => new Headers(),
    }))
    mock.module("next/cache", () => ({
        revalidatePath: () => undefined,
        revalidateTag: () => undefined,
    }))
    systemMocksInstalled = true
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

const MENU_FIELDS = [
    "id",
    "cafe_id",
    "name",
    "description",
    "category",
    "price",
    "image_url",
    "is_available",
    "is_signature",
    "is_showcased",
    "is_food",
    "is_hot",
    "is_cold",
    "calories",
    "is_vegan",
    "is_vegetarian",
    "allergens",
    "size_options",
    "last_updated_by",
    "community_submitted",
    "sort_order",
    "created_at",
    "updated_at",
] as const

function pickFields(
    value: unknown,
    fields: readonly string[],
): Record<string, unknown> | unknown {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value
    const row = value as Record<string, unknown>
    const result: Record<string, unknown> = {}
    for (const field of fields) result[field] = row[field] ?? null
    return result
}

function normalizeMenu(value: unknown): unknown {
    const container = value as { data?: unknown; menu?: unknown } | unknown[]
    const items = Array.isArray(container)
        ? container
        : Array.isArray(container?.data)
          ? container.data
          : Array.isArray(container?.menu)
            ? container.menu
            : []
    return items
        .map((item) => pickFields(item, MENU_FIELDS))
        .sort((left, right) => {
            const a = String((left as { id?: unknown })?.id ?? "")
            const b = String((right as { id?: unknown })?.id ?? "")
            return a.localeCompare(b)
        })
}

const REVIEW_FIELDS = [
    "id",
    "rating",
    "comment",
    "created_at",
    "user_id",
    "images",
    "likes_count",
    "is_edited",
    "is_pinned_by_owner",
    "pinned_at",
] as const

function normalizeReview(value: unknown): unknown {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value
    const row = value as Record<string, unknown>
    const base = pickFields(row, REVIEW_FIELDS) as Record<string, unknown>
    const interactions = Array.isArray(row.review_interactions)
        ? [...row.review_interactions]
              .map((entry) => {
                  if (!entry || typeof entry !== "object") return entry
                  const item = entry as Record<string, unknown>
                  return {
                      user_id: item.user_id ?? null,
                      interaction_type: item.interaction_type ?? null,
                  }
              })
              .sort((left, right) => {
                  const a = left as Record<string, unknown> | null
                  const b = right as Record<string, unknown> | null
                  return `${a?.user_id}:${a?.interaction_type}`.localeCompare(
                      `${b?.user_id}:${b?.interaction_type}`,
                  )
              })
        : []
    const author =
        row.author && typeof row.author === "object"
            ? {
                  display_name:
                      (row.author as Record<string, unknown>).display_name ?? null,
                  username:
                      (row.author as Record<string, unknown>).username ?? null,
                  avatar_url:
                      (row.author as Record<string, unknown>).avatar_url ?? null,
              }
            : null
    const response =
        row.owner_response &&
        typeof row.owner_response === "object" &&
        !Array.isArray(row.owner_response)
            ? (() => {
                  const ownerResponse = row.owner_response as Record<
                      string,
                      unknown
                  >
                  const owner =
                      ownerResponse.owner &&
                      typeof ownerResponse.owner === "object"
                          ? {
                                display_name:
                                    (ownerResponse.owner as Record<
                                        string,
                                        unknown
                                    >).display_name ?? null,
                                avatar_url:
                                    (ownerResponse.owner as Record<
                                        string,
                                        unknown
                                    >).avatar_url ?? null,
                            }
                          : null
                  return {
                      id: ownerResponse.id ?? null,
                      response_text: ownerResponse.response_text ?? null,
                      created_at: ownerResponse.created_at ?? null,
                      updated_at: ownerResponse.updated_at ?? null,
                      owner,
                  }
              })()
            : null
    return {
        ...base,
        review_interactions: interactions,
        author,
        owner_response: response,
    }
}

function normalizeReviews(value: unknown): unknown {
    const container = value as Record<string, unknown>
    const rawReviews = Array.isArray(value)
        ? value
        : Array.isArray(container?.reviews)
          ? container.reviews
          : Array.isArray(container?.data)
            ? container.data
            : []
    const reviews = rawReviews
        .map((review) => normalizeReview(review))
        .sort((left, right) => {
            const a = String((left as { id?: unknown })?.id ?? "")
            const b = String((right as { id?: unknown })?.id ?? "")
            return a.localeCompare(b)
        })
    const total =
        typeof container?.total === "number"
            ? container.total
            : reviews.length
    const hasMore =
        typeof container?.hasMore === "boolean"
            ? container.hasMore
            : typeof container?.has_more === "boolean"
              ? container.has_more
              : Boolean((container?.page as Record<string, unknown> | undefined)?.has_more)
    return { reviews, total, has_more: hasMore }
}

const CONTRIBUTION_FIELDS = [
    "id",
    "user_id",
    "cafe_id",
    "action_type",
    "details",
    "created_at",
] as const

function normalizeContributions(value: unknown): unknown {
    const container = value as { data?: unknown; contributions?: unknown }
    const rows = Array.isArray(value)
        ? value
        : Array.isArray(container?.data)
          ? container.data
          : Array.isArray(container?.contributions)
            ? container.contributions
            : []
    return rows
        .map((row) => {
            const record = row as Record<string, unknown>
            const author =
                record.author &&
                typeof record.author === "object" &&
                !Array.isArray(record.author)
                    ? pickFields(record.author, [
                          "id",
                          "username",
                          "display_name",
                          "avatar_url",
                      ])
                    : null
            return {
                ...(pickFields(row, CONTRIBUTION_FIELDS) as Record<
                    string,
                    unknown
                >),
                author,
            }
        })
        .sort((left, right) => {
            const a = String((left as { id?: unknown })?.id ?? "")
            const b = String((right as { id?: unknown })?.id ?? "")
            return a.localeCompare(b)
        })
}

function normalizeStory(value: unknown): unknown {
    if (value === null || value === undefined) return { content: null }
    if (typeof value === "string") return { content: value }
    if (typeof value !== "object" || Array.isArray(value)) return value
    const row = value as Record<string, unknown>
    const content =
        typeof row.content === "string"
            ? row.content
            : row.story &&
                typeof row.story === "object" &&
                typeof (row.story as Record<string, unknown>).content === "string"
              ? ((row.story as Record<string, unknown>).content as string)
              : row.data &&
                  typeof row.data === "object" &&
                  typeof (row.data as Record<string, unknown>).content === "string"
                ? ((row.data as Record<string, unknown>).content as string)
                : null
    return { content }
}

function normalizeVisitors(value: unknown): unknown {
    if (!Array.isArray(value)) return []
    return value
        .map((entry) => {
            if (!entry || typeof entry !== "object") return entry
            const row = entry as Record<string, unknown>
            return {
                userId: row.userId ?? row.user_id ?? null,
                username: row.username ?? null,
                displayName: row.displayName ?? row.display_name ?? null,
                avatarUrl: row.avatarUrl ?? row.avatar_url ?? null,
                visitedAt: row.visitedAt ?? row.visited_at ?? null,
            }
        })
        .sort((left, right) => {
            const a = left as Record<string, unknown> | null
            const b = right as Record<string, unknown> | null
            return `${a?.userId}:${a?.visitedAt}`.localeCompare(
                `${b?.userId}:${b?.visitedAt}`,
            )
        })
}

function normalizeVisits(value: unknown): unknown {
    const row = (value ?? {}) as Record<string, unknown>
    const today = (row.today ?? {}) as Record<string, unknown>
    return {
        totalVisits: Number(row.totalVisits ?? row.total_visits ?? 0),
        uniqueVisitors: Number(row.uniqueVisitors ?? row.unique_visitors ?? 0),
        visitors: normalizeVisitors(row.visitors ?? today.visitors ?? []),
    }
}

const COLLECTION_FIELDS = [
    "id",
    "title",
    "slug",
    "coverImage",
    "itemCount",
    "isPublic",
    "hasCafe",
] as const

function normalizeCollections(value: unknown): unknown {
    const container = value as { data?: unknown; collections?: unknown }
    const rows = Array.isArray(value)
        ? value
        : Array.isArray(container?.data)
          ? container.data
          : Array.isArray(container?.collections)
            ? container.collections
            : []
    return rows
        .map((entry) => {
            const row = entry as Record<string, unknown>
            const canonical: Record<string, unknown> = {
                id: row.id ?? null,
                title: row.title ?? null,
                slug: row.slug ?? null,
                coverImage: row.coverImage ?? row.cover_image ?? null,
                itemCount: row.itemCount ?? row.item_count ?? 0,
                isPublic: row.isPublic ?? row.is_public ?? true,
                hasCafe: row.hasCafe ?? row.has_cafe ?? false,
            }
            return pickFields(canonical, COLLECTION_FIELDS)
        })
        .sort((left, right) => {
            const a = String((left as { id?: unknown })?.id ?? "")
            const b = String((right as { id?: unknown })?.id ?? "")
            return a.localeCompare(b)
        })
}

async function selectCollectionProbe(
    ctx: DifferentialContext,
): Promise<{ userId: string; cafeId: string; slug: string }> {
    const rows = await ctx.query<{
        user_id: string
        cafe_id: string
        slug: string
    }>(
        `SELECT c.user_id::text AS user_id,
                ca.id::text AS cafe_id,
                ca.slug AS slug
           FROM collections c
           CROSS JOIN LATERAL jsonb_array_elements(
               coalesce(c.items, '[]'::jsonb)
           ) item
           JOIN cafes ca ON ca.id::text = item->>'cafeId'
          WHERE ca.is_published = true
            AND ca.is_active = true
            AND coalesce(ca.is_test, false) = false
          ORDER BY c.created_at DESC NULLS LAST, c.id
          LIMIT 1`,
    )
    const found = rows[0]
    if (found) {
        return {
            userId: found.user_id,
            cafeId: found.cafe_id,
            slug: found.slug,
        }
    }
    const slug = await selectPublicCafeSlug(ctx)
    const cafe = await selectPublicCafeWithSlug(ctx, slug)
    const users = await ctx.query<{ id: string }>(
        `SELECT id::text AS id FROM "user" ORDER BY id LIMIT 1`,
    )
    const userId = users[0]?.id
    if (!userId) throw new Error("No user found in the target database")
    return { userId, cafeId: cafe.id, slug }
}

const REPORT_PROBE_USER_ID = "00000000-0000-4000-8000-000000000030"
const REPORT_PROBE_CAFE_ID = "00000000-0000-4000-8000-000000000301"
const REPORT_PROBE_SLUG = "differential-cafe-report-30"
const REPORT_PROBE_USERNAME = "differential_cafe_report_30"
const REPORT_PROBE_EMAIL = "differential-cafe-report-30@example.invalid"

async function resetReportProbe(ctx: DifferentialContext): Promise<void> {
    await ctx.query(
        `DELETE FROM cafes WHERE id = $1 OR slug = $2`,
        [REPORT_PROBE_CAFE_ID, REPORT_PROBE_SLUG],
    )
    await ctx.query(`DELETE FROM "user" WHERE id = $1`, [
        REPORT_PROBE_USER_ID,
    ])
}

async function seedReportProbe(ctx: DifferentialContext): Promise<void> {
    await ctx.query(
        `INSERT INTO "user"
            (id, name, email, username, role, is_private, profile_completed)
         VALUES ($1, 'Differential Cafe Report Probe', $2, $3, 'user', false, true)`,
        [REPORT_PROBE_USER_ID, REPORT_PROBE_EMAIL, REPORT_PROBE_USERNAME],
    )
    await ctx.query(
        `INSERT INTO cafes
            (id, name, slug, thumbnail, address_display,
             city_municipality, province, region, price_level,
             is_test, is_published, is_active, owner_ids)
         VALUES ($1, 'Differential Cafe Report Probe', $2, $3, $4,
                 'Makati', 'Metro Manila', 'NCR', 'mid',
                 false, true, true, '{}'::uuid[])`,
        [
            REPORT_PROBE_CAFE_ID,
            REPORT_PROBE_SLUG,
            "https://cdn.grounds.ph/cafes/differential/report-probe.webp",
            "30 Differential Street",
        ],
    )
}

async function readReportStoredState(ctx: DifferentialContext): Promise<unknown> {
    const reports = await ctx.query(
        `SELECT reason, details, status
           FROM cafe_reports
          WHERE cafe_id = $1 AND user_id = $2
          ORDER BY created_at, id`,
        [REPORT_PROBE_CAFE_ID, REPORT_PROBE_USER_ID],
    )
    const cafes = await ctx.query(
        `SELECT is_published FROM cafes WHERE id = $1`,
        [REPORT_PROBE_CAFE_ID],
    )
    return { reports, cafe: cafes[0] ?? null }
}

/**
 * Discovery and sub-resource parity operations. The System's list has no id
 * tie-breaker on equal timestamps, so both sides are compared in id order;
 * every other field is compared as returned.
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
    {
        name: "cafes:menu",
        kind: "read",
        description:
            "A cafe's menu through the website's getCafeMenuItems and GET /v1/cafes/:slug/menu",
        input: {},
        system: async (_input, ctx) => {
            const slug = await selectPublicCafeHaving(
                ctx,
                "EXISTS (SELECT 1 FROM cafe_menu_items m WHERE m.cafe_id = c.id)",
            )
            const cafe = await selectPublicCafeWithSlug(ctx, slug)
            return withSystemDatabase(ctx, async () => {
                const { getCafeMenuItems } = await import(
                    "@/app/api/actions/owner"
                )
                return await getCafeMenuItems(cafe.id)
            })
        },
        api: async (_input, ctx) => {
            const slug = await selectPublicCafeHaving(
                ctx,
                "EXISTS (SELECT 1 FROM cafe_menu_items m WHERE m.cafe_id = c.id)",
            )
            const response = await ctx.fetch(
                `${ctx.apiBaseUrl}/v1/cafes/${encodeURIComponent(slug)}/menu`,
            )
            if (!response.ok) {
                throw new Error(
                    `API returned ${response.status}: ${await response.text()}`,
                )
            }
            return await response.json()
        },
        normalize: normalizeMenu,
    },
    {
        name: "cafes:reviews",
        kind: "read",
        description:
            "A cafe's published reviews through the website's getReviewsByCafeIdPaginated and GET /v1/cafes/:slug/reviews",
        input: { limit: DEFAULT_REVIEW_LIMIT },
        system: async (input, ctx) => {
            const limit = limitFrom(input, DEFAULT_REVIEW_LIMIT)
            const slug = await selectPublicCafeHaving(
                ctx,
                "EXISTS (SELECT 1 FROM reviews r WHERE r.cafe_id = c.id AND r.status = 'published')",
            )
            const cafe = await selectPublicCafeWithSlug(ctx, slug)
            return withSystemDatabase(ctx, async () => {
                const { getReviewsByCafeIdPaginated } = await import(
                    "@/app/api/actions/cafe"
                )
                return await getReviewsByCafeIdPaginated(cafe.id, 1, limit)
            })
        },
        api: async (input, ctx) => {
            const limit = limitFrom(input, DEFAULT_REVIEW_LIMIT)
            const slug = await selectPublicCafeHaving(
                ctx,
                "EXISTS (SELECT 1 FROM reviews r WHERE r.cafe_id = c.id AND r.status = 'published')",
            )
            const response = await ctx.fetch(
                `${ctx.apiBaseUrl}/v1/cafes/${encodeURIComponent(slug)}/reviews?limit=${limit}`,
            )
            if (!response.ok) {
                throw new Error(
                    `API returned ${response.status}: ${await response.text()}`,
                )
            }
            return await response.json()
        },
        normalize: normalizeReviews,
    },
    {
        name: "cafes:story",
        kind: "read",
        description:
            "A cafe's public story through the website's getCafeBySlug and GET /v1/cafes/:slug/story",
        input: {},
        system: async (_input, ctx) => {
            const slug = await selectPublicCafeHaving(
                ctx,
                "EXISTS (SELECT 1 FROM cafe_stories s WHERE s.cafe_id = c.id)",
            )
            return withSystemDatabase(ctx, async () => {
                const { getCafeBySlug } = await import("@/app/api/actions/cafe")
                const cafe = await getCafeBySlug(slug)
                return cafe?.story ?? null
            })
        },
        api: async (_input, ctx) => {
            const slug = await selectPublicCafeHaving(
                ctx,
                "EXISTS (SELECT 1 FROM cafe_stories s WHERE s.cafe_id = c.id)",
            )
            const response = await ctx.fetch(
                `${ctx.apiBaseUrl}/v1/cafes/${encodeURIComponent(slug)}/story`,
            )
            if (!response.ok) {
                throw new Error(
                    `API returned ${response.status}: ${await response.text()}`,
                )
            }
            return await response.json()
        },
        normalize: normalizeStory,
    },
    {
        name: "cafes:contributions",
        kind: "read",
        description:
            "A cafe's contribution history through the website's getCafeContributions and GET /v1/cafes/:slug/contributions",
        input: { limit: DEFAULT_CONTRIBUTIONS_LIMIT },
        system: async (input, ctx) => {
            const limit = limitFrom(input, DEFAULT_CONTRIBUTIONS_LIMIT)
            const slug = await selectPublicCafeHaving(
                ctx,
                "EXISTS (SELECT 1 FROM contribution_logs l WHERE l.cafe_id = c.id)",
            )
            const cafe = await selectPublicCafeWithSlug(ctx, slug)
            return withSystemDatabase(ctx, async () => {
                const { getCafeContributions } = await import(
                    "@/app/api/actions/contributions"
                )
                return await getCafeContributions(cafe.id, limit)
            })
        },
        api: async (input, ctx) => {
            const limit = limitFrom(input, DEFAULT_CONTRIBUTIONS_LIMIT)
            const slug = await selectPublicCafeHaving(
                ctx,
                "EXISTS (SELECT 1 FROM contribution_logs l WHERE l.cafe_id = c.id)",
            )
            const response = await ctx.fetch(
                `${ctx.apiBaseUrl}/v1/cafes/${encodeURIComponent(slug)}/contributions?limit=${limit}`,
            )
            if (!response.ok) {
                throw new Error(
                    `API returned ${response.status}: ${await response.text()}`,
                )
            }
            return await response.json()
        },
        normalize: normalizeContributions,
    },
    {
        name: "cafes:visits",
        kind: "read",
        description:
            "A cafe's visit totals and today's visitors through the website's getCafeVisitStats/getTodayVisitors and GET /v1/cafes/:slug/visits",
        input: {},
        system: async (_input, ctx) => {
            const slug = await selectPublicCafeHaving(
                ctx,
                "EXISTS (SELECT 1 FROM cafe_visits v WHERE v.cafe_id = c.id)",
            )
            const cafe = await selectPublicCafeWithSlug(ctx, slug)
            const viewerRows = await ctx.query<{ id: string }>(
                `SELECT u.id::text AS id
                   FROM "user" u
                  WHERE NOT EXISTS (
                      SELECT 1 FROM user_follows f WHERE f.follower_id = u.id
                  )
                  ORDER BY u.id
                  LIMIT 1`,
            )
            await installSystemMocks()
            mockSessionUserId = viewerRows[0]?.id ?? null
            return withSystemDatabase(ctx, async () => {
                const { getCafeVisitStats, getTodayVisitors } = await import(
                    "@/app/api/actions/profile"
                )
                const [stats, today] = await Promise.all([
                    getCafeVisitStats(cafe.id),
                    getTodayVisitors(cafe.id),
                ])
                return {
                    totalVisits: stats.totalVisits,
                    uniqueVisitors: stats.uniqueVisitors,
                    visitors: today.visitors,
                }
            })
        },
        api: async (_input, ctx) => {
            const slug = await selectPublicCafeHaving(
                ctx,
                "EXISTS (SELECT 1 FROM cafe_visits v WHERE v.cafe_id = c.id)",
            )
            const response = await ctx.fetch(
                `${ctx.apiBaseUrl}/v1/cafes/${encodeURIComponent(slug)}/visits`,
            )
            if (!response.ok) {
                throw new Error(
                    `API returned ${response.status}: ${await response.text()}`,
                )
            }
            return await response.json()
        },
        normalize: normalizeVisits,
    },
    {
        name: "cafes:collections",
        kind: "read",
        description:
            "The caller's collections containing a cafe through the website's getCollectionsWithCafeStatus and the API's cafe collections reader",
        input: {},
        system: async (_input, ctx) => {
            const probe = await selectCollectionProbe(ctx)
            await installSystemMocks()
            mockSessionUserId = probe.userId
            return withSystemDatabase(ctx, async () => {
                const { getCollectionsWithCafeStatus } = await import(
                    "@/app/api/actions/collection"
                )
                return await getCollectionsWithCafeStatus(probe.cafeId)
            })
        },
        api: async (_input, ctx) => {
            const probe = await selectCollectionProbe(ctx)
            return withSystemDatabase(ctx, async () => {
                const { getCafeCollectionsForViewer } = await import(
                    "../../api/src/cafes/subresources"
                )
                return await getCafeCollectionsForViewer(
                    probe.slug,
                    probe.userId,
                )
            })
        },
        normalize: normalizeCollections,
    },
    {
        name: "cafes:report",
        kind: "write",
        description:
            "Reporting a cafe through the website's submitCafeReport and the API's report writer leaves equivalent stored state",
        input: {},
        reset: async (ctx) => {
            await resetReportProbe(ctx)
        },
        system: async (_input, ctx) => {
            await seedReportProbe(ctx)
            await installSystemMocks()
            mockSessionUserId = REPORT_PROBE_USER_ID
            return withSystemDatabase(ctx, async () => {
                const { submitCafeReport } = await import(
                    "@/app/api/actions/report"
                )
                return await submitCafeReport(
                    REPORT_PROBE_CAFE_ID,
                    "other",
                    "Differential probe",
                )
            })
        },
        api: async (_input, ctx) => {
            await seedReportProbe(ctx)
            return withSystemDatabase(ctx, async () => {
                const { submitCafeReport } = await import(
                    "../../api/src/cafes/subresources"
                )
                return await submitCafeReport({
                    slug: REPORT_PROBE_SLUG,
                    userId: REPORT_PROBE_USER_ID,
                    reason: "other",
                    details: "Differential probe",
                })
            })
        },
        readStoredState: async (_input, ctx) =>
            readReportStoredState(ctx),
    },
]

export const operations = cafeOperations
export default cafeOperations
