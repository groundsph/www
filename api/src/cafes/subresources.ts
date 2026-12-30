import { ApiError } from "../contract/errors"
import type { RateLimitRule } from "../rate-limit"
import {
    buildPage,
    defineList,
    defineSorts,
    failValidation,
    parseListQuery,
    type DecodedCursor,
    type PageInfo,
} from "../query"
import { queryRows, withTransaction } from "./database"
import { publicCafeWhere } from "../explore/filters"
import { isActiveSupporterRow } from "../supporters"
import {
    getCafeContributionsForDetail,
    getCafeMenuItemsForDetail,
    getCafeStoryByCafeId,
    getCafeVisitsForDetail,
} from "./repository"

const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const CAFE_REVIEW_LIST = defineList({
    sorts: defineSorts({
        newest: { direction: "desc" },
        oldest: { direction: "asc" },
    }),
    defaultSort: "newest",
    defaultLimit: 10,
    maxLimit: 100,
})

export const CAFE_CONTRIBUTIONS_DEFAULT_LIMIT = 20
export const CAFE_CONTRIBUTIONS_MAX_LIMIT = 100

export const CAFE_REPORT_REASONS = [
    "permanently_closed",
    "does_not_exist",
    "other",
] as const

export type CafeReportReason = (typeof CAFE_REPORT_REASONS)[number]

export const CAFE_REPORT_HIDE_THRESHOLD = 5

export const CAFE_REPORT_RATE_LIMIT = {
    scope: "cafes:report",
    limit: 5,
    windowMs: 10 * 60_000,
    code: "rate_limited",
} as const satisfies RateLimitRule

export interface VisibleCafeRef {
    id: string
    slug: string
    name: string
}

export async function resolveVisibleCafeBySlug(
    slug: string,
): Promise<VisibleCafeRef | null> {
    const rows = await queryRows<VisibleCafeRef>(
        `SELECT id, slug, name
           FROM cafes
          WHERE slug = $1
            AND ${publicCafeWhere()}
          LIMIT 1`,
        [slug],
    )
    return rows[0] ?? null
}

export async function requireVisibleCafeBySlug(
    slug: string,
): Promise<VisibleCafeRef> {
    const cafe = await resolveVisibleCafeBySlug(slug)
    if (!cafe) throw new ApiError("not_found")
    return cafe
}

export async function getCafeMenuBySlug(slug: string) {
    const cafe = await requireVisibleCafeBySlug(slug)
    return getCafeMenuItemsForDetail(cafe.id)
}

interface ReviewRow {
    id: string
    rating: number
    comment: string
    created_at: Date | string | null
    user_id: string
    images: string[] | null
    likes_count: number | null
    is_edited: boolean | null
    is_pinned_by_owner: boolean | null
    pinned_at: Date | string | null
    author_display_name: string | null
    author_username: string | null
    author_avatar_url: string | null
    author_is_supporter: boolean | null
    author_supporter_expires_at: Date | null
    cursor_created_at: string | null
}

interface InteractionRow {
    review_id: string
    user_id: string
    interaction_type: string
}

interface OwnerResponseRow {
    review_id: string
    id: string
    response: string
    created_at: Date | string | null
    updated_at: Date | string | null
    owner_display_name: string | null
    owner_avatar_url: string | null
    owner_is_supporter: boolean | null
    owner_supporter_expires_at: Date | null
}

function toIso(value: unknown): string | null {
    if (value === null || value === undefined) return null
    if (value instanceof Date) return value.toISOString()
    const parsed = new Date(String(value))
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}

function parseReviewCursor(cursor: DecodedCursor): {
    rank: number
    createdAt: string
} {
    if (typeof cursor.value !== "string") {
        failValidation("cursor", "Cursor is malformed.")
    }
    if (typeof cursor.id !== "string" || !UUID_RE.test(cursor.id)) {
        failValidation("cursor", "Cursor is malformed.")
    }
    const separator = cursor.value.indexOf("|")
    if (separator <= 0) {
        failValidation("cursor", "Cursor is malformed.")
    }
    const rank = Number(cursor.value.slice(0, separator))
    const createdAt = cursor.value.slice(separator + 1)
    if (
        (rank !== 0 && rank !== 1) ||
        createdAt.length === 0 ||
        Number.isNaN(Date.parse(createdAt))
    ) {
        failValidation("cursor", "Cursor is malformed.")
    }
    return { rank, createdAt }
}

async function loadReviewRelations(reviewIds: string[]): Promise<{
    interactions: Map<string, Array<{ user_id: string; interaction_type: string }>>
    responses: Map<
        string,
        {
            id: string
            response_text: string
            created_at: string | null
            updated_at: string | null
            owner: {
                display_name: string
                avatar_url: string | null
                is_supporter: boolean
            }
        }
    >
}> {
    const interactions = new Map<
        string,
        Array<{ user_id: string; interaction_type: string }>
    >()
    const responses = new Map<
        string,
        {
            id: string
            response_text: string
            created_at: string | null
            updated_at: string | null
            owner: {
                display_name: string
                avatar_url: string | null
                is_supporter: boolean
            }
        }
    >()
    const now = new Date()
    if (reviewIds.length === 0) return { interactions, responses }

    const [interactionRows, responseRows] = await Promise.all([
        queryRows<InteractionRow>(
            `SELECT review_id, user_id, interaction_type
               FROM review_interactions
              WHERE review_id = ANY($1::uuid[])`,
            [reviewIds],
        ),
        queryRows<OwnerResponseRow>(
            `SELECT r.review_id, r.id, r.response, r.created_at, r.updated_at,
                    u.name AS owner_display_name,
                    u.image AS owner_avatar_url,
                    u.is_supporter AS owner_is_supporter,
                    u.supporter_expires_at AS owner_supporter_expires_at
               FROM owner_review_responses r
               LEFT JOIN "user" u ON u.id = r.owner_id
              WHERE r.review_id = ANY($1::uuid[])`,
            [reviewIds],
        ),
    ])

    for (const row of interactionRows) {
        const list = interactions.get(row.review_id) ?? []
        list.push({
            user_id: row.user_id,
            interaction_type: row.interaction_type,
        })
        interactions.set(row.review_id, list)
    }
    for (const row of responseRows) {
        responses.set(row.review_id, {
            id: row.id,
            response_text: row.response,
            created_at: toIso(row.created_at),
            updated_at: toIso(row.updated_at),
            owner: {
                display_name: row.owner_display_name ?? "",
                avatar_url: row.owner_avatar_url,
                is_supporter: isActiveSupporterRow(row, now, "owner"),
            },
        })
    }
    return { interactions, responses }
}

async function mapReviewRows(rows: ReviewRow[]) {
    const { interactions, responses } = await loadReviewRelations(
        rows.map((row) => row.id),
    )
    const now = new Date()
    return rows.map((row) => ({
        id: row.id,
        rating: row.rating,
        comment: row.comment,
        created_at: toIso(row.created_at),
        user_id: row.user_id,
        images: row.images,
        likes_count: row.likes_count ?? 0,
        is_edited: row.is_edited ?? false,
        is_pinned_by_owner: row.is_pinned_by_owner ?? false,
        pinned_at: toIso(row.pinned_at),
        review_interactions: interactions.get(row.id) ?? [],
        author: {
            display_name: row.author_display_name ?? "",
            username: row.author_username ?? "",
            avatar_url: row.author_avatar_url,
            is_supporter: isActiveSupporterRow(row, now, "author"),
        },
        owner_response: responses.get(row.id) ?? null,
    }))
}

export async function listCafeReviewsBySlug(
    slug: string,
    query: Record<string, unknown>,
): Promise<{
    data: Awaited<ReturnType<typeof mapReviewRows>>
    reviews: Awaited<ReturnType<typeof mapReviewRows>>
    total: number
    page: PageInfo
    has_more: boolean
    hasMore: boolean
}> {
    const cafe = await requireVisibleCafeBySlug(slug)
    const parsed = parseListQuery(query, CAFE_REVIEW_LIST)
    const conditions = ["r.cafe_id = $1", "r.status = 'published'"]
    const params: unknown[] = [cafe.id]
    let cursorCondition = ""

    if (parsed.cursor) {
        const cursor = parseReviewCursor(parsed.cursor)
        params.push(cursor.rank, cursor.createdAt, parsed.cursor.id)
        const rankParam = `$${params.length - 2}`
        const createdParam = `$${params.length - 1}`
        const idParam = `$${params.length}`
        const operator = parsed.direction === "asc" ? ">" : "<"
        cursorCondition = `(
            (CASE WHEN r.is_pinned_by_owner THEN 0 ELSE 1 END) > ${rankParam}::int
            OR (
                (CASE WHEN r.is_pinned_by_owner THEN 0 ELSE 1 END) = ${rankParam}::int
                AND (r.created_at, r.id) ${operator} (${createdParam}::timestamptz, ${idParam}::uuid)
            )
        )`
    }
    if (cursorCondition) conditions.push(cursorCondition)

    const limitParam = `$${params.length + 1}`
    const direction = parsed.direction === "asc" ? "ASC" : "DESC"
    const [countRows, reviewRows] = await Promise.all([
        queryRows<{ count: number | string }>(
            `SELECT count(*)::int AS count
               FROM reviews
              WHERE cafe_id = $1 AND status = 'published'`,
            [cafe.id],
        ),
        queryRows<ReviewRow>(
            `SELECT r.id, r.rating, r.comment, r.created_at, r.user_id,
                    r.images, r.likes_count, r.is_edited, r.is_pinned_by_owner,
                    r.pinned_at,
                    u.name AS author_display_name,
                    u.username AS author_username,
                    u.image AS author_avatar_url,
                    u.is_supporter AS author_is_supporter,
                    u.supporter_expires_at AS author_supporter_expires_at,
                    to_char(
                        r.created_at AT TIME ZONE 'UTC',
                        'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
                    ) AS cursor_created_at
               FROM reviews r
               LEFT JOIN "user" u ON u.id = r.user_id
              WHERE ${conditions.join(" AND ")}
              ORDER BY (CASE WHEN r.is_pinned_by_owner THEN 0 ELSE 1 END) ASC,
                       r.created_at ${direction}, r.id ${direction}
              LIMIT ${limitParam}`,
            [...params, parsed.limit + 1],
        ),
    ])
    const total = Number(countRows[0]?.count ?? 0)
    const page = buildPage(reviewRows, parsed.limit, (row) => ({
        sort: parsed.sort,
        direction: parsed.direction,
        value: `${row.is_pinned_by_owner ? 0 : 1}|${
            row.cursor_created_at ?? toIso(row.created_at) ?? "1970-01-01T00:00:00.000000Z"
        }`,
        id: row.id,
    }))
    const data = await mapReviewRows(page.data)
    return {
        data,
        reviews: data,
        total,
        page: page.page,
        has_more: page.page.has_more,
        hasMore: page.page.has_more,
    }
}

export async function getCafeStoryBySlug(slug: string) {
    const cafe = await requireVisibleCafeBySlug(slug)
    const story = await getCafeStoryByCafeId(cafe.id)
    return story ? { id: story.id, content: story.content } : null
}

export function parseContributionsLimit(value: unknown): number {
    if (value === undefined || value === null || value === "") {
        return CAFE_CONTRIBUTIONS_DEFAULT_LIMIT
    }
    const parsed = typeof value === "number" ? value : Number(value)
    if (
        !Number.isInteger(parsed) ||
        parsed < 1 ||
        parsed > CAFE_CONTRIBUTIONS_MAX_LIMIT
    ) {
        failValidation(
            "limit",
            `Limit must be an integer between 1 and ${CAFE_CONTRIBUTIONS_MAX_LIMIT}.`,
        )
    }
    return parsed
}

export async function getCafeContributionsBySlug(
    slug: string,
    limit: number = CAFE_CONTRIBUTIONS_DEFAULT_LIMIT,
) {
    const cafe = await requireVisibleCafeBySlug(slug)
    return getCafeContributionsForDetail(cafe.id, limit)
}

export async function getCafeVisitsBySlug(slug: string) {
    const cafe = await requireVisibleCafeBySlug(slug)
    return getCafeVisitsForDetail(cafe.id)
}

export async function getCafeCollectionsForViewer(
    slug: string,
    viewerId: string,
) {
    const cafe = await requireVisibleCafeBySlug(slug)
    const rows = await queryRows<{
        id: string
        title: string
        slug: string
        cover_image: string | null
        item_count: number | null
        is_public: boolean | null
        items: unknown
    }>(
        `SELECT id, title, slug, cover_image, item_count, is_public, items
           FROM collections
          WHERE user_id = $1
          ORDER BY created_at DESC, id DESC`,
        [viewerId],
    )
    return rows.map((row) => {
        const items = Array.isArray(row.items) ? row.items : []
        const hasCafe = items.some(
            (item) =>
                item !== null &&
                typeof item === "object" &&
                !Array.isArray(item) &&
                (item as { cafeId?: unknown }).cafeId === cafe.id,
        )
        return {
            id: row.id,
            title: row.title,
            slug: row.slug,
            cover_image: row.cover_image,
            coverImage: row.cover_image,
            item_count: row.item_count ?? 0,
            itemCount: row.item_count ?? 0,
            is_public: row.is_public ?? true,
            isPublic: row.is_public ?? true,
            has_cafe: hasCafe,
            hasCafe,
        }
    })
}

function duplicateReportError(): ApiError {
    return new ApiError("validation_failed", {
        message: "You have already reported this cafe.",
        details: {
            issues: [
                {
                    path: "report",
                    message: "You have already reported this cafe.",
                },
            ],
        },
    })
}

export interface SubmitCafeReportInput {
    slug: string
    userId: string
    reason: string
    details?: string | null
}

export interface SubmitCafeReportResult {
    success: true
    report_id: string
    cafe_id: string
    status: string
    hidden: boolean
    message: string
}

export async function submitCafeReport(
    input: SubmitCafeReportInput,
): Promise<SubmitCafeReportResult> {
    if (!(CAFE_REPORT_REASONS as readonly string[]).includes(input.reason)) {
        failValidation(
            "reason",
            `Reason must be one of: ${CAFE_REPORT_REASONS.join(", ")}.`,
        )
    }
    const details =
        typeof input.details === "string" && input.details.length > 0
            ? input.details
            : null

    return withTransaction(async (client) => {
        const cafeResult = await client.query<{ id: string }>(
            `SELECT id
               FROM cafes
              WHERE slug = $1
                AND ${publicCafeWhere()}
              LIMIT 1
              FOR UPDATE`,
            [input.slug],
        )
        const cafeId = cafeResult.rows[0]?.id
        if (!cafeId) throw new ApiError("not_found")

        const existing = await client.query<{ id: string }>(
            `SELECT id
               FROM cafe_reports
              WHERE cafe_id = $1 AND user_id = $2
              LIMIT 1`,
            [cafeId, input.userId],
        )
        if (existing.rows[0]) {
            throw duplicateReportError()
        }

        let report: { id: string; status: string | null } | undefined
        try {
            const inserted = await client.query<{
                id: string
                status: string | null
            }>(
                `INSERT INTO cafe_reports (cafe_id, user_id, reason, details)
                 VALUES ($1, $2, $3, $4)
                 RETURNING id, status`,
                [cafeId, input.userId, input.reason, details],
            )
            report = inserted.rows[0]
        } catch (error) {
            const code =
                error && typeof error === "object" && "code" in error
                    ? String((error as { code?: unknown }).code)
                    : ""
            if (code === "23505") throw duplicateReportError()
            throw error
        }
        if (!report) throw new ApiError("internal_error")

        let hidden = false
        if (
            input.reason === "permanently_closed" ||
            input.reason === "does_not_exist"
        ) {
            const countResult = await client.query<{ count: number | string }>(
                `SELECT count(DISTINCT user_id)::int AS count
                   FROM cafe_reports
                  WHERE cafe_id = $1
                    AND reason IN ('permanently_closed', 'does_not_exist')`,
                [cafeId],
            )
            const reportCount = Number(countResult.rows[0]?.count ?? 0)
            if (reportCount >= CAFE_REPORT_HIDE_THRESHOLD) {
                const updated = await client.query(
                    `UPDATE cafes
                        SET is_published = false
                      WHERE id = $1
                        AND is_published = true`,
                    [cafeId],
                )
                hidden = (updated.rowCount ?? 0) > 0
            }
        }

        return {
            success: true as const,
            report_id: report.id,
            cafe_id: cafeId,
            status: report.status ?? "pending",
            hidden,
            message: "Report submitted successfully.",
        }
    })
}
