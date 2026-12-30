import {
    and,
    asc,
    db,
    desc,
    eq,
    inArray,
    or,
    sql,
    type SQL,
    type SQLWrapper,
} from "@/db"
import { blogPosts, blogReports, cafes, notifications, reviewInteractions, reviews, systemLogs, user } from "@/db/schema"
import { ApiError } from "../../contract/errors"
import {
    buildPage,
    defineList,
    defineSorts,
    failValidation,
    type DecodedCursor,
    type ParsedListQuery,
    type SortDirection,
} from "../../query"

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
import { normalizeRegions, type Viewer } from "../../identity/types"
import { expireUserWidgetSnapshots } from "../../widgets/refresh"

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const REVIEW_MODERATION_STATUSES = ["published", "hidden", "flagged"] as const
export type ReviewModerationStatus = (typeof REVIEW_MODERATION_STATUSES)[number]

export const BLOG_REPORT_STATUSES = ["pending", "reviewed", "dismissed"] as const
export type BlogReportStatus = (typeof BLOG_REPORT_STATUSES)[number]

export const REPORT_RESOLUTIONS = ["review", "dismiss"] as const
export type ReportResolution = (typeof REPORT_RESOLUTIONS)[number]

export const REVIEW_SORTS = defineSorts({
    newest: { direction: "desc" },
    oldest: { direction: "asc" },
})

export const REPORTED_REVIEW_SORTS = defineSorts({
    reports: { direction: "desc" },
    newest: { direction: "desc" },
    oldest: { direction: "asc" },
})

export const MODERATION_POST_SORTS = defineSorts({
    newest: { direction: "desc" },
    oldest: { direction: "asc" },
})

export const BLOG_REPORT_SORTS = defineSorts({
    newest: { direction: "desc" },
    oldest: { direction: "asc" },
})

export const REVIEW_MODERATION_LIST = defineList({
    sorts: REVIEW_SORTS,
    defaultSort: "newest",
    defaultLimit: 20,
    maxLimit: 100,
})

export const REPORTED_REVIEW_LIST = defineList({
    sorts: REPORTED_REVIEW_SORTS,
    defaultSort: "reports",
    defaultLimit: 20,
    maxLimit: 100,
})

export const MODERATION_POST_LIST = defineList({
    sorts: MODERATION_POST_SORTS,
    defaultSort: "newest",
    defaultLimit: 20,
    maxLimit: 100,
})

export const BLOG_REPORT_LIST = defineList({
    sorts: BLOG_REPORT_SORTS,
    defaultSort: "newest",
    defaultLimit: 20,
    maxLimit: 100,
})

function isUuid(value: string | null | undefined): value is string {
    return typeof value === "string" && UUID_RE.test(value)
}

function scopedRegions(viewer: Viewer): string[] | null {
    if (viewer.role !== "moderator") return null
    const regions = normalizeRegions(viewer.moderatorRegions)
    return regions.length > 0 ? regions : null
}

function assertModeratorRegion(viewer: Viewer, cafeRegion: string | null | undefined): void {
    const regions = scopedRegions(viewer)
    if (!regions) return
    if (!cafeRegion) return
    if (!regions.includes(cafeRegion)) throw new ApiError("not_found")
}

function regionFilter(
    viewer: Viewer,
    cafeIdColumn: SQLWrapper,
    allowUnattached: boolean,
): SQL | undefined {
    const regions = scopedRegions(viewer)
    if (!regions) return undefined
    const inRegion = inArray(cafes.region, regions)
    if (!allowUnattached) return inRegion
    return or(sql`${cafeIdColumn} is null`, inRegion)
}

const reportCountExpr = sql<number>`(select count(*)::int from review_interactions ri where ri.review_id = ${reviews.id} and ri.interaction_type = 'report')`

const reviewRowColumns = {
    id: reviews.id,
    rating: reviews.rating,
    comment: reviews.comment,
    images: reviews.images,
    status: reviews.status,
    createdAt: reviews.createdAt,
    updatedAt: reviews.updatedAt,
    authorId: reviews.userId,
    authorUsername: user.username,
    authorName: user.name,
    authorImage: user.image,
    cafeId: reviews.cafeId,
    cafeName: cafes.name,
    cafeSlug: cafes.slug,
    cafeThumbnail: cafes.thumbnail,
    reportCount: reportCountExpr,
} as const

type ReviewRow = {
    id: string
    rating: number
    comment: string | null
    images: string[] | null
    status: string | null
    createdAt: Date | null
    updatedAt: Date | null
    authorId: string | null
    authorUsername: string | null
    authorName: string | null
    authorImage: string | null
    cafeId: string | null
    cafeName: string | null
    cafeSlug: string | null
    cafeThumbnail: string | null
    reportCount: number | string | null
}

export interface ReviewForModerationView {
    id: string
    rating: number
    comment: string
    images: string[] | null
    status: ReviewModerationStatus | null
    created_at: string | null
    updated_at: string | null
    report_count: number
    author: {
        id: string
        username: string
        display_name: string
        avatar_url: string | null
    } | null
    cafe: {
        id: string
        name: string
        slug: string
        thumbnail: string
    } | null
}

function mapReviewForModeration(row: ReviewRow): ReviewForModerationView {
    return {
        id: row.id,
        rating: row.rating,
        comment: row.comment ?? "",
        images: row.images,
        status: (row.status as ReviewModerationStatus | null) ?? null,
        created_at: row.createdAt?.toISOString() ?? null,
        updated_at: row.updatedAt?.toISOString() ?? null,
        report_count: Number(row.reportCount ?? 0),
        author: row.authorId
            ? {
                  id: row.authorId,
                  username: row.authorUsername ?? "",
                  display_name: row.authorName ?? "",
                  avatar_url: row.authorImage ?? null,
              }
            : null,
        cafe: row.cafeId
            ? {
                  id: row.cafeId,
                  name: row.cafeName ?? "",
                  slug: row.cafeSlug ?? "",
                  thumbnail: row.cafeThumbnail ?? "",
              }
            : null,
    }
}

const reviewUpdatedSort = sql`coalesce(${reviews.updatedAt}, ${reviews.createdAt}, 'epoch'::timestamptz)`

export async function getReviewCafeRegion(reviewId: string): Promise<string | null> {
    if (!isUuid(reviewId)) return null
    const [row] = await db
        .select({ region: cafes.region })
        .from(reviews)
        .leftJoin(cafes, eq(reviews.cafeId, cafes.id))
        .where(eq(reviews.id, reviewId))
        .limit(1)
    return row?.region ?? null
}

export interface ReviewListResult {
    data: ReviewForModerationView[]
    page: { next_cursor: string | null; has_more: boolean; limit: number }
}

export async function listReviewsForModeration(
    viewer: Viewer,
    parsed: ParsedListQuery,
    status?: ReviewModerationStatus,
): Promise<ReviewListResult> {
    const conditions: (SQL | undefined)[] = [
        regionFilter(viewer, reviews.cafeId, false),
    ]
    if (status) conditions.push(eq(reviews.status, status))
    if (parsed.cursor) {
        conditions.push(keysetAfter(reviewUpdatedSort, reviews.id, parsed.cursor, parsed.direction))
    }

    const rows = (await db
        .select(reviewRowColumns)
        .from(reviews)
        .leftJoin(cafes, eq(reviews.cafeId, cafes.id))
        .leftJoin(user, eq(reviews.userId, user.id))
        .where(and(...conditions))
        .orderBy(...keysetOrderBy(reviewUpdatedSort, reviews.id, parsed.direction))
        .limit(parsed.limit + 1)) as ReviewRow[]

    const page = buildPage(rows, parsed.limit, (row) => ({
        sort: parsed.sort,
        direction: parsed.direction,
        value:
            row.updatedAt?.toISOString() ??
            row.createdAt?.toISOString() ??
            "1970-01-01T00:00:00.000Z",
        id: row.id,
    }))
    return { data: page.data.map(mapReviewForModeration), page: page.page }
}

export interface ReviewListPage {
    reviews: ReviewForModerationView[]
    page: { next_cursor: string | null; has_more: boolean; limit: number }
}

export async function listReportedReviewPage(
    viewer: Viewer,
    parsed: ParsedListQuery,
): Promise<ReviewListPage> {
    const conditions: (SQL | undefined)[] = [
        sql`${reportCountExpr} > 0`,
        regionFilter(viewer, reviews.cafeId, false),
    ]
    const sort = parsed.sort
    if (sort === "reports") {
        if (parsed.cursor) {
            const op = sql.raw(parsed.direction === "asc" ? ">" : "<")
            conditions.push(
                sql`(${reportCountExpr}, ${reviews.id}) ${op} (${Number(parsed.cursor.value)}::int, ${String(parsed.cursor.id)}::uuid)`,
            )
        }
    } else if (parsed.cursor) {
        conditions.push(keysetAfter(reviewUpdatedSort, reviews.id, parsed.cursor, parsed.direction))
    }

    const orderBy =
        sort === "reports"
            ? [
                  parsed.direction === "asc" ? asc(reportCountExpr) : desc(reportCountExpr),
                  parsed.direction === "asc" ? asc(reviews.id) : desc(reviews.id),
              ]
            : keysetOrderBy(reviewUpdatedSort, reviews.id, parsed.direction)

    const rows = (await db
        .select(reviewRowColumns)
        .from(reviews)
        .leftJoin(cafes, eq(reviews.cafeId, cafes.id))
        .leftJoin(user, eq(reviews.userId, user.id))
        .where(and(...conditions))
        .orderBy(...orderBy)
        .limit(parsed.limit + 1)) as ReviewRow[]

    const page = buildPage(rows, parsed.limit, (row) => ({
        sort: parsed.sort,
        direction: parsed.direction,
        value:
            parsed.sort === "reports"
                ? Number(row.reportCount ?? 0)
                : row.updatedAt?.toISOString() ??
                  row.createdAt?.toISOString() ??
                  "1970-01-01T00:00:00.000Z",
        id: row.id,
    }))
    return { reviews: page.data.map(mapReviewForModeration), page: page.page }
}

interface AuditInput {
    userId: string
    action: string
    entityType: string
    entityId: string
    before: unknown
    after: unknown
    metadata?: Record<string, unknown> | null
    userAgent?: string | null
}

async function recordAudit(input: AuditInput): Promise<void> {
    try {
        await db.insert(systemLogs).values({
            userId: input.userId,
            action: input.action,
            entityType: input.entityType,
            entityId: input.entityId,
            beforeValue: input.before ?? null,
            afterValue: input.after ?? null,
            metadata: input.metadata ?? null,
            userAgent: input.userAgent ?? null,
        })
    } catch (error) {
        console.error("Failed to write moderation audit entry:", error)
    }
}

export async function moderateReview(input: {
    viewer: Viewer
    reviewId: string
    status: ReviewModerationStatus
    userAgent?: string | null
}): Promise<{ success: true; id: string; status: ReviewModerationStatus; previous_status: string | null }> {
    if (!isUuid(input.reviewId)) throw new ApiError("not_found")
    const [current] = await db
        .select({
            id: reviews.id,
            status: reviews.status,
            userId: reviews.userId,
            cafeRegion: cafes.region,
        })
        .from(reviews)
        .leftJoin(cafes, eq(reviews.cafeId, cafes.id))
        .where(eq(reviews.id, input.reviewId))
        .limit(1)
    if (!current) throw new ApiError("not_found")
    assertModeratorRegion(input.viewer, current.cafeRegion)

    const previousStatus = current.status
    await db
        .update(reviews)
        .set({ status: input.status, updatedAt: new Date() })
        .where(eq(reviews.id, input.reviewId))

    if (input.status === "published") {
        await db
            .delete(reviewInteractions)
            .where(
                and(
                    eq(reviewInteractions.reviewId, input.reviewId),
                    eq(reviewInteractions.interactionType, "report"),
                ),
            )
    }

    const action =
        input.status === "published"
            ? "approve"
            : input.status === "hidden"
              ? "reject"
              : "update"
    await recordAudit({
        userId: input.viewer.id,
        action,
        entityType: "review",
        entityId: input.reviewId,
        before: { status: previousStatus },
        after: { status: input.status },
        metadata: { reason: `Review ${input.status} by moderator` },
        userAgent: input.userAgent,
    })

    if (current.userId && previousStatus !== input.status) {
        await expireUserWidgetSnapshots({
            userIds: [current.userId],
            kinds: ["journey"],
        })
    }

    return {
        success: true,
        id: input.reviewId,
        status: input.status,
        previous_status: previousStatus,
    }
}

export async function deleteReviewAsAdmin(input: {
    viewer: Viewer
    reviewId: string
    userAgent?: string | null
}): Promise<{ success: true; id: string; deleted: true }> {
    if (!isUuid(input.reviewId)) throw new ApiError("not_found")
    const [review] = await db
        .select({
            id: reviews.id,
            rating: reviews.rating,
            comment: reviews.comment,
            status: reviews.status,
            userId: reviews.userId,
            cafeId: reviews.cafeId,
            cafeRegion: cafes.region,
        })
        .from(reviews)
        .leftJoin(cafes, eq(reviews.cafeId, cafes.id))
        .where(eq(reviews.id, input.reviewId))
        .limit(1)
    if (!review) throw new ApiError("not_found")
    assertModeratorRegion(input.viewer, review.cafeRegion)

    await db
        .delete(reviewInteractions)
        .where(eq(reviewInteractions.reviewId, input.reviewId))
    await db.delete(reviews).where(eq(reviews.id, input.reviewId))

    await recordAudit({
        userId: input.viewer.id,
        action: "delete",
        entityType: "review",
        entityId: input.reviewId,
        before: {
            rating: review.rating,
            comment: review.comment,
            status: review.status,
            userId: review.userId,
            cafeId: review.cafeId,
        },
        after: null,
        metadata: { reason: "Review deleted by admin" },
        userAgent: input.userAgent,
    })

    if (review.userId) {
        await expireUserWidgetSnapshots({
            userIds: [review.userId],
            kinds: ["journey"],
        })
    }

    return { success: true, id: input.reviewId, deleted: true }
}

export async function getPostCafeRegion(postId: string): Promise<string | null> {
    if (!isUuid(postId)) return null
    const [row] = await db
        .select({ region: cafes.region })
        .from(blogPosts)
        .leftJoin(cafes, eq(blogPosts.cafeId, cafes.id))
        .where(eq(blogPosts.id, postId))
        .limit(1)
    return row?.region ?? null
}

const postCreatedSort = sql`coalesce(${blogPosts.createdAt}, 'epoch'::timestamptz)`

export interface ModerationPostView {
    id: string
    title: string
    excerpt: string | null
    content: string
    cover_image: string | null
    category: string
    status: string
    created_at: string | null
    author: {
        id: string
        display_name: string
        username: string
        avatar_url: string | null
    }
    llm_review: Record<string, unknown> | null
}

export async function listPendingCommunityPosts(
    viewer: Viewer,
    parsed: ParsedListQuery,
): Promise<{ posts: ModerationPostView[]; page: { next_cursor: string | null; has_more: boolean; limit: number } }> {
    const conditions: (SQL | undefined)[] = [
        eq(blogPosts.status, "pending"),
        regionFilter(viewer, blogPosts.cafeId, true),
    ]
    if (parsed.cursor) {
        conditions.push(keysetAfter(postCreatedSort, blogPosts.id, parsed.cursor, parsed.direction))
    }

    const rows = (await db
        .select({
            id: blogPosts.id,
            title: blogPosts.title,
            excerpt: blogPosts.excerpt,
            content: blogPosts.content,
            coverImage: blogPosts.coverImage,
            category: blogPosts.category,
            status: blogPosts.status,
            createdAt: blogPosts.createdAt,
            llmReview: blogPosts.llmReview,
            authorId: user.id,
            authorName: user.name,
            authorUsername: user.username,
            authorImage: user.image,
        })
        .from(blogPosts)
        .innerJoin(user, eq(blogPosts.authorId, user.id))
        .leftJoin(cafes, eq(blogPosts.cafeId, cafes.id))
        .where(and(...conditions))
        .orderBy(...keysetOrderBy(postCreatedSort, blogPosts.id, parsed.direction))
        .limit(parsed.limit + 1)) as Array<{
        id: string
        title: string
        excerpt: string | null
        content: string
        coverImage: string | null
        category: string | null
        status: string | null
        createdAt: Date | null
        llmReview: unknown
        authorId: string
        authorName: string
        authorUsername: string | null
        authorImage: string | null
    }>

    const page = buildPage(rows, parsed.limit, (row) => ({
        sort: parsed.sort,
        direction: parsed.direction,
        value: row.createdAt?.toISOString() ?? "1970-01-01T00:00:00.000Z",
        id: row.id,
    }))
    const posts = page.data.map((row) => ({
        id: row.id,
        title: row.title,
        excerpt: row.excerpt,
        content: row.content,
        cover_image: row.coverImage,
        category: row.category ?? "community",
        status: row.status ?? "pending",
        created_at: row.createdAt?.toISOString() ?? null,
        author: {
            id: row.authorId,
            display_name: row.authorName,
            username: row.authorUsername ?? "",
            avatar_url: row.authorImage ?? null,
        },
        llm_review:
            row.llmReview && typeof row.llmReview === "object"
                ? (row.llmReview as Record<string, unknown>)
                : null,
    }))
    return { posts, page: page.page }
}

export async function rejectCommunityPost(input: {
    viewer: Viewer
    postId: string
    reason: string
    userAgent?: string | null
}): Promise<{ success: true; id: string; status: "rejected"; rejection_reason: string }> {
    const reason = input.reason.trim()
    if (reason.length < 5) {
        failValidation("reason", "Rejection reason must be at least 5 characters.")
    }
    if (!isUuid(input.postId)) throw new ApiError("not_found")
    const [post] = await db
        .select({
            id: blogPosts.id,
            title: blogPosts.title,
            slug: blogPosts.slug,
            status: blogPosts.status,
            authorId: blogPosts.authorId,
            cafeRegion: cafes.region,
        })
        .from(blogPosts)
        .leftJoin(cafes, eq(blogPosts.cafeId, cafes.id))
        .where(eq(blogPosts.id, input.postId))
        .limit(1)
    if (!post) throw new ApiError("not_found")
    assertModeratorRegion(input.viewer, post.cafeRegion)

    const now = new Date()
    await db
        .update(blogPosts)
        .set({
            status: "rejected",
            rejectionReason: reason,
            rejectedBy: input.viewer.id,
            rejectedAt: now,
            updatedAt: now,
        })
        .where(eq(blogPosts.id, input.postId))

    try {
        await db.insert(notifications).values({
            userId: post.authorId,
            type: "blog_rejected",
            title: "Blog Post Rejected",
            message: `Your blog post "${post.title}" has been rejected. Reason: ${reason}`,
            data: { postId: post.id, slug: post.slug, reason },
            read: false,
        })
    } catch (error) {
        console.error("Failed to create blog rejection notification:", error)
    }

    await recordAudit({
        userId: input.viewer.id,
        action: "reject",
        entityType: "blog",
        entityId: post.id,
        before: { status: post.status },
        after: { status: "rejected", rejection_reason: reason },
        metadata: { reason: `Blog post rejected: ${reason}`, post_title: post.title },
        userAgent: input.userAgent,
    })

    return { success: true, id: post.id, status: "rejected", rejection_reason: reason }
}

export interface ModerationStats {
    pending: number
    approved: number
    rejected: number
}

export async function getModerationStats(viewer: Viewer): Promise<ModerationStats> {
    const condition = regionFilter(viewer, blogPosts.cafeId, true)
    const query = db
        .select({
            pending: sql<number>`count(*) filter (where ${blogPosts.status} = 'pending')::int`,
            approved: sql<number>`count(*) filter (where ${blogPosts.status} = 'published')::int`,
            rejected: sql<number>`count(*) filter (where ${blogPosts.status} = 'rejected' or (${blogPosts.status} = 'archived' and ${blogPosts.rejectedBy} is not null))::int`,
        })
        .from(blogPosts)
        .leftJoin(cafes, eq(blogPosts.cafeId, cafes.id))
    const [row] = condition ? await query.where(condition) : await query
    return {
        pending: Number(row?.pending ?? 0),
        approved: Number(row?.approved ?? 0),
        rejected: Number(row?.rejected ?? 0),
    }
}

export interface BlogReportView {
    id: string
    blog_post_id: string
    reporter_id: string
    reason: string
    details: string | null
    status: BlogReportStatus
    reviewed_by: string | null
    reviewed_at: string | null
    admin_notes: string | null
    created_at: string | null
    blog_post?: {
        id: string
        title: string
        slug: string
        author_id: string
        status: string
    }
    reporter?: {
        id: string
        display_name: string
        username: string
    }
}

export async function listBlogReports(
    viewer: Viewer,
    parsed: ParsedListQuery,
    status?: BlogReportStatus,
): Promise<{ reports: BlogReportView[]; page: { next_cursor: string | null; has_more: boolean; limit: number } }> {
    const reportCreatedSort = sql`coalesce(${blogReports.createdAt}, 'epoch'::timestamptz)`
    const conditions: (SQL | undefined)[] = [
        regionFilter(viewer, blogPosts.cafeId, true),
    ]
    if (status) conditions.push(eq(blogReports.status, status))
    if (parsed.cursor) {
        conditions.push(keysetAfter(reportCreatedSort, blogReports.id, parsed.cursor, parsed.direction))
    }
    const rows = (await db
        .select({
            id: blogReports.id,
            blogPostId: blogReports.blogPostId,
            reporterId: blogReports.reporterId,
            reason: blogReports.reason,
            details: blogReports.details,
            status: blogReports.status,
            reviewedBy: blogReports.reviewedBy,
            reviewedAt: blogReports.reviewedAt,
            adminNotes: blogReports.adminNotes,
            createdAt: blogReports.createdAt,
            postId: blogPosts.id,
            postTitle: blogPosts.title,
            postSlug: blogPosts.slug,
            postAuthorId: blogPosts.authorId,
            postStatus: blogPosts.status,
            reporterName: user.name,
            reporterUsername: user.username,
        })
        .from(blogReports)
        .leftJoin(blogPosts, eq(blogReports.blogPostId, blogPosts.id))
        .leftJoin(cafes, eq(blogPosts.cafeId, cafes.id))
        .leftJoin(user, eq(blogReports.reporterId, user.id))
        .where(and(...conditions))
        .orderBy(...keysetOrderBy(reportCreatedSort, blogReports.id, parsed.direction))
        .limit(parsed.limit + 1)) as Array<Record<string, unknown>>

    const page = buildPage(rows, parsed.limit, (row) => ({
        sort: parsed.sort,
        direction: parsed.direction,
        value:
            (row.createdAt as Date | null)?.toISOString() ?? "1970-01-01T00:00:00.000Z",
        id: String(row.id),
    }))
    const reports = page.data.map((row) => ({
        id: String(row.id),
        blog_post_id: String(row.blogPostId),
        reporter_id: String(row.reporterId),
        reason: String(row.reason),
        details: (row.details as string | null) ?? null,
        status: (row.status as BlogReportStatus) ?? "pending",
        reviewed_by: (row.reviewedBy as string | null) ?? null,
        reviewed_at: (row.reviewedAt as Date | null)?.toISOString() ?? null,
        admin_notes: (row.adminNotes as string | null) ?? null,
        created_at: (row.createdAt as Date | null)?.toISOString() ?? null,
        blog_post: row.postId
            ? {
                  id: String(row.postId),
                  title: String(row.postTitle ?? ""),
                  slug: String(row.postSlug ?? ""),
                  author_id: String(row.postAuthorId ?? ""),
                  status: String(row.postStatus ?? "draft"),
              }
            : undefined,
        reporter: {
            id: String(row.reporterId),
            display_name: String(row.reporterName ?? ""),
            username: String(row.reporterUsername ?? ""),
        },
    }))
    return { reports, page: page.page }
}

export async function resolveBlogReport(input: {
    viewer: Viewer
    reportId: string
    resolution: ReportResolution
    adminNotes?: string | null
    userAgent?: string | null
}): Promise<{ success: true; id: string; status: "reviewed" | "dismissed"; archived_post_id: string | null }> {
    if (!isUuid(input.reportId)) throw new ApiError("not_found")
    const [report] = await db
        .select({
            id: blogReports.id,
            blogPostId: blogReports.blogPostId,
            status: blogReports.status,
            postCafeRegion: cafes.region,
        })
        .from(blogReports)
        .leftJoin(blogPosts, eq(blogReports.blogPostId, blogPosts.id))
        .leftJoin(cafes, eq(blogPosts.cafeId, cafes.id))
        .where(eq(blogReports.id, input.reportId))
        .limit(1)
    if (!report) throw new ApiError("not_found")
    assertModeratorRegion(input.viewer, report.postCafeRegion)
    if (report.status !== "pending") {
        failValidation("status", "Report has already been processed.")
    }

    const newStatus = input.resolution === "review" ? "reviewed" : "dismissed"
    const adminNotes =
        typeof input.adminNotes === "string" && input.adminNotes.trim().length > 0
            ? input.adminNotes.trim()
            : null
    const now = new Date()
    await db
        .update(blogReports)
        .set({
            status: newStatus,
            reviewedBy: input.viewer.id,
            reviewedAt: now,
            adminNotes,
        })
        .where(eq(blogReports.id, input.reportId))

    let archivedPostId: string | null = null
    if (input.resolution === "review") {
        await db
            .update(blogPosts)
            .set({ status: "archived", updatedAt: now })
            .where(eq(blogPosts.id, report.blogPostId))
        archivedPostId = report.blogPostId
    }

    await recordAudit({
        userId: input.viewer.id,
        action: "resolve",
        entityType: "blog_report",
        entityId: input.reportId,
        before: { status: report.status },
        after: {
            status: newStatus,
            admin_notes: adminNotes,
            archived_post_id: archivedPostId,
        },
        metadata: { resolution: input.resolution },
        userAgent: input.userAgent,
    })

    return {
        success: true,
        id: input.reportId,
        status: newStatus,
        archived_post_id: archivedPostId,
    }
}

export async function archiveBlogPostForModeration(input: {
    viewer: Viewer
    postId: string
    userAgent?: string | null
}): Promise<{ success: true; id: string; status: "archived" }> {
    if (!isUuid(input.postId)) throw new ApiError("not_found")
    const [post] = await db
        .select({
            id: blogPosts.id,
            status: blogPosts.status,
            cafeRegion: cafes.region,
        })
        .from(blogPosts)
        .leftJoin(cafes, eq(blogPosts.cafeId, cafes.id))
        .where(eq(blogPosts.id, input.postId))
        .limit(1)
    if (!post) throw new ApiError("not_found")
    assertModeratorRegion(input.viewer, post.cafeRegion)

    await db
        .update(blogPosts)
        .set({ status: "archived", updatedAt: new Date() })
        .where(eq(blogPosts.id, input.postId))

    await recordAudit({
        userId: input.viewer.id,
        action: "archive",
        entityType: "blog",
        entityId: post.id,
        before: { status: post.status },
        after: { status: "archived" },
        metadata: { reason: "Blog post archived by moderation" },
        userAgent: input.userAgent,
    })

    return { success: true, id: post.id, status: "archived" }
}
