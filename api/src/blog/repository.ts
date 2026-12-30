import {
    and,
    asc,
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
import { user } from "@/db/schema/auth"
import {
    blogPosts,
    blogReports,
    cafeRatingStats,
    cafes,
} from "@/db/schema/tables"
import { ApiError } from "../contract/errors"
import { isActiveSupporterRow } from "../supporters"
import { failValidation, type DecodedCursor } from "../query"
import {
    buildPage,
    defineList,
    defineSorts,
    type ParsedListQuery,
    type SortDirection,
} from "../query"
import {
    blocksToMarkdown,
    hasRenderableContent,
    legacyContentToBlocks,
    normalizeBlocks,
    pruneEmptyTextBlocks,
    type BlogBlock,
} from "@/utils/types/blog-blocks"

export const BLOG_CATEGORIES = [
    "news",
    "guides",
    "events",
    "promotions",
    "community",
    "cafe_update",
] as const

export type BlogCategoryValue = (typeof BLOG_CATEGORIES)[number]

export const BLOG_REPORT_REASON_VALUES = [
    "spam",
    "harassment",
    "misinformation",
    "inappropriate",
    "copyright",
    "other",
] as const

function generateSlug(title: string): string {
    return title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/(^-|-$)/g, "")
        .substring(0, 100)
}

function shouldShowTestCafes(): boolean {
    return process.env.NODE_ENV === "development"
}

function excludeTestCafeReferences(cafeIdColumn: SQLWrapper): SQL | undefined {
    if (shouldShowTestCafes()) return undefined
    return sql`(${cafeIdColumn} is null or ${cafeIdColumn} not in (select ${cafes.id} from ${cafes} where ${cafes.isTest} = true))`
}

function keysetOrderBy(
    sort: SQLWrapper,
    id: SQLWrapper,
    direction: SortDirection,
): SQL[] {
    return direction === "asc" ? [asc(sort), asc(id)] : [desc(sort), desc(id)]
}

function keysetAfter(
    sort: SQLWrapper,
    id: SQLWrapper,
    cursor: DecodedCursor,
    direction: SortDirection = cursor.direction,
): SQL {
    const operator = sql.raw(direction === "asc" ? ">" : "<")
    return sql`(${sort}, ${id}) ${operator} (${cursor.value}, ${cursor.id})`
}

export const BLOG_LIST = defineList({
    sorts: defineSorts({
        newest: { direction: "desc" },
    }),
    defaultSort: "newest",
    defaultLimit: 12,
    maxLimit: 100,
})

const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PLACEHOLDER_THUMBNAIL = "placeholder"

const postColumns = {
    id: blogPosts.id,
    title: blogPosts.title,
    slug: blogPosts.slug,
    excerpt: blogPosts.excerpt,
    content: blogPosts.content,
    blocks: blogPosts.blocks,
    rejectionReason: blogPosts.rejectionReason,
    rejectedBy: blogPosts.rejectedBy,
    rejectedAt: blogPosts.rejectedAt,
    coverImage: blogPosts.coverImage,
    authorId: blogPosts.authorId,
    cafeId: blogPosts.cafeId,
    category: blogPosts.category,
    status: blogPosts.status,
    tags: blogPosts.tags,
    images: blogPosts.images,
    taggedCafeIds: blogPosts.taggedCafeIds,
    crawlId: blogPosts.crawlId,
    featured: blogPosts.featured,
    viewsCount: blogPosts.viewsCount,
    publishedAt: blogPosts.publishedAt,
    createdAt: blogPosts.createdAt,
    updatedAt: blogPosts.updatedAt,
} as const

type PostRow = {
    id: string
    title: string
    slug: string
    excerpt: string | null
    content: string
    blocks: unknown
    rejectionReason: string | null
    rejectedBy: string | null
    rejectedAt: Date | null
    coverImage: string | null
    authorId: string
    cafeId: string | null
    category: string | null
    status: string | null
    tags: string[] | null
    images: string[] | null
    taggedCafeIds: string[] | null
    crawlId: string | null
    featured: boolean | null
    viewsCount: number | null
    publishedAt: Date | null
    createdAt: Date | null
    updatedAt: Date | null
}

interface AuthorSummary {
    id: string
    username: string
    displayName: string
    avatarUrl: string | null
    isSupporter: boolean
}

interface CafeSummary {
    id: string
    name: string
    slug: string
    thumbnail: string | null
    averageRating: number | null
}

export interface BlogPostView {
    id: string
    title: string
    slug: string
    excerpt: string | null
    content: string
    blocks: BlogBlock[]
    rejection_reason: string | null
    rejected_by: string | null
    rejected_at: string | null
    cover_image: string | null
    author_id: string
    cafe_id: string | null
    category: string | null
    status: string | null
    tags: string[] | null
    images: string[] | null
    tagged_cafe_ids: string[] | null
    crawl_id: string | null
    featured: boolean
    views_count: number
    published_at: string | null
    created_at: string | null
    updated_at: string | null
    author: {
        id: string
        display_name: string
        avatar_url: string | null
        is_supporter: boolean
        username: string
    } | null
    cafe: {
        id: string
        name: string
        slug: string
        thumbnail: string
        average_rating: number | null
    } | null
}

function mapPost(
    post: PostRow,
    author: AuthorSummary | null,
    cafe: CafeSummary | null,
): BlogPostView {
    return {
        id: post.id,
        title: post.title,
        slug: post.slug,
        excerpt: post.excerpt,
        content: post.content,
        blocks: normalizeBlocks(post.blocks),
        rejection_reason: post.rejectionReason,
        rejected_by: post.rejectedBy,
        rejected_at: post.rejectedAt?.toISOString() ?? null,
        cover_image: post.coverImage,
        author_id: post.authorId,
        cafe_id: post.cafeId,
        category: post.category,
        status: post.status,
        tags: post.tags,
        images: post.images,
        tagged_cafe_ids: post.taggedCafeIds,
        crawl_id: post.crawlId,
        featured: post.featured ?? false,
        views_count: post.viewsCount ?? 0,
        published_at: post.publishedAt?.toISOString() ?? null,
        created_at: post.createdAt?.toISOString() ?? null,
        updated_at: post.updatedAt?.toISOString() ?? null,
        author: author
            ? {
                  id: author.id,
                  display_name: author.displayName,
                  avatar_url: author.avatarUrl,
                  is_supporter: author.isSupporter,
                  username: author.username,
              }
            : null,
        cafe: cafe
            ? {
                  id: cafe.id,
                  name: cafe.name,
                  slug: cafe.slug,
                  thumbnail: cafe.thumbnail ?? PLACEHOLDER_THUMBNAIL,
                  average_rating: cafe.averageRating,
              }
            : null,
    }
}

async function attachRelations(rows: PostRow[]): Promise<BlogPostView[]> {
    if (rows.length === 0) return []

    const authorIds = [
        ...new Set(rows.map((row) => row.authorId).filter(Boolean)),
    ] as string[]
    const cafeIds = [
        ...new Set(rows.map((row) => row.cafeId).filter(Boolean)),
    ] as string[]

    const [authorRows, cafeRows] = await Promise.all([
        authorIds.length > 0
            ? db
                  .select({
                      id: user.id,
                      username: user.username,
                      displayName: user.name,
                      avatarUrl: user.image,
                      isSupporter: user.isSupporter,
                      supporterExpiresAt: user.supporterExpiresAt,
                  })
                  .from(user)
                  .where(inArray(user.id, authorIds))
            : Promise.resolve([]),
        cafeIds.length > 0
            ? db
                  .select({
                      id: cafes.id,
                      name: cafes.name,
                      slug: cafes.slug,
                      thumbnail: cafes.thumbnail,
                      averageRating: cafeRatingStats.averageRating,
                  })
                  .from(cafes)
                  .leftJoin(
                      cafeRatingStats,
                      eq(cafeRatingStats.cafeId, cafes.id),
                  )
                  .where(
                      and(
                          inArray(cafes.id, cafeIds),
                          excludeTestCafeReferences(cafes.id),
                      ),
                  )
            : Promise.resolve([]),
    ])

    const now = new Date()
    const authorMap = new Map<string, AuthorSummary>(
        authorRows.map((row) => [
            row.id,
            {
                id: row.id,
                username: row.username ?? "",
                displayName: row.displayName,
                avatarUrl: row.avatarUrl,
                isSupporter: isActiveSupporterRow(row, now),
            },
        ]),
    )
    const cafeMap = new Map<string, CafeSummary>(
        cafeRows.map((row) => [
            row.id,
            {
                id: row.id,
                name: row.name,
                slug: row.slug,
                thumbnail: row.thumbnail,
                averageRating:
                    row.averageRating === null || row.averageRating === undefined
                        ? null
                        : Number(row.averageRating),
            },
        ]),
    )

    return rows.map((row) =>
        mapPost(
            row,
            authorMap.get(row.authorId) ?? null,
            row.cafeId ? (cafeMap.get(row.cafeId) ?? null) : null,
        ),
    )
}

function buildSearchCondition(search: string): SQL | undefined {
    const normalized = search.trim().replace(/\s+/g, " ")
    if (!normalized) return undefined
    const likePattern = `%${normalized}%`
    return or(
        sql`${blogPosts.searchVector} @@ plainto_tsquery('english', ${normalized})`,
        ilike(blogPosts.title, likePattern),
        ilike(blogPosts.excerpt, likePattern),
        ilike(blogPosts.content, likePattern),
    )
}

function publishedVisibilityConditions(): (SQL | undefined)[] {
    return [
        eq(blogPosts.status, "published"),
        excludeTestCafeReferences(blogPosts.cafeId),
    ]
}

export interface ListPublishedPostsInput {
    parsed: ParsedListQuery
    category?: BlogCategoryValue | null
    cafeId?: string | null
    featured?: boolean | null
    search?: string | null
}

export async function listPublishedPosts(input: ListPublishedPostsInput) {
    if (input.cafeId) {
        if (!UUID_RE.test(input.cafeId)) {
            failValidation("cafe_id", "cafe_id must be a UUID.")
        }
    }

    const conditions: (SQL | undefined)[] = [
        ...publishedVisibilityConditions(),
    ]
    if (input.category) {
        conditions.push(eq(blogPosts.category, input.category))
    }
    if (input.cafeId) {
        conditions.push(eq(blogPosts.cafeId, input.cafeId))
    }
    if (input.featured !== undefined && input.featured !== null) {
        conditions.push(eq(blogPosts.featured, input.featured))
    }
    if (input.search) {
        const searchCondition = buildSearchCondition(input.search)
        if (searchCondition) conditions.push(searchCondition)
    }
    // Postgres sorts DESC NULLS FIRST, which is how the System lists a
    // published row whose published_at was never set. Coalescing to infinity
    // preserves that order while keeping the keyset comparison total.
    const publishedSort = sql`coalesce(${blogPosts.publishedAt}, 'infinity'::timestamptz)`
    if (input.parsed.cursor) {
        conditions.push(
            keysetAfter(
                publishedSort,
                blogPosts.id,
                input.parsed.cursor,
                input.parsed.direction,
            ),
        )
    }

    const rows = (await db
        .select(postColumns)
        .from(blogPosts)
        .where(and(...conditions))
        .orderBy(
            ...keysetOrderBy(
                publishedSort,
                blogPosts.id,
                input.parsed.direction,
            ),
        )
        .limit(input.parsed.limit + 1)) as PostRow[]

    const page = buildPage(rows, input.parsed.limit, (row) => ({
        sort: input.parsed.sort,
        direction: input.parsed.direction,
        value: row.publishedAt?.toISOString() ?? "infinity",
        id: row.id,
    }))
    return {
        posts: await attachRelations(page.data),
        page: page.page,
    }
}

export async function listPostsForCafe(
    cafeId: string,
    options: { includeUnpublished?: boolean } = {},
): Promise<BlogPostView[]> {
    const conditions: (SQL | undefined)[] = [eq(blogPosts.cafeId, cafeId)]
    if (!options.includeUnpublished) {
        conditions.push(eq(blogPosts.status, "published"))
    }
    conditions.push(excludeTestCafeReferences(blogPosts.cafeId))
    const rows = (await db
        .select(postColumns)
        .from(blogPosts)
        .where(and(...conditions))
        .orderBy(desc(blogPosts.createdAt), desc(blogPosts.id))) as PostRow[]
    return attachRelations(rows)
}

export async function listFeaturedPosts(limit: number): Promise<BlogPostView[]> {
    const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 50)
    const rows = (await db
        .select(postColumns)
        .from(blogPosts)
        .where(
            and(
                eq(blogPosts.status, "published"),
                eq(blogPosts.featured, true),
                excludeTestCafeReferences(blogPosts.cafeId),
            ),
        )
        .orderBy(desc(blogPosts.publishedAt), desc(blogPosts.id))
        .limit(safeLimit)) as PostRow[]
    return attachRelations(rows)
}

export async function getPublishedPostBySlug(
    slug: string,
): Promise<BlogPostView | null> {
    const rows = (await db
        .select(postColumns)
        .from(blogPosts)
        .where(
            and(
                eq(blogPosts.slug, slug),
                ...publishedVisibilityConditions(),
            ),
        )
        .limit(1)) as PostRow[]
    const mapped = await attachRelations(rows)
    return mapped[0] ?? null
}

export async function incrementViewCount(
    postId: string,
): Promise<number | null> {
    if (!UUID_RE.test(postId)) return null
    const updated = await db
        .update(blogPosts)
        .set({
            viewsCount: sql`COALESCE(${blogPosts.viewsCount}, 0) + 1`,
        })
        .where(
            and(eq(blogPosts.id, postId), ...publishedVisibilityConditions()),
        )
        .returning({ viewsCount: blogPosts.viewsCount })
    const count = updated[0]?.viewsCount
    return count === undefined || count === null ? null : count
}

function resolveContentAndBlocks(input: {
    content?: string | null
    blocks?: unknown
}): { content: string; blocks: BlogBlock[] } | null {
    if (input.blocks !== undefined && input.blocks !== null) {
        const blocks = pruneEmptyTextBlocks(normalizeBlocks(input.blocks))
        return { blocks, content: blocksToMarkdown(blocks) }
    }
    if (typeof input.content === "string") {
        const content = input.content
        return { content, blocks: legacyContentToBlocks({ content }) }
    }
    return null
}

function formatDateSuffix(date: Date): string {
    const dd = String(date.getUTCDate()).padStart(2, "0")
    const mm = String(date.getUTCMonth() + 1).padStart(2, "0")
    const yyyy = String(date.getUTCFullYear())
    return `${dd}-${mm}-${yyyy}`
}

async function uniqueSlug(base: string): Promise<string> {
    let candidate = base
    let counter = 1
    for (;;) {
        const existing = await db
            .select({ id: blogPosts.id })
            .from(blogPosts)
            .where(eq(blogPosts.slug, candidate))
            .limit(1)
        if (existing.length === 0) return candidate
        candidate = `${base}-${counter++}`
    }
}

export interface CommunityPostInput {
    authorId: string
    title: string
    excerpt?: string | null
    content?: string | null
    coverImage?: string | null
    blocks?: unknown
    images?: string[]
}

export async function createCommunityPost(
    input: CommunityPostInput,
): Promise<BlogPostView> {
    const title = typeof input.title === "string" ? input.title.trim() : ""
    if (!title) {
        failValidation("title", "Title is required.")
    }
    const resolved = resolveContentAndBlocks({
        content: input.content,
        blocks: input.blocks,
    })
    if (!resolved || !hasRenderableContent(resolved.blocks)) {
        failValidation("content", "Content is required.")
    }

    const dateSuffix = formatDateSuffix(new Date())
    const slug = await uniqueSlug(
        generateSlug(`${title}-${dateSuffix}`) || generateSlug(title) || slugFallback(),
    )
    const images = Array.isArray(input.images)
        ? input.images.filter((value): value is string => typeof value === "string")
        : []

    const [row] = (await db
        .insert(blogPosts)
        .values({
            authorId: input.authorId,
            title,
            slug,
            excerpt: input.excerpt ?? null,
            content: resolved.content,
            blocks: resolved.blocks,
            coverImage: input.coverImage ?? null,
            cafeId: null,
            category: "community",
            status: "pending",
            tags: [],
            images,
            taggedCafeIds: [],
            crawlId: null,
            featured: false,
            publishedAt: null,
        })
        .returning(postColumns)) as PostRow[]

    if (!row) throw new ApiError("internal_error")
    const mapped = await attachRelations([row])
    return mapped[0]!
}

function slugFallback(): string {
    const base = Date.now().toString(36)
    return `post-${base}`
}

export interface ReportBlogPostInput {
    postId: string
    reporterId: string
    reason: string
    details?: string | null
}

export async function reportBlogPost(
    input: ReportBlogPostInput,
): Promise<{ id: string; status: string }> {
    if (!UUID_RE.test(input.postId)) {
        throw new ApiError("not_found")
    }
    if (!(BLOG_REPORT_REASON_VALUES as readonly string[]).includes(input.reason)) {
        failValidation("reason", "Unknown report reason.")
    }

    const [post] = await db
        .select({
            id: blogPosts.id,
            authorId: blogPosts.authorId,
        })
        .from(blogPosts)
        .where(
            and(
                eq(blogPosts.id, input.postId),
                excludeTestCafeReferences(blogPosts.cafeId),
            ),
        )
        .limit(1)
    if (!post) throw new ApiError("not_found")

    if (post.authorId === input.reporterId) {
        throw new ApiError("forbidden", {
            message: "You cannot report your own post.",
            details: { reason: "self_report" },
        })
    }

    const [existing] = await db
        .select({ id: blogReports.id })
        .from(blogReports)
        .where(
            and(
                eq(blogReports.blogPostId, input.postId),
                eq(blogReports.reporterId, input.reporterId),
            ),
        )
        .limit(1)
    if (existing) {
        failValidation("report", "You have already reported this post.")
    }

    const details =
        typeof input.details === "string" && input.details.length > 0
            ? input.details
            : null
    const [inserted] = await db
        .insert(blogReports)
        .values({
            blogPostId: input.postId,
            reporterId: input.reporterId,
            reason: input.reason,
            details,
            status: "pending",
        })
        .returning({ id: blogReports.id, status: blogReports.status })

    if (!inserted) throw new ApiError("internal_error")
    return { id: inserted.id, status: inserted.status ?? "pending" }
}
