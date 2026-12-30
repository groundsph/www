import { sql, type SQL } from "drizzle-orm"
import { withPlatformDatabase } from "../platform/database"
import { excludeTestCafeReferences, publicCafeConditions } from "../tools/filters"
import { getCafeMenuItemIds, searchMenuItemIds } from "../tools/queries"
import { siteUrl, toNullablePlainText, toPlainText } from "../tools/text"
import { DEFAULT_SITE_BASE } from "../tools/plugin"
import { cafeRefs, type PersistedToolCall } from "./tool-events"

export const MAX_CONTENT_CARDS = 10

export interface ChatMenuItemCardEvent {
    id: string
    name: string
    category: string
    price: number
    description: string | null
    imageUrl: string | null
    isSignature: boolean
    cafe: { id: string; slug: string; name: string; city: string }
    url: string
}

export interface ChatEventCardEvent {
    id: string
    title: string
    description: string | null
    imageUrl: string | null
    startDate: string
    endDate: string | null
    locationName: string | null
    city: string | null
    province: string | null
    cafeSlug: string | null
    cafeName: string | null
    ticketLink: string | null
    url: string | null
}

export interface ChatPostCardEvent {
    id: string
    slug: string
    title: string
    excerpt: string | null
    coverImageUrl: string | null
    category: string | null
    publishedAt: string | null
    url: string
}

export interface CardLookupContext {
    databaseUrl: string | undefined
    siteBase?: string
}

async function rows<T>(databaseUrl: string | undefined, query: SQL): Promise<T[]> {
    return withPlatformDatabase(databaseUrl, async (db) => {
        const result = await db.execute(query)
        return (result as unknown as { rows?: T[] }).rows ?? []
    })
}

function asRecord(value: unknown): Record<string, unknown> | null {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null
    return value as Record<string, unknown>
}

function list(values: string[]): SQL {
    return sql.join(
        values.map((value) => sql`${value}`),
        sql`, `,
    )
}

function inRequestedOrder<T>(
    keys: string[],
    found: T[],
    keyOf: (row: T) => string,
): T[] {
    const byKey = new Map(found.map((row) => [keyOf(row), row]))
    return keys.flatMap((key) => {
        const row = byKey.get(key)
        return row ? [row] : []
    })
}

function isoDate(value: Date | string | null): string | null {
    return value === null ? null : new Date(value).toISOString()
}

function safeHttpUrl(value: unknown): string | null {
    return typeof value === "string" && /^https?:\/\//i.test(value) ? value : null
}

/** Full card fields for public cafes by slug; non-public and test cafes are omitted. */
export async function loadCafeDetailsBySlug(
    slugs: string[],
    context: CardLookupContext,
): Promise<Map<string, Record<string, unknown>>> {
    const wanted = [...new Set(slugs.filter((slug) => typeof slug === "string" && slug.length > 0))]
    if (wanted.length === 0) return new Map()
    const found = await rows<Record<string, unknown> & { slug: string }>(
        context.databaseUrl,
        sql`
            SELECT cafes.id,
                   cafes.slug,
                   cafes.name,
                   cafes.thumbnail,
                   cafes.city_municipality AS city,
                   cafes.province,
                   cafes.region,
                   cafes.lat::float8 AS lat,
                   cafes.lng::float8 AS lng,
                   cafes.price_level AS price,
                   round(cafe_rating_stats.average_rating::numeric, 1)::float8 AS rating,
                   coalesce(cafe_rating_stats.total_reviews, 0)::int AS reviews,
                   cafes.has_wifi AS "hasWifi",
                   cafes.has_sockets AS "hasSockets",
                   cafes.is_work_friendly AS "isWorkFriendly",
                   cafes.is_pet_friendly AS "isPetFriendly",
                   cafes.serves_food AS "servesFood",
                   cafes.has_outdoor_seating AS "hasOutdoorSeating",
                   cafes.is_halal_certified AS "isHalalCertified"
            FROM cafes
            LEFT JOIN cafe_rating_stats ON cafe_rating_stats.cafe_id = cafes.id
            WHERE ${sql.join(publicCafeConditions(), sql` AND `)}
              AND cafes.slug IN (${list(wanted)})
        `,
    )
    return new Map(found.map((cafe) => [cafe.slug, cafe]))
}

/** Every cafe any lookup returned, keyed by slug, in the shape `toCard` reads. */
export async function loadCafeDetails(
    records: PersistedToolCall[],
    context: CardLookupContext,
): Promise<Map<string, Record<string, unknown>>> {
    return loadCafeDetailsBySlug(cafeRefs(records), context)
}

async function menuItemIds(
    record: PersistedToolCall,
    databaseUrl: string | undefined,
): Promise<string[]> {
    const params = asRecord(record.params) ?? {}
    if (record.toolName === "compare_menu_items") {
        const items = asRecord(record.result)?.items
        if (!Array.isArray(items)) return []
        return items
            .map((entry) => asRecord(entry)?.id)
            .filter((id): id is string => typeof id === "string" && id.length > 0)
    }
    if (record.toolName === "search_menu_items") {
        if (!Array.isArray(record.result) || record.result.length === 0) return []
        if (typeof params.query !== "string" || params.query.length === 0) return []
        return searchMenuItemIds({
            databaseUrl,
            q: params.query,
            limit: typeof params.limit === "number" ? params.limit : 10,
        })
    }
    if (record.toolName === "get_cafe_menu") {
        const items = asRecord(record.result)?.items
        if (!Array.isArray(items) || items.length === 0) return []
        if (typeof params.slug !== "string" || params.slug.length === 0) return []
        return getCafeMenuItemIds({
            databaseUrl,
            slug: params.slug,
            category: typeof params.category === "string" ? params.category : undefined,
            limit: 50,
        })
    }
    return []
}

export async function loadMenuItemCards(
    records: PersistedToolCall[],
    context: CardLookupContext,
): Promise<ChatMenuItemCardEvent[]> {
    const lists = await Promise.all(
        records
            .filter((record) => !record.error)
            .map((record) => menuItemIds(record, context.databaseUrl)),
    )
    const wanted = [...new Set(lists.flat())].slice(0, MAX_CONTENT_CARDS)
    if (wanted.length === 0) return []
    const found = await rows<{
        id: string
        name: string
        category: string
        price: number | string
        description: string | null
        image_url: string | null
        is_signature: boolean | null
        cafe_id: string
        cafe_slug: string
        cafe_name: string
        city: string
    }>(
        context.databaseUrl,
        sql`
            SELECT cafe_menu_items.id,
                   cafe_menu_items.name,
                   cafe_menu_items.category,
                   cafe_menu_items.price,
                   cafe_menu_items.description,
                   cafe_menu_items.image_url,
                   cafe_menu_items.is_signature,
                   cafes.id AS cafe_id,
                   cafes.slug AS cafe_slug,
                   cafes.name AS cafe_name,
                   cafes.city_municipality AS city
            FROM cafe_menu_items
            JOIN cafes ON cafes.id = cafe_menu_items.cafe_id
            WHERE ${sql.join(publicCafeConditions(), sql` AND `)}
              AND cafe_menu_items.is_available = true
              AND cafe_menu_items.id IN (${list(wanted)})
        `,
    )
    const siteBase = context.siteBase ?? DEFAULT_SITE_BASE
    return inRequestedOrder(wanted, found, (row) => row.id).map((row) => ({
        id: row.id,
        name: toPlainText(row.name, 80),
        category: toPlainText(row.category, 40),
        price: Number(row.price),
        description: toNullablePlainText(row.description, 160),
        imageUrl: row.image_url,
        isSignature: row.is_signature ?? false,
        cafe: {
            id: row.cafe_id,
            slug: row.cafe_slug,
            name: toPlainText(row.cafe_name, 80),
            city: toPlainText(row.city, 60),
        },
        url: siteUrl(siteBase, `/cafes/${encodeURIComponent(row.cafe_slug)}/menu`),
    }))
}

function resultKeys(
    records: PersistedToolCall[],
    toolName: string,
    key: "id" | "slug",
): string[] {
    const keys = records
        .filter(
            (record) =>
                !record.error &&
                record.toolName === toolName &&
                Array.isArray(record.result),
        )
        .flatMap((record) => record.result as Array<Record<string, unknown>>)
        .map((entry) => asRecord(entry)?.[key])
        .filter((value): value is string => typeof value === "string" && value.length > 0)
    return [...new Set(keys)].slice(0, MAX_CONTENT_CARDS)
}

export async function loadEventCards(
    records: PersistedToolCall[],
    context: CardLookupContext,
): Promise<ChatEventCardEvent[]> {
    const wanted = resultKeys(records, "get_upcoming_events", "id")
    if (wanted.length === 0) return []
    const found = await rows<{
        id: string
        title: string
        description: string | null
        image_url: string | null
        start_date: Date | string
        end_date: Date | string | null
        location_name: string | null
        city: string | null
        province: string | null
        ticket_link: string | null
        cafe_slug: string | null
        cafe_name: string | null
    }>(
        context.databaseUrl,
        sql`
            SELECT events.id,
                   events.title,
                   events.description,
                   events.image_url,
                   events.start_date,
                   events.end_date,
                   events.location_name,
                   events.city,
                   events.province,
                   events.ticket_link,
                   cafes.slug AS cafe_slug,
                   cafes.name AS cafe_name
            FROM events
            LEFT JOIN cafes ON cafes.id = events.cafe_id
                AND ${sql.join(publicCafeConditions(), sql` AND `)}
            WHERE events.status = 'published'
              AND events.id IN (${list(wanted)})
        `,
    )
    const siteBase = context.siteBase ?? DEFAULT_SITE_BASE
    return inRequestedOrder(wanted, found, (row) => row.id).map((row) => {
        const ticketLink = safeHttpUrl(row.ticket_link)
        return {
            id: row.id,
            title: toPlainText(row.title, 120),
            description: toNullablePlainText(row.description, 200),
            imageUrl: row.image_url,
            startDate: new Date(row.start_date).toISOString(),
            endDate: isoDate(row.end_date),
            locationName: toNullablePlainText(row.location_name, 120),
            city: toNullablePlainText(row.city, 60),
            province: toNullablePlainText(row.province, 60),
            cafeSlug: row.cafe_slug,
            cafeName: row.cafe_name ? toPlainText(row.cafe_name, 80) : null,
            ticketLink,
            url: row.cafe_slug
                ? siteUrl(siteBase, `/cafes/${encodeURIComponent(row.cafe_slug)}`)
                : ticketLink,
        }
    })
}

export async function loadPostCards(
    records: PersistedToolCall[],
    context: CardLookupContext,
): Promise<ChatPostCardEvent[]> {
    const wanted = resultKeys(records, "search_blog_posts", "slug")
    if (wanted.length === 0) return []
    const found = await rows<{
        id: string
        slug: string
        title: string
        excerpt: string | null
        content: string
        cover_image: string | null
        category: string | null
        published_at: Date | string | null
    }>(
        context.databaseUrl,
        sql`
            SELECT blog_posts.id,
                   blog_posts.slug,
                   blog_posts.title,
                   blog_posts.excerpt,
                   blog_posts.content,
                   blog_posts.cover_image,
                   blog_posts.category,
                   blog_posts.published_at
            FROM blog_posts
            WHERE blog_posts.status = 'published'
              AND ${excludeTestCafeReferences("blog_posts.cafe_id")}
              AND blog_posts.slug IN (${list(wanted)})
        `,
    )
    const siteBase = context.siteBase ?? DEFAULT_SITE_BASE
    return inRequestedOrder(wanted, found, (row) => row.slug).map((row) => ({
        id: row.id,
        slug: row.slug,
        title: toPlainText(row.title, 100),
        excerpt:
            toNullablePlainText(row.excerpt, 160) ??
            toNullablePlainText(row.content, 160),
        coverImageUrl: row.cover_image,
        category: row.category,
        publishedAt: isoDate(row.published_at),
        url: siteUrl(siteBase, `/blog/${encodeURIComponent(row.slug)}`),
    }))
}
