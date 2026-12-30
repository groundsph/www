import { and, asc, eq, ilike, or, sql, db } from "@/db"
import {
    cafeCrawlItems,
    cafeCrawlLikes,
    cafeCrawlReports,
    cafeCrawlSaves,
    cafeCrawls,
    cafes,
    cafeRatingStats,
    user,
} from "@/db/schema"
import { ApiError } from "../../contract/errors"
import {
    buildPage,
    defineList,
    defineSorts,
    failValidation,
    keysetAfter,
    keysetOrderBy,
    parseListQuery,
} from "../../query"
import {
    PLACEHOLDER_THUMBNAIL,
    authorFromUserRow,
    generateSlug,
    isUuid,
    iso,
    optionalBoolean,
    optionalString,
    publicCafeConditions,
    requireNonEmptyString,
} from "./shared"

export const CRAWL_PUBLIC_LIST = defineList({
    sorts: defineSorts({
        recent: { direction: "desc" },
        popular: { direction: "desc" },
        title: { direction: "asc" },
    }),
    defaultSort: "recent",
    defaultLimit: 20,
    maxLimit: 100,
})

export const SAVED_CRAWL_LIST = defineList({
    sorts: defineSorts({
        recent: { direction: "desc" },
        popular: { direction: "desc" },
        title: { direction: "asc" },
    }),
    defaultSort: "recent",
    defaultLimit: 20,
    maxLimit: 100,
})

const CRAWL_STATUSES = ["draft", "published", "archived"] as const
type CrawlStatus = (typeof CRAWL_STATUSES)[number]

function isCrawlStatus(value: unknown): value is CrawlStatus {
    return (
        typeof value === "string" &&
        (CRAWL_STATUSES as readonly string[]).includes(value)
    )
}

export const CRAWL_COLUMNS = {
    id: cafeCrawls.id,
    userId: cafeCrawls.userId,
    title: cafeCrawls.title,
    slug: cafeCrawls.slug,
    description: cafeCrawls.description,
    coverImage: cafeCrawls.coverImage,
    status: cafeCrawls.status,
    itemCount: cafeCrawls.itemCount,
    isPublic: cafeCrawls.isPublic,
    viewsCount: cafeCrawls.viewsCount,
    savesCount: cafeCrawls.savesCount,
    likesCount: cafeCrawls.likesCount,
    createdAt: cafeCrawls.createdAt,
    updatedAt: cafeCrawls.updatedAt,
    authorId: user.id,
    authorUsername: user.username,
    authorName: user.name,
    authorImage: user.image,
    authorIsSupporter: user.isSupporter,
    authorSupporterExpiresAt: user.supporterExpiresAt,
} as const

export type CrawlListRow = {
    id: string
    userId: string
    title: string
    slug: string
    description: string | null
    coverImage: string | null
    status: string | null
    itemCount: number | null
    isPublic: boolean | null
    viewsCount: number | null
    savesCount: number | null
    likesCount: number | null
    createdAt: Date | null
    updatedAt: Date | null
    authorId: string | null
    authorUsername: string | null
    authorName: string | null
    authorImage: string | null
    authorIsSupporter: boolean | null
    authorSupporterExpiresAt: Date | null
}

export function mapCrawlListItem(row: CrawlListRow) {
    const author = authorFromUserRow(
        row.authorId
            ? {
                  id: row.authorId,
                  username: row.authorUsername,
                  name: row.authorName,
                  image: row.authorImage,
                  isSupporter: row.authorIsSupporter,
                  supporterExpiresAt: row.authorSupporterExpiresAt,
              }
            : null,
        row.userId,
    )
    const createdAt = iso(row.createdAt) ?? new Date().toISOString()
    const updatedAt = iso(row.updatedAt) ?? createdAt
    return {
        id: row.id,
        title: row.title,
        slug: row.slug,
        description: row.description,
        cover_image: row.coverImage,
        coverImage: row.coverImage,
        status: row.status ?? "draft",
        item_count: row.itemCount ?? 0,
        itemCount: row.itemCount ?? 0,
        is_public: row.isPublic ?? true,
        isPublic: row.isPublic ?? true,
        views_count: row.viewsCount ?? 0,
        viewsCount: row.viewsCount ?? 0,
        saves_count: row.savesCount ?? 0,
        savesCount: row.savesCount ?? 0,
        likes_count: row.likesCount ?? 0,
        likesCount: row.likesCount ?? 0,
        created_at: createdAt,
        createdAt,
        updated_at: updatedAt,
        updatedAt,
        author,
        user_id: row.userId,
    }
}

function crawlSortColumn(sort: string) {
    if (sort === "popular") return cafeCrawls.savesCount
    if (sort === "title") return cafeCrawls.title
    return cafeCrawls.createdAt
}

function crawlSortValue(sort: string, row: CrawlListRow) {
    if (sort === "popular") return row.savesCount ?? 0
    if (sort === "title") return row.title
    return iso(row.createdAt) ?? ""
}

export async function listPublicCrawls(query: Record<string, unknown>) {
    const parsed = parseListQuery(query, CRAWL_PUBLIC_LIST)
    const sortColumn = crawlSortColumn(parsed.sort)
    const conditions = [
        eq(cafeCrawls.isPublic, true),
        eq(cafeCrawls.status, "published"),
    ]
    if (typeof query.search === "string" && query.search.trim().length > 0) {
        const pattern = `%${query.search.trim()}%`
        const search = or(
            ilike(cafeCrawls.title, pattern),
            ilike(cafeCrawls.description, pattern),
        )
        if (search) conditions.push(search)
    }
    if (parsed.cursor) {
        conditions.push(
            keysetAfter(sortColumn as never, cafeCrawls.id as never, parsed.cursor) as never,
        )
    }
    const rows = (await db
        .select(CRAWL_COLUMNS)
        .from(cafeCrawls)
        .leftJoin(user, eq(cafeCrawls.userId, user.id))
        .where(and(...conditions))
        .orderBy(
            ...(keysetOrderBy(
                sortColumn as never,
                cafeCrawls.id as never,
                parsed.direction,
            ) as unknown as [never, never]),
        )
        .limit(parsed.limit + 1)) as CrawlListRow[]

    const page = buildPage(rows, parsed.limit, (row) => ({
        sort: parsed.sort,
        direction: parsed.direction,
        value: crawlSortValue(parsed.sort, row),
        id: row.id,
    }))
    return {
        data: page.data.map(mapCrawlListItem),
        page: page.page,
    }
}

export interface CrawlItemInput {
    cafeId: string
    sortOrder?: number
    note?: string
}

function normalizeCrawlItemsInput(raw: unknown): CrawlItemInput[] {
    if (!Array.isArray(raw)) {
        failValidation("items", "items must be an array.")
    }
    return raw.map((entry, index) => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
            failValidation(`items.${index}`, "Each item must be an object.")
        }
        const record = entry as Record<string, unknown>
        const rawCafeId = record.cafe_id ?? record.cafeId
        if (typeof rawCafeId !== "string" || rawCafeId.trim().length === 0) {
            failValidation(`items.${index}.cafe_id`, "cafe_id is required.")
        }
        const cafeId = rawCafeId.trim()
        if (!isUuid(cafeId)) {
            failValidation(`items.${index}.cafe_id`, "cafe_id must be a UUID.")
        }
        const rawSortOrder = record.sort_order ?? record.sortOrder
        let sortOrder = index
        if (rawSortOrder !== undefined && rawSortOrder !== null) {
            if (
                typeof rawSortOrder !== "number" ||
                !Number.isInteger(rawSortOrder) ||
                rawSortOrder < 0
            ) {
                failValidation(
                    `items.${index}.sort_order`,
                    "sort_order must be a non-negative integer.",
                )
            }
            sortOrder = rawSortOrder
        }
        const note = record.note
        if (note !== undefined && note !== null && typeof note !== "string") {
            failValidation(`items.${index}.note`, "note must be a string.")
        }
        if (typeof note === "string" && note.length > 200) {
            failValidation(`items.${index}.note`, "note must be at most 200 characters.")
        }
        const item: CrawlItemInput = { cafeId, sortOrder }
        if (typeof note === "string" && note.length > 0) item.note = note
        return item
    })
}

async function ensureUniqueCrawlSlug(baseSlug: string, excludeId?: string): Promise<string> {
    let slug = baseSlug
    let counter = 1
    for (;;) {
        const existing = await db
            .select({ id: cafeCrawls.id })
            .from(cafeCrawls)
            .where(
                excludeId
                    ? and(eq(cafeCrawls.slug, slug), sql`${cafeCrawls.id} != ${excludeId}`)
                    : eq(cafeCrawls.slug, slug),
            )
            .limit(1)
        if (existing.length === 0) return slug
        slug = `${baseSlug}-${counter}`
        counter += 1
    }
}

async function selectCrawlRowById(id: string) {
    const [row] = (await db
        .select(CRAWL_COLUMNS)
        .from(cafeCrawls)
        .leftJoin(user, eq(cafeCrawls.userId, user.id))
        .where(eq(cafeCrawls.id, id))
        .limit(1)) as CrawlListRow[]
    return row ?? null
}

async function selectCrawlRowBySlug(slug: string) {
    const [row] = (await db
        .select(CRAWL_COLUMNS)
        .from(cafeCrawls)
        .leftJoin(user, eq(cafeCrawls.userId, user.id))
        .where(eq(cafeCrawls.slug, slug))
        .limit(1)) as CrawlListRow[]
    return row ?? null
}

async function attachCrawlDetail(
    row: CrawlListRow,
    viewerId: string | null,
    host: string,
) {
    if (!(row.isPublic ?? true) && row.userId !== viewerId) {
        throw new ApiError("not_found")
    }

    if (!host.includes("localhost") && !host.includes("127.0.0.1")) {
        void db
            .update(cafeCrawls)
            .set({ viewsCount: sql`${cafeCrawls.viewsCount} + 1` })
            .where(eq(cafeCrawls.id, row.id))
            .catch(() => undefined)
    }

    const items = await db
        .select({
            id: cafeCrawlItems.id,
            crawlId: cafeCrawlItems.crawlId,
            cafeId: cafeCrawlItems.cafeId,
            sortOrder: cafeCrawlItems.sortOrder,
            note: cafeCrawlItems.note,
            name: cafes.name,
            slug: cafes.slug,
            thumbnail: cafes.thumbnail,
            cityMunicipality: cafes.cityMunicipality,
            region: cafes.region,
            lat: cafes.lat,
            lng: cafes.lng,
            averageRating: cafeRatingStats.averageRating,
            totalReviews: cafeRatingStats.totalReviews,
        })
        .from(cafeCrawlItems)
        .innerJoin(cafes, eq(cafeCrawlItems.cafeId, cafes.id))
        .leftJoin(cafeRatingStats, eq(cafeCrawlItems.cafeId, cafeRatingStats.cafeId))
        .where(and(eq(cafeCrawlItems.crawlId, row.id), ...publicCafeConditions()))
        .orderBy(asc(cafeCrawlItems.sortOrder), asc(cafeCrawlItems.id))

    let hasLiked = false
    let hasSaved = false
    if (viewerId) {
        const [like] = await db
            .select({ id: cafeCrawlLikes.id })
            .from(cafeCrawlLikes)
            .where(
                and(
                    eq(cafeCrawlLikes.crawlId, row.id),
                    eq(cafeCrawlLikes.userId, viewerId),
                ),
            )
            .limit(1)
        hasLiked = Boolean(like)
        const [save] = await db
            .select({ id: cafeCrawlSaves.id })
            .from(cafeCrawlSaves)
            .where(
                and(
                    eq(cafeCrawlSaves.crawlId, row.id),
                    eq(cafeCrawlSaves.userId, viewerId),
                ),
            )
            .limit(1)
        hasSaved = Boolean(save)
    }

    return {
        ...mapCrawlListItem(row),
        items: items.map((item) => ({
            id: item.id,
            crawl_id: item.crawlId,
            crawlId: item.crawlId,
            cafe_id: item.cafeId,
            cafeId: item.cafeId,
            name: item.name,
            slug: item.slug,
            thumbnail: item.thumbnail ?? PLACEHOLDER_THUMBNAIL,
            city_municipality: item.cityMunicipality,
            cityMunicipality: item.cityMunicipality,
            region: item.region,
            lat: item.lat,
            lng: item.lng,
            average_rating: item.averageRating,
            averageRating: item.averageRating,
            total_reviews: item.totalReviews,
            totalReviews: item.totalReviews,
            sort_order: item.sortOrder ?? 0,
            sortOrder: item.sortOrder ?? 0,
            note: item.note,
        })),
        has_liked: hasLiked,
        hasLiked,
        has_saved: hasSaved,
        hasSaved,
        is_owner: viewerId === row.userId,
        isOwner: viewerId === row.userId,
    }
}

export async function getCrawlById(
    id: string,
    viewerId: string | null,
    host: string,
) {
    if (!isUuid(id)) throw new ApiError("not_found")
    const row = await selectCrawlRowById(id)
    if (!row) throw new ApiError("not_found")
    return attachCrawlDetail(row, viewerId, host)
}

export async function getCrawlBySlug(
    slug: string,
    viewerId: string | null,
    host: string,
) {
    const row = await selectCrawlRowBySlug(slug)
    if (!row) throw new ApiError("not_found")
    return attachCrawlDetail(row, viewerId, host)
}

function readStatus(value: unknown, fallback: CrawlStatus): CrawlStatus {
    if (value === undefined || value === null || value === "") return fallback
    if (!isCrawlStatus(value)) {
        failValidation("status", "status must be one of: draft, published, archived.")
    }
    return value
}

export async function createCrawl(
    input: Record<string, unknown>,
    viewerId: string,
) {
    const title = requireNonEmptyString(input.title, "title", { max: 100 })
    const description = optionalString(input.description, "description", { max: 500 })
    const coverImage = optionalString(
        input.cover_image !== undefined ? input.cover_image : input.coverImage,
        "cover_image",
        { max: 2048 },
    )
    const isPublic =
        optionalBoolean(
            input.is_public !== undefined ? input.is_public : input.isPublic,
            "is_public",
        ) ?? true
    const status = readStatus(input.status, "draft")
    const items =
        input.items === undefined ? [] : normalizeCrawlItemsInput(input.items)
    const slug = await ensureUniqueCrawlSlug(generateSlug(title, "crawl"))

    const insertedId = await db.transaction(async (tx) => {
        const [inserted] = await tx
            .insert(cafeCrawls)
            .values({
                userId: viewerId,
                title,
                slug,
                description: description ?? null,
                coverImage: coverImage ?? null,
                isPublic,
                status,
                itemCount: items.length,
            })
            .returning({ id: cafeCrawls.id })
        if (!inserted) throw new ApiError("internal_error")
        if (items.length > 0) {
            await tx.insert(cafeCrawlItems).values(
                items.map((item, index) => ({
                    crawlId: inserted.id,
                    cafeId: item.cafeId,
                    sortOrder: item.sortOrder ?? index,
                    note: item.note ?? null,
                })),
            )
        }
        return inserted.id
    })
    const row = await selectCrawlRowById(insertedId)
    if (!row) throw new ApiError("internal_error")
    return mapCrawlListItem(row)
}

export async function updateCrawl(
    id: string,
    input: Record<string, unknown>,
    viewerId: string,
) {
    if (!isUuid(id)) throw new ApiError("not_found")
    const [existing] = await db
        .select({
            userId: cafeCrawls.userId,
            slug: cafeCrawls.slug,
            title: cafeCrawls.title,
        })
        .from(cafeCrawls)
        .where(eq(cafeCrawls.id, id))
        .limit(1)
    if (!existing) throw new ApiError("not_found")
    if (existing.userId !== viewerId) {
        throw new ApiError("forbidden", { message: "You do not own this crawl." })
    }

    const updates: Partial<typeof cafeCrawls.$inferInsert> = {
        updatedAt: new Date(),
    }
    if (input.title !== undefined) {
        const title = requireNonEmptyString(input.title, "title", { max: 100 })
        updates.title = title
        updates.slug = await ensureUniqueCrawlSlug(generateSlug(title, "crawl"), id)
    }
    if (input.description !== undefined) {
        const description = optionalString(input.description, "description", { max: 500 })
        updates.description = description ?? null
    }
    const coverInput =
        input.cover_image !== undefined ? input.cover_image : input.coverImage
    if (coverInput !== undefined) {
        const coverImage = optionalString(coverInput, "cover_image", { max: 2048 })
        updates.coverImage = coverImage ?? null
    }
    const publicInput =
        input.is_public !== undefined ? input.is_public : input.isPublic
    if (publicInput !== undefined) {
        updates.isPublic = optionalBoolean(publicInput, "is_public") ?? true
    }
    if (input.status !== undefined) {
        updates.status = readStatus(input.status, "draft")
    }
    const nextItems =
        input.items === undefined ? undefined : normalizeCrawlItemsInput(input.items)
    if (nextItems) updates.itemCount = nextItems.length

    await db.transaction(async (tx) => {
        await tx.update(cafeCrawls).set(updates).where(eq(cafeCrawls.id, id))
        if (nextItems !== undefined) {
            await tx.delete(cafeCrawlItems).where(eq(cafeCrawlItems.crawlId, id))
            if (nextItems.length > 0) {
                await tx.insert(cafeCrawlItems).values(
                    nextItems.map((item, index) => ({
                        crawlId: id,
                        cafeId: item.cafeId,
                        sortOrder: item.sortOrder ?? index,
                        note: item.note ?? null,
                    })),
                )
            }
        }
    })
    return {
        success: true,
        id,
        slug: updates.slug ?? existing.slug,
        title: updates.title ?? existing.title,
    }
}

export async function reorderCrawl(
    id: string,
    input: Record<string, unknown>,
    viewerId: string,
) {
    if (!isUuid(id)) throw new ApiError("not_found")
    const [existing] = await db
        .select({ userId: cafeCrawls.userId })
        .from(cafeCrawls)
        .where(eq(cafeCrawls.id, id))
        .limit(1)
    if (!existing) throw new ApiError("not_found")
    if (existing.userId !== viewerId) {
        throw new ApiError("forbidden", { message: "You do not own this crawl." })
    }
    if (!Array.isArray(input.items) || input.items.length === 0) {
        failValidation("items", "At least one item is required.")
    }
    const items = input.items as unknown[]
    const parsed = items.map((entry, index) => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
            failValidation(`items.${index}`, "Each item must be an object.")
        }
        const record = entry as Record<string, unknown>
        const rawCafeId = record.cafe_id ?? record.cafeId
        if (typeof rawCafeId !== "string" || !isUuid(rawCafeId)) {
            failValidation(`items.${index}.cafe_id`, "cafe_id must be a UUID.")
        }
        const rawSortOrder = record.sort_order ?? record.sortOrder
        if (
            typeof rawSortOrder !== "number" ||
            !Number.isInteger(rawSortOrder) ||
            rawSortOrder < 0
        ) {
            failValidation(
                `items.${index}.sort_order`,
                "sort_order must be a non-negative integer.",
            )
        }
        return { cafeId: rawCafeId, sortOrder: rawSortOrder }
    })

    await db.transaction(async (tx) => {
        for (const item of parsed) {
            await tx
                .update(cafeCrawlItems)
                .set({ sortOrder: item.sortOrder })
                .where(
                    and(
                        eq(cafeCrawlItems.crawlId, id),
                        eq(cafeCrawlItems.cafeId, item.cafeId),
                    ),
                )
        }
    })
    return { success: true, id }
}

export async function deleteCrawl(id: string, viewerId: string) {
    if (!isUuid(id)) throw new ApiError("not_found")
    const [existing] = await db
        .select({ userId: cafeCrawls.userId })
        .from(cafeCrawls)
        .where(eq(cafeCrawls.id, id))
        .limit(1)
    if (!existing) throw new ApiError("not_found")
    if (existing.userId !== viewerId) {
        throw new ApiError("forbidden", { message: "You do not own this crawl." })
    }
    await db.delete(cafeCrawls).where(eq(cafeCrawls.id, id))
    return { success: true, deleted: true, id }
}

export async function toggleLikeCrawl(id: string, viewerId: string) {
    if (!isUuid(id)) throw new ApiError("not_found")
    const result = await db.transaction(async (tx) => {
        const [existing] = await tx
            .select({ id: cafeCrawls.id })
            .from(cafeCrawls)
            .where(eq(cafeCrawls.id, id))
            .limit(1)
            .for("update")
        if (!existing) throw new ApiError("not_found")
        const [like] = await tx
            .select({ id: cafeCrawlLikes.id })
            .from(cafeCrawlLikes)
            .where(
                and(
                    eq(cafeCrawlLikes.crawlId, id),
                    eq(cafeCrawlLikes.userId, viewerId),
                ),
            )
            .limit(1)
        if (like) {
            await tx.delete(cafeCrawlLikes).where(eq(cafeCrawlLikes.id, like.id))
        } else {
            await tx.insert(cafeCrawlLikes).values({ crawlId: id, userId: viewerId })
        }
        const [counter] = await tx
            .select({ count: sql<number>`count(*)::int` })
            .from(cafeCrawlLikes)
            .where(eq(cafeCrawlLikes.crawlId, id))
        return { liked: !like, likesCount: Number(counter?.count ?? 0) }
    })
    return {
        success: true,
        liked: result.liked,
        likes_count: result.likesCount,
        likesCount: result.likesCount,
    }
}

export async function toggleSaveCrawl(id: string, viewerId: string) {
    if (!isUuid(id)) throw new ApiError("not_found")
    const result = await db.transaction(async (tx) => {
        const [existing] = await tx
            .select({ id: cafeCrawls.id })
            .from(cafeCrawls)
            .where(eq(cafeCrawls.id, id))
            .limit(1)
            .for("update")
        if (!existing) throw new ApiError("not_found")
        const [save] = await tx
            .select({ id: cafeCrawlSaves.id })
            .from(cafeCrawlSaves)
            .where(
                and(
                    eq(cafeCrawlSaves.crawlId, id),
                    eq(cafeCrawlSaves.userId, viewerId),
                ),
            )
            .limit(1)
        if (save) {
            await tx.delete(cafeCrawlSaves).where(eq(cafeCrawlSaves.id, save.id))
        } else {
            await tx.insert(cafeCrawlSaves).values({ crawlId: id, userId: viewerId })
        }
        const [counter] = await tx
            .select({ count: sql<number>`count(*)::int` })
            .from(cafeCrawlSaves)
            .where(eq(cafeCrawlSaves.crawlId, id))
        const savesCount = Number(counter?.count ?? 0)
        await tx
            .update(cafeCrawls)
            .set({ savesCount })
            .where(eq(cafeCrawls.id, id))
        return { saved: !save, savesCount }
    })
    return {
        success: true,
        saved: result.saved,
        saves_count: result.savesCount,
        savesCount: result.savesCount,
    }
}

export async function reportCrawl(
    id: string,
    input: Record<string, unknown>,
    viewerId: string,
) {
    if (!isUuid(id)) throw new ApiError("not_found")
    const reason = requireNonEmptyString(input.reason, "reason", { max: 500 })
    const details = optionalString(input.details, "details", { max: 4000 })
    const result = await db.transaction(async (tx) => {
        const [crawl] = await tx
            .select({ userId: cafeCrawls.userId })
            .from(cafeCrawls)
            .where(eq(cafeCrawls.id, id))
            .limit(1)
            .for("update")
        if (!crawl) throw new ApiError("not_found")
        if (crawl.userId === viewerId) {
            throw new ApiError("forbidden", { message: "You cannot report your own crawl." })
        }
        const [existing] = await tx
            .select({ id: cafeCrawlReports.id })
            .from(cafeCrawlReports)
            .where(
                and(
                    eq(cafeCrawlReports.crawlId, id),
                    eq(cafeCrawlReports.reporterId, viewerId),
                ),
            )
            .limit(1)
        if (existing) {
            return { reportId: existing.id, alreadyReported: true }
        }
        const [inserted] = await tx
            .insert(cafeCrawlReports)
            .values({
                crawlId: id,
                reporterId: viewerId,
                reason,
                details: details ?? null,
                status: "pending",
            })
            .returning({ id: cafeCrawlReports.id })
        if (!inserted) throw new ApiError("internal_error")
        return { reportId: inserted.id, alreadyReported: false }
    })
    return {
        success: true,
        reported: true,
        already_reported: result.alreadyReported,
        alreadyReported: result.alreadyReported,
        report_id: result.reportId,
    }
}

export async function listUserCrawls(
    viewerId: string,
    query: Record<string, unknown>,
) {
    const parsed = parseListQuery(query, CRAWL_PUBLIC_LIST)
    const sortColumn = crawlSortColumn(parsed.sort)
    const conditions = [eq(cafeCrawls.userId, viewerId)]
    if (parsed.cursor) {
        conditions.push(
            keysetAfter(sortColumn as never, cafeCrawls.id as never, parsed.cursor) as never,
        )
    }
    const rows = (await db
        .select(CRAWL_COLUMNS)
        .from(cafeCrawls)
        .leftJoin(user, eq(cafeCrawls.userId, user.id))
        .where(and(...conditions))
        .orderBy(
            ...(keysetOrderBy(
                sortColumn as never,
                cafeCrawls.id as never,
                parsed.direction,
            ) as unknown as [never, never]),
        )
        .limit(parsed.limit + 1)) as CrawlListRow[]
    const page = buildPage(rows, parsed.limit, (row) => ({
        sort: parsed.sort,
        direction: parsed.direction,
        value: crawlSortValue(parsed.sort, row),
        id: row.id,
    }))
    return { data: page.data.map(mapCrawlListItem), page: page.page }
}

type SavedCrawlRow = CrawlListRow & { savedAt: Date | null }

export async function listSavedCrawls(
    viewerId: string,
    query: Record<string, unknown>,
) {
    const parsed = parseListQuery(query, SAVED_CRAWL_LIST)
    const sortColumn =
        parsed.sort === "popular"
            ? cafeCrawls.savesCount
            : parsed.sort === "title"
              ? cafeCrawls.title
              : cafeCrawlSaves.createdAt
    const conditions = [eq(cafeCrawlSaves.userId, viewerId)]
    if (parsed.cursor) {
        conditions.push(
            keysetAfter(sortColumn as never, cafeCrawls.id as never, parsed.cursor) as never,
        )
    }
    const rows = (await db
        .select({ ...CRAWL_COLUMNS, savedAt: cafeCrawlSaves.createdAt })
        .from(cafeCrawlSaves)
        .innerJoin(cafeCrawls, eq(cafeCrawlSaves.crawlId, cafeCrawls.id))
        .leftJoin(user, eq(cafeCrawls.userId, user.id))
        .where(and(...conditions))
        .orderBy(
            ...(keysetOrderBy(
                sortColumn as never,
                cafeCrawls.id as never,
                parsed.direction,
            ) as unknown as [never, never]),
        )
        .limit(parsed.limit + 1)) as SavedCrawlRow[]
    const page = buildPage(rows, parsed.limit, (row) => ({
        sort: parsed.sort,
        direction: parsed.direction,
        value:
            parsed.sort === "popular"
                ? row.savesCount ?? 0
                : parsed.sort === "title"
                  ? row.title
                  : iso(row.savedAt) ?? "",
        id: row.id,
    }))
    return {
        data: page.data.map((row) => ({
            ...mapCrawlListItem(row),
            saved_at: iso(row.savedAt),
            savedAt: iso(row.savedAt),
        })),
        page: page.page,
    }
}

