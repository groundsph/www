import { randomUUID } from "node:crypto"
import { and, count, db, desc, eq, ilike, ne, or, type SQL } from "@/db"
import { blogPosts } from "@/db/schema"
import { ApiError } from "../../contract/errors"
import {
    asRecord,
    assertAssignableCafe,
    createNotification,
    failValidation,
    parseOptionalBoolean,
    parseOptionalString,
    parsePagination,
    requireUuidField,
    requireUuidParam,
    UUID_PATTERN,
    writeSystemLog,
} from "../events-blog/shared"

export const BLOG_STATUSES = [
    "pending",
    "draft",
    "published",
    "rejected",
    "archived",
] as const
export type BlogStatus = (typeof BLOG_STATUSES)[number]

export const BLOG_CATEGORIES = [
    "news",
    "guides",
    "events",
    "promotions",
    "community",
    "cafe_update",
] as const
export type BlogCategory = (typeof BLOG_CATEGORIES)[number]

const POST_COLUMNS = {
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

interface PostRow {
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

export interface ManagedBlogPost {
    id: string
    title: string
    slug: string
    excerpt: string | null
    content: string
    blocks: unknown
    rejection_reason: string | null
    rejected_by: string | null
    rejected_at: string | null
    cover_image: string | null
    author_id: string
    cafe_id: string | null
    category: BlogCategory
    status: BlogStatus
    tags: string[] | null
    images: string[] | null
    tagged_cafe_ids: string[] | null
    crawl_id: string | null
    featured: boolean
    views_count: number
    published_at: string | null
    created_at: string | null
    updated_at: string | null
}

function isBlogStatus(value: unknown): value is BlogStatus {
    return typeof value === "string" && (BLOG_STATUSES as readonly string[]).includes(value)
}

function isBlogCategory(value: unknown): value is BlogCategory {
    return (
        typeof value === "string" && (BLOG_CATEGORIES as readonly string[]).includes(value)
    )
}

function parseStatus(value: unknown, field = "status"): BlogStatus {
    if (!isBlogStatus(value)) {
        failValidation(field, `status must be one of: ${BLOG_STATUSES.join(", ")}.`)
    }
    return value
}

function parseCategory(value: unknown, field = "category"): BlogCategory {
    if (!isBlogCategory(value)) {
        failValidation(field, `category must be one of: ${BLOG_CATEGORIES.join(", ")}.`)
    }
    return value
}

function mapPost(row: PostRow): ManagedBlogPost {
    return {
        id: row.id,
        title: row.title,
        slug: row.slug,
        excerpt: row.excerpt,
        content: row.content,
        blocks: row.blocks ?? null,
        rejection_reason: row.rejectionReason,
        rejected_by: row.rejectedBy,
        rejected_at: row.rejectedAt?.toISOString() ?? null,
        cover_image: row.coverImage,
        author_id: row.authorId,
        cafe_id: row.cafeId,
        category: isBlogCategory(row.category) ? row.category : "news",
        status: isBlogStatus(row.status) ? row.status : "draft",
        tags: row.tags,
        images: row.images,
        tagged_cafe_ids: row.taggedCafeIds,
        crawl_id: row.crawlId,
        featured: row.featured ?? false,
        views_count: row.viewsCount ?? 0,
        published_at: row.publishedAt?.toISOString() ?? null,
        created_at: row.createdAt?.toISOString() ?? null,
        updated_at: row.updatedAt?.toISOString() ?? null,
    }
}

function postSnapshot(row: PostRow): Record<string, unknown> {
    return {
        id: row.id,
        title: row.title,
        slug: row.slug,
        status: row.status,
        featured: row.featured,
        author_id: row.authorId,
    }
}

function generateSlug(title: string): string {
    const slug = title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/(^-|-$)/g, "")
        .slice(0, 100)
    return slug || `post-${randomUUID().slice(0, 8)}`
}

async function uniqueSlug(base: string, excludeId?: string): Promise<string> {
    let slug = base
    let counter = 1
    for (;;) {
        const rows = await db
            .select({ id: blogPosts.id })
            .from(blogPosts)
            .where(
                excludeId
                    ? and(eq(blogPosts.slug, slug), ne(blogPosts.id, excludeId))
                    : eq(blogPosts.slug, slug),
            )
            .limit(1)
        if (rows.length === 0) return slug
        slug = `${base}-${counter++}`
    }
}

function blocksToText(blocks: unknown): string {
    if (!Array.isArray(blocks)) return ""
    const parts: string[] = []
    const visit = (node: unknown) => {
        if (typeof node === "string") {
            if (node.trim() !== "") parts.push(node)
            return
        }
        if (Array.isArray(node)) {
            for (const item of node) visit(item)
            return
        }
        if (node && typeof node === "object") {
            const record = node as Record<string, unknown>
            if (typeof record.text === "string") visit(record.text)
            if (record.content !== undefined) visit(record.content)
            if (record.children !== undefined) visit(record.children)
        }
    }
    visit(blocks)
    return parts.join("\n\n")
}

function parseStringArray(value: unknown, field: string): string[] {
    if (value === null) return []
    if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
        failValidation(field, `${field} must be an array of strings.`)
    }
    return value as string[]
}

function parseUuidArray(value: unknown, field: string): string[] {
    const items = parseStringArray(value, field)
    for (const item of items) {
        if (!UUID_PATTERN.test(item)) {
            failValidation(field, `${field} must contain UUIDs.`)
        }
    }
    return items
}

async function getPostRow(id: string): Promise<PostRow> {
    const postId = requireUuidParam(id)
    const [row] = await db
        .select(POST_COLUMNS)
        .from(blogPosts)
        .where(eq(blogPosts.id, postId))
        .limit(1)
    if (!row) throw new ApiError("not_found")
    return row
}

function buildPostValues(
    record: Record<string, unknown>,
    isCreate: boolean,
): Partial<typeof blogPosts.$inferInsert> {
    const values: Partial<typeof blogPosts.$inferInsert> = {}

    if (record.title !== undefined || isCreate) {
        if (typeof record.title !== "string" || record.title.trim() === "") {
            failValidation("title", "title is required.")
        }
        values.title = record.title.trim()
    }
    if (record.excerpt !== undefined) {
        values.excerpt = parseOptionalString(record.excerpt, "excerpt") ?? null
    }
    if (record.blocks !== undefined) {
        if (record.blocks !== null && !Array.isArray(record.blocks)) {
            failValidation("blocks", "blocks must be an array or null.")
        }
        values.blocks = record.blocks
    }
    if (record.content !== undefined || isCreate) {
        const content =
            typeof record.content === "string" ? record.content : undefined
        if (content !== undefined) {
            values.content = content
        } else if (Array.isArray(record.blocks) && record.blocks.length > 0) {
            const derived = blocksToText(record.blocks)
            if (derived.trim() === "") {
                failValidation("content", "content is required.")
            }
            values.content = derived
        } else {
            failValidation("content", "content is required.")
        }
    } else if (Array.isArray(record.blocks) && record.blocks.length > 0) {
        const derived = blocksToText(record.blocks)
        if (derived.trim() !== "") values.content = derived
    }
    if (record.cover_image !== undefined) {
        values.coverImage = parseOptionalString(record.cover_image, "cover_image") ?? null
    }
    if (record.cafe_id !== undefined) {
        if (record.cafe_id === null || record.cafe_id === "") {
            values.cafeId = null
        } else {
            values.cafeId = requireUuidField(record.cafe_id, "cafe_id")
        }
    }
    if (record.category !== undefined) {
        values.category = parseCategory(record.category)
    }
    if (record.status !== undefined) {
        values.status = parseStatus(record.status)
    }
    if (record.tags !== undefined) {
        values.tags = parseStringArray(record.tags, "tags")
    }
    if (record.images !== undefined) {
        values.images = parseStringArray(record.images, "images")
    }
    if (record.tagged_cafe_ids !== undefined) {
        values.taggedCafeIds = parseUuidArray(record.tagged_cafe_ids, "tagged_cafe_ids")
    }
    if (record.crawl_id !== undefined) {
        if (record.crawl_id === null || record.crawl_id === "") {
            values.crawlId = null
        } else {
            values.crawlId = requireUuidField(record.crawl_id, "crawl_id")
        }
    }
    if (record.featured !== undefined) {
        values.featured = parseOptionalBoolean(record.featured, "featured") ?? false
    }
    return values
}

export async function listAdminBlogPosts(input: {
    page: number
    pageSize: number
    offset: number
    status?: string
    category?: string
    search?: string
}): Promise<{
    data: ManagedBlogPost[]
    posts: ManagedBlogPost[]
    total: number
    page: number
    page_size: number
    has_more: boolean
}> {
    const conditions: SQL[] = []
    if (input.status !== undefined && input.status !== "") {
        conditions.push(eq(blogPosts.status, parseStatus(input.status)))
    }
    if (input.category !== undefined && input.category !== "") {
        conditions.push(eq(blogPosts.category, parseCategory(input.category)))
    }
    if (input.search !== undefined && input.search.trim() !== "") {
        const pattern = `%${input.search.trim()}%`
        const search = or(
            ilike(blogPosts.title, pattern),
            ilike(blogPosts.excerpt, pattern),
            ilike(blogPosts.content, pattern),
        )
        if (search) conditions.push(search)
    }
    const where = conditions.length > 0 ? and(...conditions) : undefined

    const [rows, totalRows] = await Promise.all([
        db
            .select(POST_COLUMNS)
            .from(blogPosts)
            .where(where)
            .orderBy(desc(blogPosts.createdAt))
            .limit(input.pageSize)
            .offset(input.offset),
        db.select({ count: count() }).from(blogPosts).where(where),
    ])
    const total = totalRows[0]?.count ?? 0
    const mapped = (rows as PostRow[]).map(mapPost)
    return {
        data: mapped,
        posts: mapped,
        total,
        page: input.page,
        page_size: input.pageSize,
        has_more: input.offset + mapped.length < total,
    }
}

export async function listWriterBlogPosts(input: {
    authorId: string
    page: number
    pageSize: number
    offset: number
    status?: string
    category?: string
    search?: string
}): Promise<{
    data: ManagedBlogPost[]
    posts: ManagedBlogPost[]
    total: number
    page: number
    page_size: number
    has_more: boolean
}> {
    const conditions: SQL[] = [eq(blogPosts.authorId, input.authorId)]
    if (input.status !== undefined && input.status !== "") {
        conditions.push(eq(blogPosts.status, parseStatus(input.status)))
    }
    if (input.category !== undefined && input.category !== "") {
        conditions.push(eq(blogPosts.category, parseCategory(input.category)))
    }
    if (input.search !== undefined && input.search.trim() !== "") {
        const pattern = `%${input.search.trim()}%`
        const search = or(
            ilike(blogPosts.title, pattern),
            ilike(blogPosts.excerpt, pattern),
            ilike(blogPosts.content, pattern),
        )
        if (search) conditions.push(search)
    }
    const where = and(...conditions)

    const [rows, totalRows] = await Promise.all([
        db
            .select(POST_COLUMNS)
            .from(blogPosts)
            .where(where)
            .orderBy(desc(blogPosts.createdAt))
            .limit(input.pageSize)
            .offset(input.offset),
        db.select({ count: count() }).from(blogPosts).where(where),
    ])
    const total = totalRows[0]?.count ?? 0
    const mapped = (rows as PostRow[]).map(mapPost)
    return {
        data: mapped,
        posts: mapped,
        total,
        page: input.page,
        page_size: input.pageSize,
        has_more: input.offset + mapped.length < total,
    }
}

export async function getWriterBlogPost(
    authorId: string,
    id: string,
): Promise<ManagedBlogPost> {
    const postId = requireUuidParam(id)
    const [row] = await db
        .select(POST_COLUMNS)
        .from(blogPosts)
        .where(and(eq(blogPosts.id, postId), eq(blogPosts.authorId, authorId)))
        .limit(1)
    if (!row) throw new ApiError("not_found")
    return mapPost(row)
}

export async function createBlogPost(
    body: unknown,
    actorId: string,
): Promise<ManagedBlogPost> {
    const record = asRecord(body)
    const values = buildPostValues(record, true)
    if (values.cafeId) await assertAssignableCafe(values.cafeId)
    const status = (values.status as BlogStatus | undefined) ?? "draft"
    values.status = status
    if (record.category === undefined) values.category = "news"
    if (record.featured === undefined) values.featured = false

    const slugBase =
        typeof record.slug === "string" && record.slug.trim() !== ""
            ? generateSlug(record.slug)
            : generateSlug(values.title as string)
    values.slug = await uniqueSlug(slugBase)
    values.authorId = actorId
    values.publishedAt = status === "published" ? new Date() : null
    values.createdAt = new Date()
    values.updatedAt = new Date()

    const [inserted] = await db
        .insert(blogPosts)
        .values(values as typeof blogPosts.$inferInsert)
        .returning({ id: blogPosts.id })
    if (!inserted) throw new ApiError("internal_error")

    const row = await getPostRow(inserted.id)
    await writeSystemLog({
        userId: actorId,
        action: "create",
        entityType: "blog",
        entityId: row.id,
        afterValue: postSnapshot(row),
        metadata: { title: row.title, slug: row.slug },
    })
    return mapPost(row)
}

export async function updateBlogPost(
    id: string,
    body: unknown,
    actorId: string,
): Promise<ManagedBlogPost> {
    const existing = await getPostRow(id)
    const record = asRecord(body)
    const values = buildPostValues(record, false)
    if (values.cafeId !== undefined) {
        await assertAssignableCafe(values.cafeId)
    }

    if (typeof record.slug === "string" && record.slug.trim() !== "") {
        values.slug = await uniqueSlug(generateSlug(record.slug), existing.id)
    } else if (typeof values.title === "string") {
        values.slug = await uniqueSlug(generateSlug(values.title), existing.id)
    }

    if (values.status !== undefined) {
        const status = values.status as BlogStatus
        if (status === "published" && existing.status !== "published") {
            values.publishedAt = new Date()
        } else if (status !== "published" && existing.status === "published") {
            values.publishedAt = null
        }
        if (status === "pending") {
            values.rejectionReason = null
            values.rejectedBy = null
            values.rejectedAt = null
        }
    }
    values.updatedAt = new Date()

    await db.update(blogPosts).set(values).where(eq(blogPosts.id, existing.id))
    const updated = await getPostRow(existing.id)
    await writeSystemLog({
        userId: actorId,
        action: "update",
        entityType: "blog",
        entityId: existing.id,
        beforeValue: postSnapshot(existing),
        afterValue: postSnapshot(updated),
        metadata: { title: updated.title, slug: updated.slug },
    })
    return mapPost(updated)
}

export async function deleteBlogPost(
    id: string,
    actorId: string,
): Promise<{ success: true; id: string }> {
    const existing = await getPostRow(id)
    await db.delete(blogPosts).where(eq(blogPosts.id, existing.id))
    await writeSystemLog({
        userId: actorId,
        action: "delete",
        entityType: "blog",
        entityId: existing.id,
        beforeValue: postSnapshot(existing),
        metadata: { title: existing.title, slug: existing.slug },
    })
    return { success: true, id: existing.id }
}

export async function approveBlogPost(
    id: string,
    actorId: string,
): Promise<ManagedBlogPost> {
    const existing = await getPostRow(id)
    const alreadyPublished = existing.status === "published"
    await db
        .update(blogPosts)
        .set({
            status: "published",
            publishedAt: alreadyPublished ? existing.publishedAt ?? new Date() : new Date(),
            updatedAt: new Date(),
        })
        .where(eq(blogPosts.id, existing.id))

    await createNotification({
        userId: existing.authorId,
        type: "blog_approved",
        title: "Blog post approved",
        message: `Your blog post "${existing.title}" has been approved and published.`,
        data: {
            post_id: existing.id,
            postId: existing.id,
            slug: existing.slug,
            status: "published",
        },
    })

    await writeSystemLog({
        userId: actorId,
        action: "approve",
        entityType: "blog",
        entityId: existing.id,
        beforeValue: { status: existing.status, title: existing.title },
        afterValue: { status: "published", title: existing.title },
        metadata: { title: existing.title, slug: existing.slug },
    })

    const updated = await getPostRow(existing.id)
    return mapPost(updated)
}

export async function setBlogFeatured(
    id: string,
    body: unknown,
    actorId: string,
): Promise<ManagedBlogPost> {
    const existing = await getPostRow(id)
    const record = asRecord(body)
    let featured: boolean
    if (record.featured === undefined) {
        featured = !(existing.featured ?? false)
    } else {
        const parsed = parseOptionalBoolean(record.featured, "featured")
        featured = parsed ?? false
    }
    await db
        .update(blogPosts)
        .set({ featured, updatedAt: new Date() })
        .where(eq(blogPosts.id, existing.id))

    await writeSystemLog({
        userId: actorId,
        action: "update",
        entityType: "blog",
        entityId: existing.id,
        beforeValue: { featured: existing.featured ?? false },
        afterValue: { featured },
        metadata: { title: existing.title, slug: existing.slug, action: "featured" },
    })

    const updated = await getPostRow(existing.id)
    return mapPost(updated)
}

export function parsePaginationQuery(query: Record<string, unknown>) {
    return parsePagination(query)
}
