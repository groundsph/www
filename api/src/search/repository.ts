import { and, asc, db, eq, isNull, or, sql, type SQL, type SQLWrapper } from "@/db"
import {
    blogPosts,
    cafeCrawls,
    cafeMenuItems,
    cafes,
    collections,
    events,
    user,
} from "@/db/schema"
import { excludeTestCafeReferences, publicCafeConditions } from "@/utils/filters"
import { failValidation } from "../query"
import { isActiveSupporterRow } from "../supporters"

export type SearchPrefix = "@" | "#" | null

export interface ParsedSearchQuery {
    raw: string
    prefix: SearchPrefix
    term: string
}

export interface CafeSearchRow {
    id: string
    name: string
    slug: string
    address_display: string
    thumbnail: string | null
    city_municipality: string
    province: string
    region: string
}

export interface UserSearchRow {
    id: string
    username: string
    display_name: string
    avatar_url: string | null
    bio: string | null
    is_supporter: boolean
}

export interface BlogSearchRow {
    id: string
    title: string
    slug: string
    excerpt: string | null
    cover_image: string | null
    published_at: string | null
}

export interface CrawlSearchRow {
    id: string
    title: string
    slug: string
    description: string | null
    cover_image: string | null
}

export interface CollectionSearchRow {
    id: string
    title: string
    slug: string
    description: string | null
    cover_image: string | null
}

export interface EventSearchRow {
    id: string
    title: string
    description: string | null
    location_name: string | null
    start_date: string
}

export interface MenuItemSearchRow {
    id: string
    cafe_id: string
    cafe_name: string
    cafe_slug: string
    name: string
    category: string
    price: number
    description: string | null
    is_available: boolean
    is_food: boolean
    is_hot: boolean
    is_cold: boolean
    is_vegan: boolean
    is_vegetarian: boolean
    size_options: Array<{ label: string; price: number }> | null
    image_url: string | null
}

export interface UnifiedSearchResult {
    query: string
    prefix: SearchPrefix
    cafes: CafeSearchRow[]
    users: UserSearchRow[]
    blogs: BlogSearchRow[]
    crawls: CrawlSearchRow[]
    collections: CollectionSearchRow[]
    events: EventSearchRow[]
    menu_items: MenuItemSearchRow[]
}

export interface CommunitySearchResult {
    blogs: BlogSearchRow[]
    crawls: CrawlSearchRow[]
    collections: CollectionSearchRow[]
    events: EventSearchRow[]
}

const MIN_TERM_LENGTH = 2
const UNIFIED_DEFAULT_LIMIT = 4
const UNIFIED_MAX_LIMIT = 20
const CAFE_DEFAULT_LIMIT = 10
const CAFE_MAX_LIMIT = 50
const USER_DEFAULT_LIMIT = 20
const USER_MAX_LIMIT = 100
const MENU_ITEM_DEFAULT_LIMIT = 10
const MENU_ITEM_MAX_LIMIT = 50
const COMMUNITY_DEFAULT_LIMIT = 6
const COMMUNITY_MAX_LIMIT = 50

/** Escape LIKE wildcards so a query is matched as literal text. */
export function escapeLikePattern(value: string): string {
    return value.replace(/[\\%_]/g, "\\$&")
}

function contains(column: SQLWrapper, term: string): SQL {
    const pattern = `%${escapeLikePattern(term)}%`
    return sql`${column} ILIKE ${pattern} ESCAPE '\\'`
}

function iso(value: Date | string | null | undefined): string | null {
    if (value === null || value === undefined) return null
    if (value instanceof Date) return value.toISOString()
    const parsed = new Date(value)
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}

function rawQueryValue(query: Record<string, unknown>): string {
    for (const key of ["q", "query"]) {
        const value = query[key]
        if (typeof value === "string") return value
    }
    return ""
}

export function parseSearchQuery(query: Record<string, unknown>): ParsedSearchQuery {
    const raw = rawQueryValue(query).trim()
    if (raw.startsWith("@")) {
        return { raw, prefix: "@", term: raw.slice(1).trim() }
    }
    if (raw.startsWith("#")) {
        return { raw, prefix: "#", term: raw.slice(1).trim() }
    }
    return { raw, prefix: null, term: raw }
}

export function parseSearchLimit(
    value: unknown,
    fallback: number,
    max: number,
): number {
    if (value === undefined || value === null || value === "") return fallback
    let parsed: number
    if (typeof value === "number") {
        parsed = value
    } else if (typeof value === "string" && /^\d+$/.test(value.trim())) {
        parsed = Number(value.trim())
    } else {
        failValidation("limit", "Limit must be an integer.")
    }
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) {
        failValidation("limit", `Limit must be an integer between 1 and ${max}.`)
    }
    return parsed
}

function searchable(term: string): boolean {
    return term.length >= MIN_TERM_LENGTH
}

async function findCafes(term: string, limit: number): Promise<CafeSearchRow[]> {
    const rows = await db
        .select({
            id: cafes.id,
            name: cafes.name,
            slug: cafes.slug,
            addressDisplay: cafes.addressDisplay,
            thumbnail: cafes.thumbnail,
            cityMunicipality: cafes.cityMunicipality,
            province: cafes.province,
            region: cafes.region,
        })
        .from(cafes)
        .where(
            and(
                ...publicCafeConditions(),
                or(
                    contains(cafes.name, term),
                    contains(cafes.addressDisplay, term),
                ),
            ),
        )
        .orderBy(asc(cafes.name), asc(cafes.id))
        .limit(limit)

    return rows.map((row) => ({
        id: row.id,
        name: row.name,
        slug: row.slug,
        address_display: row.addressDisplay,
        thumbnail: row.thumbnail,
        city_municipality: row.cityMunicipality,
        province: row.province,
        region: row.region,
    }))
}

async function findUsers(term: string, limit: number): Promise<UserSearchRow[]> {
    const rows = await db
        .select({
            id: user.id,
            username: user.username,
            name: user.name,
            image: user.image,
            bio: user.bio,
            isSupporter: user.isSupporter,
            supporterExpiresAt: user.supporterExpiresAt,
        })
        .from(user)
        .where(
            and(
                or(
                    contains(user.username, term),
                    contains(user.name, term),
                ),
                or(isNull(user.isPrivate), eq(user.isPrivate, false)),
                isNull(user.deletedAt),
            ),
        )
        .orderBy(asc(user.name), asc(user.id))
        .limit(limit)

    const now = new Date()
    return rows.map((row) => ({
        id: row.id,
        username: row.username ?? "",
        display_name: row.name,
        avatar_url: row.image,
        bio: row.bio,
        is_supporter: isActiveSupporterRow(row, now),
    }))
}

async function findBlogs(term: string, limit: number): Promise<BlogSearchRow[]> {
    const rows = await db
        .select({
            id: blogPosts.id,
            title: blogPosts.title,
            slug: blogPosts.slug,
            excerpt: blogPosts.excerpt,
            coverImage: blogPosts.coverImage,
            publishedAt: blogPosts.publishedAt,
        })
        .from(blogPosts)
        .where(
            and(
                eq(blogPosts.status, "published"),
                excludeTestCafeReferences(blogPosts.cafeId),
                or(
                    contains(blogPosts.title, term),
                    contains(blogPosts.excerpt, term),
                    contains(blogPosts.content, term),
                ),
            ),
        )
        .orderBy(sql`${blogPosts.publishedAt} desc nulls last`, asc(blogPosts.id))
        .limit(limit)

    return rows.map((row) => ({
        id: row.id,
        title: row.title,
        slug: row.slug,
        excerpt: row.excerpt,
        cover_image: row.coverImage,
        published_at: iso(row.publishedAt),
    }))
}

async function findCrawls(term: string, limit: number): Promise<CrawlSearchRow[]> {
    const rows = await db
        .select({
            id: cafeCrawls.id,
            title: cafeCrawls.title,
            slug: cafeCrawls.slug,
            description: cafeCrawls.description,
            coverImage: cafeCrawls.coverImage,
        })
        .from(cafeCrawls)
        .where(
            and(
                eq(cafeCrawls.status, "published"),
                eq(cafeCrawls.isPublic, true),
                or(
                    contains(cafeCrawls.title, term),
                    contains(cafeCrawls.description, term),
                ),
            ),
        )
        .orderBy(asc(cafeCrawls.title), asc(cafeCrawls.id))
        .limit(limit)

    return rows.map((row) => ({
        id: row.id,
        title: row.title,
        slug: row.slug,
        description: row.description,
        cover_image: row.coverImage,
    }))
}

async function findCollections(
    term: string,
    limit: number,
): Promise<CollectionSearchRow[]> {
    const rows = await db
        .select({
            id: collections.id,
            title: collections.title,
            slug: collections.slug,
            description: collections.description,
            coverImage: collections.coverImage,
        })
        .from(collections)
        .where(
            and(
                eq(collections.isPublic, true),
                or(
                    contains(collections.title, term),
                    contains(collections.description, term),
                ),
            ),
        )
        .orderBy(asc(collections.title), asc(collections.id))
        .limit(limit)

    return rows.map((row) => ({
        id: row.id,
        title: row.title,
        slug: row.slug,
        description: row.description,
        cover_image: row.coverImage,
    }))
}

async function findEvents(term: string, limit: number): Promise<EventSearchRow[]> {
    const rows = await db
        .select({
            id: events.id,
            title: events.title,
            description: events.description,
            locationName: events.locationName,
            startDate: events.startDate,
        })
        .from(events)
        .where(
            and(
                eq(events.status, "published"),
                excludeTestCafeReferences(events.cafeId),
                or(
                    contains(events.title, term),
                    contains(events.description, term),
                    contains(events.locationName, term),
                ),
            ),
        )
        .orderBy(asc(events.startDate), asc(events.id))
        .limit(limit)

    return rows.map((row) => ({
        id: row.id,
        title: row.title,
        description: row.description,
        location_name: row.locationName,
        start_date: row.startDate.toISOString(),
    }))
}

async function findMenuItems(
    term: string,
    limit: number,
): Promise<MenuItemSearchRow[]> {
    const rows = await db
        .select({
            id: cafeMenuItems.id,
            cafeId: cafeMenuItems.cafeId,
            cafeName: cafes.name,
            cafeSlug: cafes.slug,
            name: cafeMenuItems.name,
            category: cafeMenuItems.category,
            price: cafeMenuItems.price,
            description: cafeMenuItems.description,
            isAvailable: cafeMenuItems.isAvailable,
            isFood: cafeMenuItems.isFood,
            isHot: cafeMenuItems.isHot,
            isCold: cafeMenuItems.isCold,
            isVegan: cafeMenuItems.isVegan,
            isVegetarian: cafeMenuItems.isVegetarian,
            sizeOptions: cafeMenuItems.sizeOptions,
            imageUrl: cafeMenuItems.imageUrl,
        })
        .from(cafeMenuItems)
        .innerJoin(cafes, eq(cafeMenuItems.cafeId, cafes.id))
        .where(
            and(
                ...publicCafeConditions(),
                eq(cafeMenuItems.isAvailable, true),
                contains(cafeMenuItems.name, term),
            ),
        )
        .orderBy(asc(cafeMenuItems.price), asc(cafeMenuItems.id))
        .limit(limit)

    return rows.map((row) => ({
        id: row.id,
        cafe_id: row.cafeId,
        cafe_name: row.cafeName,
        cafe_slug: row.cafeSlug,
        name: row.name,
        category: row.category,
        price: Number(row.price),
        description: row.description,
        is_available: row.isAvailable ?? true,
        is_food: row.isFood ?? false,
        is_hot: row.isHot ?? false,
        is_cold: row.isCold ?? false,
        is_vegan: row.isVegan ?? false,
        is_vegetarian: row.isVegetarian ?? false,
        size_options: row.sizeOptions ?? null,
        image_url: row.imageUrl,
    }))
}

export async function unifiedSearch(
    query: Record<string, unknown>,
): Promise<UnifiedSearchResult> {
    const parsed = parseSearchQuery(query)
    const limit = parseSearchLimit(
        query.limit,
        UNIFIED_DEFAULT_LIMIT,
        UNIFIED_MAX_LIMIT,
    )
    const result: UnifiedSearchResult = {
        query: parsed.raw,
        prefix: parsed.prefix,
        cafes: [],
        users: [],
        blogs: [],
        crawls: [],
        collections: [],
        events: [],
        menu_items: [],
    }
    if (!searchable(parsed.term)) return result

    if (parsed.prefix === "@") {
        result.users = await findUsers(parsed.term, limit)
        return result
    }
    if (parsed.prefix === "#") {
        result.menu_items = await findMenuItems(parsed.term, limit)
        return result
    }

    const [cafes, users, blogs, crawls, collections, events, menuItems] =
        await Promise.all([
            findCafes(parsed.term, limit),
            findUsers(parsed.term, limit),
            findBlogs(parsed.term, limit),
            findCrawls(parsed.term, limit),
            findCollections(parsed.term, limit),
            findEvents(parsed.term, limit),
            findMenuItems(parsed.term, limit),
        ])

    result.cafes = cafes
    result.users = users
    result.blogs = blogs
    result.crawls = crawls
    result.collections = collections
    result.events = events
    result.menu_items = menuItems
    return result
}

export async function searchCafes(
    query: Record<string, unknown>,
): Promise<CafeSearchRow[]> {
    const term = rawQueryValue(query).trim()
    const limit = parseSearchLimit(query.limit, CAFE_DEFAULT_LIMIT, CAFE_MAX_LIMIT)
    if (!searchable(term)) return []
    return findCafes(term, limit)
}

export async function searchUsers(
    query: Record<string, unknown>,
): Promise<UserSearchRow[]> {
    const term = rawQueryValue(query).trim()
    const limit = parseSearchLimit(query.limit, USER_DEFAULT_LIMIT, USER_MAX_LIMIT)
    if (!searchable(term)) return []
    return findUsers(term, limit)
}

export async function searchMenuItems(
    query: Record<string, unknown>,
): Promise<MenuItemSearchRow[]> {
    const term = rawQueryValue(query).trim()
    const limit = parseSearchLimit(
        query.limit,
        MENU_ITEM_DEFAULT_LIMIT,
        MENU_ITEM_MAX_LIMIT,
    )
    if (!searchable(term)) return []
    return findMenuItems(term, limit)
}

export async function searchCommunity(
    query: Record<string, unknown>,
): Promise<CommunitySearchResult> {
    const term = rawQueryValue(query).trim()
    const limit = parseSearchLimit(
        query.limit,
        COMMUNITY_DEFAULT_LIMIT,
        COMMUNITY_MAX_LIMIT,
    )
    if (!searchable(term)) {
        return { blogs: [], crawls: [], collections: [], events: [] }
    }
    const [blogs, crawls, collections, events] = await Promise.all([
        findBlogs(term, limit),
        findCrawls(term, limit),
        findCollections(term, limit),
        findEvents(term, limit),
    ])
    return { blogs, crawls, collections, events }
}
