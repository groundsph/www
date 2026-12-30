import { and, eq, ilike, inArray, or, sql, db } from "@/db"
import {
    cafeRatingStats,
    cafes,
    collectionLikes,
    collectionSaves,
    collections,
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

export const COLLECTION_PUBLIC_LIST = defineList({
    sorts: defineSorts({
        recent: { direction: "desc" },
        popular: { direction: "desc" },
        title: { direction: "asc" },
    }),
    defaultSort: "recent",
    defaultLimit: 20,
    maxLimit: 100,
})

export const SAVED_COLLECTION_LIST = defineList({
    sorts: defineSorts({
        recent: { direction: "desc" },
        popular: { direction: "desc" },
        title: { direction: "asc" },
    }),
    defaultSort: "recent",
    defaultLimit: 20,
    maxLimit: 100,
})

const PUBLIC_COLLECTION_COLUMNS = {
    id: collections.id,
    userId: collections.userId,
    title: collections.title,
    slug: collections.slug,
    description: collections.description,
    coverImage: collections.coverImage,
    itemCount: collections.itemCount,
    isPublic: collections.isPublic,
    viewsCount: collections.viewsCount,
    likesCount: collections.likesCount,
    savesCount: collections.savesCount,
    createdAt: collections.createdAt,
    updatedAt: collections.updatedAt,
    authorId: user.id,
    authorUsername: user.username,
    authorName: user.name,
    authorImage: user.image,
    authorIsSupporter: user.isSupporter,
    authorSupporterExpiresAt: user.supporterExpiresAt,
} as const

type CollectionListRow = {
    id: string
    userId: string
    title: string
    slug: string
    description: string | null
    coverImage: string | null
    itemCount: number | null
    isPublic: boolean | null
    viewsCount: number | null
    likesCount: number | null
    savesCount: number | null
    createdAt: Date | null
    updatedAt: Date | null
    authorId: string | null
    authorUsername: string | null
    authorName: string | null
    authorImage: string | null
    authorIsSupporter: boolean | null
    authorSupporterExpiresAt: Date | null
}

export interface CollectionItem {
    cafeId: string
    note?: string
}

export function mapCollectionListItem(row: CollectionListRow) {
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
        item_count: row.itemCount ?? 0,
        itemCount: row.itemCount ?? 0,
        is_public: row.isPublic ?? true,
        isPublic: row.isPublic ?? true,
        views_count: row.viewsCount ?? 0,
        viewsCount: row.viewsCount ?? 0,
        likes_count: row.likesCount ?? 0,
        likesCount: row.likesCount ?? 0,
        saves_count: row.savesCount ?? 0,
        savesCount: row.savesCount ?? 0,
        created_at: createdAt,
        createdAt,
        updated_at: updatedAt,
        updatedAt,
        author,
        user_id: row.userId,
    }
}

function collectionSortColumn(sort: string) {
    if (sort === "popular") return collections.likesCount
    if (sort === "title") return collections.title
    return collections.createdAt
}

function collectionSortValue(sort: string, row: CollectionListRow) {
    if (sort === "popular") return row.likesCount ?? 0
    if (sort === "title") return row.title
    return iso(row.createdAt) ?? ""
}

export async function listPublicCollections(query: Record<string, unknown>) {
    const parsed = parseListQuery(query, COLLECTION_PUBLIC_LIST)
    const sortColumn = collectionSortColumn(parsed.sort)
    const conditions = [
        eq(collections.isPublic, true),
        sql`${collections.itemCount} > 0`,
    ]
    if (typeof query.search === "string" && query.search.trim().length > 0) {
        const pattern = `%${query.search.trim()}%`
        const search = or(
            ilike(collections.title, pattern),
            ilike(collections.description, pattern),
        )
        if (search) conditions.push(search)
    }
    if (parsed.cursor) {
        conditions.push(
            keysetAfter(sortColumn as never, collections.id as never, parsed.cursor) as never,
        )
    }
    const orderBy = keysetOrderBy(
        sortColumn as never,
        collections.id as never,
        parsed.direction,
    ) as unknown as [never, never]
    const rows = (await db
        .select(PUBLIC_COLLECTION_COLUMNS)
        .from(collections)
        .leftJoin(user, eq(collections.userId, user.id))
        .where(and(...conditions))
        .orderBy(...orderBy)
        .limit(parsed.limit + 1)) as CollectionListRow[]

    const page = buildPage(rows, parsed.limit, (row) => ({
        sort: parsed.sort,
        direction: parsed.direction,
        value: collectionSortValue(parsed.sort, row),
        id: row.id,
    }))
    return {
        data: page.data.map(mapCollectionListItem),
        page: page.page,
    }
}

function normalizeItemsInput(raw: unknown): CollectionItem[] {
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
        const note = record.note
        if (note !== undefined && note !== null && typeof note !== "string") {
            failValidation(`items.${index}.note`, "note must be a string.")
        }
        const item: CollectionItem = { cafeId: rawCafeId.trim() }
        if (typeof note === "string" && note.length > 0) item.note = note
        return item
    })
}

function storedItems(raw: unknown): CollectionItem[] {
    if (!Array.isArray(raw)) return []
    return raw
        .map((entry) => {
            if (!entry || typeof entry !== "object") return null
            const record = entry as Record<string, unknown>
            const cafeId = record.cafeId ?? record.cafe_id
            if (typeof cafeId !== "string") return null
            const note = typeof record.note === "string" ? record.note : undefined
            const item: CollectionItem = { cafeId }
            if (note !== undefined) item.note = note
            return item
        })
        .filter((item): item is CollectionItem => item !== null)
}

function mapEditItems(items: CollectionItem[]) {
    return items.map((item) => ({
        cafe_id: item.cafeId,
        cafeId: item.cafeId,
        note: item.note ?? null,
    }))
}

async function ensureUniqueSlug(baseSlug: string, excludeId?: string): Promise<string> {
    let slug = baseSlug
    let counter = 1
    for (;;) {
        const existing = await db
            .select({ id: collections.id })
            .from(collections)
            .where(
                excludeId
                    ? and(eq(collections.slug, slug), sql`${collections.id} != ${excludeId}`)
                    : eq(collections.slug, slug),
            )
            .limit(1)
        if (existing.length === 0) return slug
        slug = `${baseSlug}-${counter}`
        counter += 1
    }
}

export async function createCollection(
    input: Record<string, unknown>,
    viewerId: string,
) {
    const title = requireNonEmptyString(input.title, "title", { max: 200 })
    const description = optionalString(input.description, "description", {
        max: 2000,
    })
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
    const initialItems =
        input.items === undefined ? [] : normalizeItemsInput(input.items)
    const slug = await ensureUniqueSlug(generateSlug(title, "collection"))
    const [inserted] = await db
        .insert(collections)
        .values({
            userId: viewerId,
            title,
            slug,
            description: description ?? null,
            coverImage: coverImage ?? null,
            isPublic,
            items: initialItems,
            itemCount: initialItems.length,
        })
        .returning({ id: collections.id })
    if (!inserted) throw new ApiError("internal_error")
    const [row] = (await db
        .select(PUBLIC_COLLECTION_COLUMNS)
        .from(collections)
        .leftJoin(user, eq(collections.userId, user.id))
        .where(eq(collections.id, inserted.id))
        .limit(1)) as CollectionListRow[]
    if (!row) throw new ApiError("internal_error")
    return mapCollectionListItem(row)
}

export interface CollectionDetailRow {
    id: string
    userId: string
    title: string
    slug: string
    description: string | null
    coverImage: string | null
    items: unknown
    itemCount: number | null
    isPublic: boolean | null
    viewsCount: number | null
    likesCount: number | null
    savesCount: number | null
    createdAt: Date | null
    updatedAt: Date | null
    authorUsername: string | null
    authorName: string | null
    authorImage: string | null
    authorIsSupporter: boolean | null
    authorSupporterExpiresAt: Date | null
}

async function selectCollectionDetail(id: string) {
    const [row] = (await db
        .select({
            id: collections.id,
            userId: collections.userId,
            title: collections.title,
            slug: collections.slug,
            description: collections.description,
            coverImage: collections.coverImage,
            items: collections.items,
            itemCount: collections.itemCount,
            isPublic: collections.isPublic,
            viewsCount: collections.viewsCount,
            likesCount: collections.likesCount,
            savesCount: collections.savesCount,
            createdAt: collections.createdAt,
            updatedAt: collections.updatedAt,
            authorUsername: user.username,
            authorName: user.name,
            authorImage: user.image,
            authorIsSupporter: user.isSupporter,
            authorSupporterExpiresAt: user.supporterExpiresAt,
        })
        .from(collections)
        .leftJoin(user, eq(collections.userId, user.id))
        .where(eq(collections.id, id))
        .limit(1)) as CollectionDetailRow[]
    return row ?? null
}

async function selectCollectionDetailBySlug(slug: string) {
    const [row] = (await db
        .select({
            id: collections.id,
            userId: collections.userId,
            title: collections.title,
            slug: collections.slug,
            description: collections.description,
            coverImage: collections.coverImage,
            items: collections.items,
            itemCount: collections.itemCount,
            isPublic: collections.isPublic,
            viewsCount: collections.viewsCount,
            likesCount: collections.likesCount,
            savesCount: collections.savesCount,
            createdAt: collections.createdAt,
            updatedAt: collections.updatedAt,
            authorUsername: user.username,
            authorName: user.name,
            authorImage: user.image,
            authorIsSupporter: user.isSupporter,
            authorSupporterExpiresAt: user.supporterExpiresAt,
        })
        .from(collections)
        .leftJoin(user, eq(collections.userId, user.id))
        .where(eq(collections.slug, slug))
        .limit(1)) as CollectionDetailRow[]
    return row ?? null
}

export async function getCollectionBySlug(
    slug: string,
    viewerId: string | null,
    host: string,
) {
    const row = await selectCollectionDetailBySlug(slug)
    if (!row) throw new ApiError("not_found")
    if (!(row.isPublic ?? true) && row.userId !== viewerId) {
        throw new ApiError("not_found")
    }

    if (!host.includes("localhost") && !host.includes("127.0.0.1")) {
        void db
            .update(collections)
            .set({ viewsCount: sql`${collections.viewsCount} + 1` })
            .where(eq(collections.id, row.id))
            .catch(() => undefined)
    }

    const items = storedItems(row.items)
    const cafeIds = items.map((item) => item.cafeId)
    let cafeRows: Array<{
        id: string
        name: string
        slug: string
        thumbnail: string | null
        cityMunicipality: string
        region: string
        averageRating: number | null
        totalReviews: number | null
    }> = []
    if (cafeIds.length > 0) {
        cafeRows = await db
            .select({
                id: cafes.id,
                name: cafes.name,
                slug: cafes.slug,
                thumbnail: cafes.thumbnail,
                cityMunicipality: cafes.cityMunicipality,
                region: cafes.region,
                averageRating: cafeRatingStats.averageRating,
                totalReviews: cafeRatingStats.totalReviews,
            })
            .from(cafes)
            .leftJoin(cafeRatingStats, eq(cafes.id, cafeRatingStats.cafeId))
            .where(and(inArray(cafes.id, cafeIds), ...publicCafeConditions()))
    }
    const cafesById = new Map(cafeRows.map((cafe) => [cafe.id, cafe]))
    const memberCafes = items
        .map((item) => {
            const cafe = cafesById.get(item.cafeId)
            if (!cafe) return null
            return {
                id: cafe.id,
                name: cafe.name,
                slug: cafe.slug,
                thumbnail: cafe.thumbnail ?? PLACEHOLDER_THUMBNAIL,
                city_municipality: cafe.cityMunicipality,
                cityMunicipality: cafe.cityMunicipality,
                region: cafe.region,
                average_rating: cafe.averageRating,
                averageRating: cafe.averageRating,
                total_reviews: cafe.totalReviews,
                totalReviews: cafe.totalReviews,
                note: item.note ?? null,
            }
        })
        .filter((cafe): cafe is NonNullable<typeof cafe> => cafe !== null)

    let hasLiked = false
    let hasSaved = false
    if (viewerId) {
        const [like] = await db
            .select({ id: collectionLikes.id })
            .from(collectionLikes)
            .where(
                and(
                    eq(collectionLikes.collectionId, row.id),
                    eq(collectionLikes.userId, viewerId),
                ),
            )
            .limit(1)
        hasLiked = Boolean(like)
        const [save] = await db
            .select({ id: collectionSaves.id })
            .from(collectionSaves)
            .where(
                and(
                    eq(collectionSaves.collectionId, row.id),
                    eq(collectionSaves.userId, viewerId),
                ),
            )
            .limit(1)
        hasSaved = Boolean(save)
    }

    const author = authorFromUserRow(
        {
            id: row.userId,
            username: row.authorUsername,
            name: row.authorName,
            image: row.authorImage,
            isSupporter: row.authorIsSupporter,
            supporterExpiresAt: row.authorSupporterExpiresAt,
        },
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
        item_count: row.itemCount ?? items.length,
        itemCount: row.itemCount ?? items.length,
        is_public: row.isPublic ?? true,
        isPublic: row.isPublic ?? true,
        views_count: row.viewsCount ?? 0,
        viewsCount: row.viewsCount ?? 0,
        likes_count: row.likesCount ?? 0,
        likesCount: row.likesCount ?? 0,
        saves_count: row.savesCount ?? 0,
        savesCount: row.savesCount ?? 0,
        created_at: createdAt,
        createdAt,
        updated_at: updatedAt,
        updatedAt,
        author,
        cafes: memberCafes,
        items: memberCafes,
        has_liked: hasLiked,
        hasLiked,
        has_saved: hasSaved,
        hasSaved,
        is_owner: viewerId === row.userId,
        isOwner: viewerId === row.userId,
        user_id: row.userId,
    }
}

export async function getCollectionForEdit(id: string, viewerId: string) {
    if (!isUuid(id)) throw new ApiError("not_found")
    const row = await selectCollectionDetail(id)
    if (!row) throw new ApiError("not_found")
    if (row.userId !== viewerId) {
        throw new ApiError("forbidden", { message: "You do not own this collection." })
    }
    const items = storedItems(row.items)
    const createdAt = iso(row.createdAt) ?? new Date().toISOString()
    const updatedAt = iso(row.updatedAt) ?? createdAt
    return {
        id: row.id,
        user_id: row.userId,
        userId: row.userId,
        title: row.title,
        slug: row.slug,
        description: row.description,
        cover_image: row.coverImage,
        coverImage: row.coverImage,
        items: mapEditItems(items),
        item_count: row.itemCount ?? items.length,
        itemCount: row.itemCount ?? items.length,
        is_public: row.isPublic ?? true,
        isPublic: row.isPublic ?? true,
        views_count: row.viewsCount ?? 0,
        viewsCount: row.viewsCount ?? 0,
        likes_count: row.likesCount ?? 0,
        likesCount: row.likesCount ?? 0,
        saves_count: row.savesCount ?? 0,
        savesCount: row.savesCount ?? 0,
        created_at: createdAt,
        createdAt,
        updated_at: updatedAt,
        updatedAt,
    }
}

export async function updateCollection(
    id: string,
    input: Record<string, unknown>,
    viewerId: string,
) {
    if (!isUuid(id)) throw new ApiError("not_found")
    const [existing] = await db
        .select({
            userId: collections.userId,
            slug: collections.slug,
            title: collections.title,
        })
        .from(collections)
        .where(eq(collections.id, id))
        .limit(1)
    if (!existing) throw new ApiError("not_found")
    if (existing.userId !== viewerId) {
        throw new ApiError("forbidden", { message: "You do not own this collection." })
    }

    const updates: Partial<typeof collections.$inferInsert> = {
        updatedAt: new Date(),
    }
    if (input.title !== undefined) {
        const title = requireNonEmptyString(input.title, "title", { max: 200 })
        updates.title = title
        updates.slug = await ensureUniqueSlug(generateSlug(title, "collection"), id)
    }
    if (input.description !== undefined) {
        const description = optionalString(input.description, "description", { max: 2000 })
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
    if (input.items !== undefined) {
        const items = normalizeItemsInput(input.items)
        updates.items = items
        updates.itemCount = items.length
    }

    await db.update(collections).set(updates).where(eq(collections.id, id))
    return {
        success: true,
        id,
        slug: updates.slug ?? existing.slug,
        title: updates.title ?? existing.title,
    }
}

export async function deleteCollection(id: string, viewerId: string) {
    if (!isUuid(id)) throw new ApiError("not_found")
    const [existing] = await db
        .select({ userId: collections.userId })
        .from(collections)
        .where(eq(collections.id, id))
        .limit(1)
    if (!existing) throw new ApiError("not_found")
    if (existing.userId !== viewerId) {
        throw new ApiError("forbidden", { message: "You do not own this collection." })
    }
    await db.delete(collections).where(eq(collections.id, id))
    return { success: true, deleted: true, id }
}

export async function addCafeToCollection(
    id: string,
    input: Record<string, unknown>,
    viewerId: string,
) {
    if (!isUuid(id)) throw new ApiError("not_found")
    const rawCafeId = input.cafe_id ?? input.cafeId
    if (typeof rawCafeId !== "string" || rawCafeId.trim().length === 0) {
        failValidation("cafe_id", "cafe_id is required.")
    }
    const cafeId = rawCafeId.trim()
    const note = optionalString(input.note, "note", { max: 500 })
    const result = await db.transaction(async (tx) => {
        const [existing] = await tx
            .select({ userId: collections.userId, items: collections.items })
            .from(collections)
            .where(eq(collections.id, id))
            .limit(1)
            .for("update")
        if (!existing) throw new ApiError("not_found")
        if (existing.userId !== viewerId) {
            throw new ApiError("forbidden", { message: "You do not own this collection." })
        }
        const current = storedItems(existing.items)
        if (current.some((item) => item.cafeId === cafeId)) {
            return { alreadyExists: true, itemCount: current.length }
        }
        const nextItem: CollectionItem = { cafeId }
        if (note !== undefined && note !== null) nextItem.note = note
        const next = [...current, nextItem]
        await tx
            .update(collections)
            .set({ items: next, itemCount: next.length, updatedAt: new Date() })
            .where(eq(collections.id, id))
        return { alreadyExists: false, itemCount: next.length }
    })
    return {
        success: true,
        already_exists: result.alreadyExists,
        alreadyExists: result.alreadyExists,
        item_count: result.itemCount,
        itemCount: result.itemCount,
    }
}

export async function removeCafeFromCollection(
    id: string,
    cafeId: string,
    viewerId: string,
) {
    if (!isUuid(id)) throw new ApiError("not_found")
    const result = await db.transaction(async (tx) => {
        const [existing] = await tx
            .select({ userId: collections.userId, items: collections.items })
            .from(collections)
            .where(eq(collections.id, id))
            .limit(1)
            .for("update")
        if (!existing) throw new ApiError("not_found")
        if (existing.userId !== viewerId) {
            throw new ApiError("forbidden", { message: "You do not own this collection." })
        }
        const current = storedItems(existing.items)
        const next = current.filter((item) => item.cafeId !== cafeId)
        await tx
            .update(collections)
            .set({ items: next, itemCount: next.length, updatedAt: new Date() })
            .where(eq(collections.id, id))
        return { itemCount: next.length }
    })
    return {
        success: true,
        item_count: result.itemCount,
        itemCount: result.itemCount,
    }
}

export async function toggleLikeCollection(id: string, viewerId: string) {
    if (!isUuid(id)) throw new ApiError("not_found")
    const result = await db.transaction(async (tx) => {
        const [existing] = await tx
            .select({ id: collections.id })
            .from(collections)
            .where(eq(collections.id, id))
            .limit(1)
            .for("update")
        if (!existing) throw new ApiError("not_found")
        const [like] = await tx
            .select({ id: collectionLikes.id })
            .from(collectionLikes)
            .where(
                and(
                    eq(collectionLikes.collectionId, id),
                    eq(collectionLikes.userId, viewerId),
                ),
            )
            .limit(1)
        if (like) {
            await tx.delete(collectionLikes).where(eq(collectionLikes.id, like.id))
        } else {
            await tx.insert(collectionLikes).values({ collectionId: id, userId: viewerId })
        }
        const [counter] = await tx
            .select({ count: sql<number>`count(*)::int` })
            .from(collectionLikes)
            .where(eq(collectionLikes.collectionId, id))
        return { liked: !like, likesCount: Number(counter?.count ?? 0) }
    })
    return {
        success: true,
        liked: result.liked,
        likes_count: result.likesCount,
        likesCount: result.likesCount,
    }
}

export async function toggleSaveCollection(id: string, viewerId: string) {
    if (!isUuid(id)) throw new ApiError("not_found")
    const result = await db.transaction(async (tx) => {
        const [existing] = await tx
            .select({ id: collections.id })
            .from(collections)
            .where(eq(collections.id, id))
            .limit(1)
            .for("update")
        if (!existing) throw new ApiError("not_found")
        const [save] = await tx
            .select({ id: collectionSaves.id })
            .from(collectionSaves)
            .where(
                and(
                    eq(collectionSaves.collectionId, id),
                    eq(collectionSaves.userId, viewerId),
                ),
            )
            .limit(1)
        if (save) {
            await tx.delete(collectionSaves).where(eq(collectionSaves.id, save.id))
        } else {
            await tx.insert(collectionSaves).values({ collectionId: id, userId: viewerId })
        }
        const [counter] = await tx
            .select({ count: sql<number>`count(*)::int` })
            .from(collectionSaves)
            .where(eq(collectionSaves.collectionId, id))
        const savesCount = Number(counter?.count ?? 0)
        await tx
            .update(collections)
            .set({ savesCount })
            .where(eq(collections.id, id))
        return { saved: !save, savesCount }
    })
    return {
        success: true,
        saved: result.saved,
        saves_count: result.savesCount,
        savesCount: result.savesCount,
    }
}

export async function listUserCollections(
    viewerId: string,
    query: Record<string, unknown>,
) {
    const parsed = parseListQuery(query, COLLECTION_PUBLIC_LIST)
    const sortColumn = collectionSortColumn(parsed.sort)
    const conditions = [eq(collections.userId, viewerId)]
    if (parsed.cursor) {
        conditions.push(
            keysetAfter(sortColumn as never, collections.id as never, parsed.cursor) as never,
        )
    }
    const rows = (await db
        .select(PUBLIC_COLLECTION_COLUMNS)
        .from(collections)
        .leftJoin(user, eq(collections.userId, user.id))
        .where(and(...conditions))
        .orderBy(
            ...(keysetOrderBy(
                sortColumn as never,
                collections.id as never,
                parsed.direction,
            ) as unknown as [never, never]),
        )
        .limit(parsed.limit + 1)) as CollectionListRow[]
    const page = buildPage(rows, parsed.limit, (row) => ({
        sort: parsed.sort,
        direction: parsed.direction,
        value: collectionSortValue(parsed.sort, row),
        id: row.id,
    }))
    return { data: page.data.map(mapCollectionListItem), page: page.page }
}

type SavedCollectionRow = CollectionListRow & { savedAt: Date | null }

export async function listSavedCollections(
    viewerId: string,
    query: Record<string, unknown>,
) {
    const parsed = parseListQuery(query, SAVED_COLLECTION_LIST)
    const sortColumn =
        parsed.sort === "popular"
            ? collections.likesCount
            : parsed.sort === "title"
              ? collections.title
              : collectionSaves.createdAt
    const conditions = [eq(collectionSaves.userId, viewerId)]
    if (parsed.cursor) {
        conditions.push(
            keysetAfter(sortColumn as never, collections.id as never, parsed.cursor) as never,
        )
    }
    const rows = (await db
        .select({ ...PUBLIC_COLLECTION_COLUMNS, savedAt: collectionSaves.createdAt })
        .from(collectionSaves)
        .innerJoin(collections, eq(collectionSaves.collectionId, collections.id))
        .leftJoin(user, eq(collections.userId, user.id))
        .where(and(...conditions))
        .orderBy(
            ...(keysetOrderBy(
                sortColumn as never,
                collections.id as never,
                parsed.direction,
            ) as unknown as [never, never]),
        )
        .limit(parsed.limit + 1)) as SavedCollectionRow[]
    const page = buildPage(rows, parsed.limit, (row) => ({
        sort: parsed.sort,
        direction: parsed.direction,
        value:
            parsed.sort === "popular"
                ? row.likesCount ?? 0
                : parsed.sort === "title"
                  ? row.title
                  : iso(row.savedAt) ?? "",
        id: row.id,
    }))
    return {
        data: page.data.map((row) => ({
            ...mapCollectionListItem(row),
            saved_at: iso(row.savedAt),
            savedAt: iso(row.savedAt),
        })),
        page: page.page,
    }
}

