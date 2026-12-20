import { afterAll, afterEach, describe, expect, setDefaultTimeout, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { Client } from "pg"
import { localDatabaseUrl } from "../../__tests__/support"

setDefaultTimeout(30_000)

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

function safeDatabaseUrl(raw: string | null): string | null {
    if (!raw) return null
    try {
        const database = decodeURIComponent(new URL(raw).pathname.replace(/^\//, ""))
        // Never run fixtures against the live production database.
        if (database === "groundsph" || !database) return null
    } catch {
        return null
    }
    return raw
}

async function reachable(raw: string | null): Promise<string | null> {
    const candidate = safeDatabaseUrl(raw)
    if (!candidate) return null
    const client = new Client({ connectionString: candidate, connectionTimeoutMillis: 2000 })
    try {
        await client.connect()
        await client.query("SELECT id, username, is_private, deleted_at FROM \"user\" LIMIT 0")
        await client.query("SELECT id FROM blog_posts LIMIT 0")
        await client.query("SELECT id FROM cafe_crawls LIMIT 0")
        await client.query("SELECT id FROM collections LIMIT 0")
        await client.query("SELECT id FROM events LIMIT 0")
        await client.query("SELECT id FROM cafe_menu_items LIMIT 0")
        await client.query("SELECT bucket_key FROM rate_limit_buckets LIMIT 0")
        return candidate
    } catch {
        return null
    } finally {
        await client.end().catch(() => {})
    }
}

const databaseUrl = await reachable(localDatabaseUrl())
if (databaseUrl) process.env.DATABASE_URL = databaseUrl

const { createApp } = await import("../../app")
const { SEARCH_RATE_LIMIT } = await import("../index")

const client = databaseUrl === null ? null : new Client({ connectionString: databaseUrl })
if (client) await client.connect()

const createdUserIds: string[] = []
const createdCafeIds: string[] = []
const createdMenuItemIds: string[] = []
const createdBlogIds: string[] = []
const createdCrawlIds: string[] = []
const createdCollectionIds: string[] = []
const createdEventIds: string[] = []
const touchedRateLimitSubjects = new Set<string>()

afterEach(async () => {
    if (!client) return
    const userIds = createdUserIds.splice(0)
    const cafeIds = createdCafeIds.splice(0)
    const menuItemIds = createdMenuItemIds.splice(0)
    const blogIds = createdBlogIds.splice(0)
    const crawlIds = createdCrawlIds.splice(0)
    const collectionIds = createdCollectionIds.splice(0)
    const eventIds = createdEventIds.splice(0)
    const subjects = [...touchedRateLimitSubjects]
    touchedRateLimitSubjects.clear()

    if (eventIds.length > 0) {
        await client.query("DELETE FROM events WHERE id = ANY($1::uuid[])", [eventIds])
    }
    if (blogIds.length > 0) {
        await client.query("DELETE FROM blog_posts WHERE id = ANY($1::uuid[])", [blogIds])
    }
    if (collectionIds.length > 0) {
        await client.query("DELETE FROM collections WHERE id = ANY($1::uuid[])", [collectionIds])
    }
    if (crawlIds.length > 0) {
        await client.query("DELETE FROM cafe_crawls WHERE id = ANY($1::uuid[])", [crawlIds])
    }
    if (menuItemIds.length > 0) {
        await client.query("DELETE FROM cafe_menu_items WHERE id = ANY($1::uuid[])", [menuItemIds])
    }
    if (cafeIds.length > 0) {
        await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [cafeIds])
    }
    if (userIds.length > 0) {
        await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [userIds])
    }
    if (subjects.length > 0) {
        await client.query(
            "DELETE FROM rate_limit_buckets WHERE scope = $1 AND subject_id = ANY($2::text[])",
            [SEARCH_RATE_LIMIT.scope, subjects],
        )
    }
})

afterAll(async () => {
    await client?.end().catch(() => {})
})

let ipCounter = 10
function nextIp(): string {
    ipCounter += 1
    const octet = (ipCounter % 200) + 20
    const ip = `198.51.100.${octet}`
    touchedRateLimitSubjects.add(ip)
    return ip
}

function makeApp() {
    return createApp({
        allowedOrigins: ["https://grounds.ph"],
        identity: {
            resolveSession: async (request: Request) => {
                const cookie = request.headers.get("cookie") ?? ""
                const match = cookie.match(/better-auth\.session_token=token-([^;]+)/)
                const userId = match?.[1]
                if (!userId) return null
                return {
                    id: `session-${userId}`,
                    userId,
                    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                    user: {
                        id: userId,
                        email: `${userId}@example.com`,
                        name: "Test Viewer",
                        image: null,
                    },
                }
            },
        },
    })
}

async function request(
    app: ReturnType<typeof createApp>,
    pathname: string,
    options: { ip?: string; userId?: string } = {},
) {
    const headers = new Headers()
    if (options.ip) headers.set("cf-connecting-ip", options.ip)
    if (options.userId) headers.set("cookie", `better-auth.session_token=token-${options.userId}`)
    const response = await app.handle(new Request(`http://localhost${pathname}`, { headers }))
    const text = await response.text()
    let body: any = null
    try {
        body = text ? JSON.parse(text) : null
    } catch {
        body = text
    }
    return { response, body }
}

function token(prefix: string): string {
    return `${prefix}${randomUUID().replace(/-/g, "").slice(0, 12)}`
}

async function insertUser(options: {
    marker?: string
    name?: string
    username?: string
    isPrivate?: boolean
} = {}): Promise<{ id: string; username: string; name: string }> {
    if (!client) throw new Error("database unavailable")
    const id = randomUUID()
    const username =
        options.username ??
        `usr_${randomUUID().replace(/-/g, "").slice(0, 16)}`
    const name = options.name ?? `Person ${options.marker ?? id.slice(0, 8)}`
    await client.query(
        `INSERT INTO "user"
            (id, name, email, username, role, is_private, profile_completed)
         VALUES ($1, $2, $3, $4, 'user', $5, true)`,
        [id, name, `${username}@example.test`, username, options.isPrivate ?? false],
    )
    createdUserIds.push(id)
    touchedRateLimitSubjects.add(id)
    return { id, username, name }
}

async function insertCafe(options: {
    name: string
    slug?: string
    addressDisplay?: string
    isTest?: boolean
    isPublished?: boolean
    isActive?: boolean
}): Promise<{ id: string; name: string; slug: string }> {
    if (!client) throw new Error("database unavailable")
    const id = randomUUID()
    const slug = options.slug ?? `search-cafe-${id.replace(/-/g, "").slice(-16)}`
    await client.query(
        `INSERT INTO cafes
            (id, name, slug, thumbnail, address_display, city_municipality,
             province, region, price_level, is_test, is_published, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'mid', $9, $10, $11)`,
        [
            id,
            options.name,
            slug,
            `https://cdn.test/${slug}.jpg`,
            options.addressDisplay ?? "1 Search Street",
            "Manila",
            "Metro Manila",
            "NCR",
            options.isTest ?? false,
            options.isPublished ?? true,
            options.isActive ?? true,
        ],
    )
    createdCafeIds.push(id)
    return { id, name: options.name, slug }
}

async function insertMenuItem(options: {
    cafeId: string
    name: string
    category?: string
    price?: number
    isAvailable?: boolean
}): Promise<{ id: string; name: string }> {
    if (!client) throw new Error("database unavailable")
    const id = randomUUID()
    await client.query(
        `INSERT INTO cafe_menu_items
            (id, cafe_id, name, category, price, description, is_available, is_food, is_hot, is_cold, is_vegan, is_vegetarian)
         VALUES ($1, $2, $3, $4, $5, $6, $7, false, true, true, false, false)`,
        [
            id,
            options.cafeId,
            options.name,
            options.category ?? "Coffee",
            options.price ?? 150,
            `Description for ${options.name}`,
            options.isAvailable ?? true,
        ],
    )
    createdMenuItemIds.push(id)
    return { id, name: options.name }
}

async function insertBlog(options: {
    authorId: string
    cafeId?: string | null
    title: string
    slug?: string
    status?: string
    excerpt?: string | null
    content?: string
    publishedAt?: string
}): Promise<{ id: string; title: string; slug: string }> {
    if (!client) throw new Error("database unavailable")
    const id = randomUUID()
    const slug = options.slug ?? `search-blog-${id.replace(/-/g, "").slice(-16)}`
    await client.query(
        `INSERT INTO blog_posts
            (id, author_id, cafe_id, title, slug, content, excerpt, cover_image, status, published_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
            id,
            options.authorId,
            options.cafeId ?? null,
            options.title,
            slug,
            options.content ?? `Body for ${options.title}`,
            options.excerpt ?? `Excerpt for ${options.title}`,
            `https://cdn.test/${slug}.jpg`,
            options.status ?? "published",
            options.publishedAt ?? "2026-11-01T00:00:00.000Z",
        ],
    )
    createdBlogIds.push(id)
    return { id, title: options.title, slug }
}

async function insertCrawl(options: {
    userId: string
    title: string
    slug?: string
    description?: string
    status?: string
    isPublic?: boolean
}): Promise<{ id: string; title: string; slug: string }> {
    if (!client) throw new Error("database unavailable")
    const id = randomUUID()
    const slug = options.slug ?? `search-crawl-${id.replace(/-/g, "").slice(-16)}`
    await client.query(
        `INSERT INTO cafe_crawls
            (id, user_id, title, slug, description, cover_image, status, is_public)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
            id,
            options.userId,
            options.title,
            slug,
            options.description ?? `Description for ${options.title}`,
            `https://cdn.test/${slug}.jpg`,
            options.status ?? "published",
            options.isPublic ?? true,
        ],
    )
    createdCrawlIds.push(id)
    return { id, title: options.title, slug }
}

async function insertCollection(options: {
    userId: string
    title: string
    slug?: string
    description?: string
    isPublic?: boolean
    itemCount?: number
}): Promise<{ id: string; title: string; slug: string }> {
    if (!client) throw new Error("database unavailable")
    const id = randomUUID()
    const slug = options.slug ?? `search-collection-${id.replace(/-/g, "").slice(-16)}`
    await client.query(
        `INSERT INTO collections
            (id, user_id, title, slug, description, cover_image, item_count, is_public)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
            id,
            options.userId,
            options.title,
            slug,
            options.description ?? `Description for ${options.title}`,
            `https://cdn.test/${slug}.jpg`,
            options.itemCount ?? 1,
            options.isPublic ?? true,
        ],
    )
    createdCollectionIds.push(id)
    return { id, title: options.title, slug }
}

async function insertEvent(options: {
    title: string
    description?: string | null
    locationName?: string | null
    cafeId?: string | null
    status?: string
    startDate?: string
}): Promise<{ id: string; title: string }> {
    if (!client) throw new Error("database unavailable")
    const id = randomUUID()
    await client.query(
        `INSERT INTO events
            (id, title, description, location_name, start_date, status, cafe_id)
         VALUES ($1, $2, $3, $4, $5::timestamptz, $6, $7)`,
        [
            id,
            options.title,
            options.description ?? `Description for ${options.title}`,
            options.locationName ?? "Manila",
            options.startDate ?? "2026-12-20T10:00:00.000Z",
            options.status ?? "published",
            options.cafeId ?? null,
        ],
    )
    createdEventIds.push(id)
    return { id, title: options.title }
}

interface UnifiedBody {
    query: string
    prefix: "@" | "#" | null
    cafes: Array<Record<string, unknown>>
    users: Array<Record<string, unknown>>
    blogs: Array<Record<string, unknown>>
    crawls: Array<Record<string, unknown>>
    collections: Array<Record<string, unknown>>
    events: Array<Record<string, unknown>>
    menu_items: Array<Record<string, unknown>>
}

function ids(rows: Array<Record<string, unknown>>): string[] {
    return rows.map((row) => String(row.id))
}

async function seedEverything(marker: string) {
    const author = await insertUser({
        name: `Person ${marker}`,
        username: `usr_${marker}`,
    })
    const cafe = await insertCafe({
        name: `Cafe ${marker}`,
        slug: `cafe-${marker}`,
    })
    const menuItem = await insertMenuItem({
        cafeId: cafe.id,
        name: `Latte ${marker}`,
    })
    const blog = await insertBlog({
        authorId: author.id,
        cafeId: cafe.id,
        title: `Blog ${marker}`,
    })
    const crawl = await insertCrawl({
        userId: author.id,
        title: `Crawl ${marker}`,
    })
    const collection = await insertCollection({
        userId: author.id,
        title: `Collection ${marker}`,
    })
    const event = await insertEvent({
        title: `Event ${marker}`,
        cafeId: cafe.id,
    })
    return { author, cafe, menuItem, blog, crawl, collection, event }
}

describe("search", () => {
    test.skipIf(databaseUrl === null)(
        "unified search returns results across every entity with the person and menu-item prefixes preserved",
        async () => {
            const marker = token("uni")
            const seeded = await seedEverything(marker)
            const app = makeApp()
            const ip = nextIp()

            const { response, body } = await request(
                app,
                `/v1/search?q=${encodeURIComponent(marker)}`,
                { ip },
            )
            expect(response.status).toBe(200)
            const unified = body as UnifiedBody
            expect(unified.query).toBe(marker)
            expect(unified.prefix).toBeNull()
            expect(ids(unified.cafes)).toContain(seeded.cafe.id)
            expect(ids(unified.users)).toContain(seeded.author.id)
            expect(ids(unified.blogs)).toContain(seeded.blog.id)
            expect(ids(unified.crawls)).toContain(seeded.crawl.id)
            expect(ids(unified.collections)).toContain(seeded.collection.id)
            expect(ids(unified.events)).toContain(seeded.event.id)
            expect(ids(unified.menu_items)).toContain(seeded.menuItem.id)

            const at = await request(
                app,
                `/v1/search?q=${encodeURIComponent(`@${marker}`)}`,
                { ip },
            )
            expect(at.response.status).toBe(200)
            const atBody = at.body as UnifiedBody
            expect(atBody.prefix).toBe("@")
            expect(ids(atBody.users)).toContain(seeded.author.id)
            expect(atBody.cafes).toEqual([])
            expect(atBody.blogs).toEqual([])
            expect(atBody.crawls).toEqual([])
            expect(atBody.collections).toEqual([])
            expect(atBody.events).toEqual([])
            expect(atBody.menu_items).toEqual([])

            const hash = await request(
                app,
                `/v1/search?q=${encodeURIComponent(`#${marker}`)}`,
                { ip },
            )
            expect(hash.response.status).toBe(200)
            const hashBody = hash.body as UnifiedBody
            expect(hashBody.prefix).toBe("#")
            expect(ids(hashBody.menu_items)).toContain(seeded.menuItem.id)
            expect(hashBody.cafes).toEqual([])
            expect(hashBody.users).toEqual([])
            expect(hashBody.blogs).toEqual([])
            expect(hashBody.crawls).toEqual([])
            expect(hashBody.collections).toEqual([])
            expect(hashBody.events).toEqual([])
        },
    )

    test.skipIf(databaseUrl === null)(
        "typed search returns the same rows the unified search returns for that entity",
        async () => {
            const marker = token("typ")
            const seeded = await seedEverything(marker)
            const viewer = await insertUser({
                name: `Viewer ${randomUUID().slice(0, 8)}`,
                username: `viewer_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
            })
            const app = makeApp()
            const ip = nextIp()

            const unifiedResponse = await request(
                app,
                `/v1/search?q=${encodeURIComponent(marker)}`,
                { ip },
            )
            expect(unifiedResponse.response.status).toBe(200)
            const unified = unifiedResponse.body as UnifiedBody

            const anonymousUsers = await request(
                app,
                `/v1/search/users?q=${encodeURIComponent(marker)}`,
                { ip },
            )
            expect(anonymousUsers.response.status).toBe(401)
            expect(anonymousUsers.body.error.code).toBe("unauthenticated")

            const cafes = await request(
                app,
                `/v1/search/cafes?q=${encodeURIComponent(marker)}`,
                { ip },
            )
            expect(cafes.response.status).toBe(200)
            expect(cafes.body).toEqual(unified.cafes)
            expect(ids(cafes.body)).toContain(seeded.cafe.id)

            const users = await request(
                app,
                `/v1/search/users?q=${encodeURIComponent(marker)}`,
                { ip, userId: viewer.id },
            )
            expect(users.response.status).toBe(200)
            expect(users.body).toEqual(unified.users)
            expect(ids(users.body)).toContain(seeded.author.id)

            const menuItems = await request(
                app,
                `/v1/search/menu-items?q=${encodeURIComponent(marker)}`,
                { ip },
            )
            expect(menuItems.response.status).toBe(200)
            expect(menuItems.body).toEqual(unified.menu_items)
            expect(ids(menuItems.body)).toContain(seeded.menuItem.id)

            const community = await request(
                app,
                `/v1/search/community?q=${encodeURIComponent(marker)}`,
                { ip },
            )
            expect(community.response.status).toBe(200)
            expect(community.body).toEqual({
                blogs: unified.blogs,
                crawls: unified.crawls,
                collections: unified.collections,
                events: unified.events,
            })
        },
    )

    test.skipIf(databaseUrl === null)(
        "search never returns a private profile, a Test cafe or an unpublished cafe",
        async () => {
            const marker = token("hid")
            const viewer = await insertUser({
                name: `Viewer ${randomUUID().slice(0, 8)}`,
                username: `viewer_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
            })
            const privateUser = await insertUser({
                name: `Private ${marker}`,
                username: `priv_${marker}`,
                isPrivate: true,
            })
            const publicUser = await insertUser({
                name: `Public ${marker}`,
                username: `pub_${marker}`,
                isPrivate: false,
            })
            const testCafe = await insertCafe({
                name: `Test cafe ${marker}`,
                isTest: true,
            })
            const unpublishedCafe = await insertCafe({
                name: `Unpublished cafe ${marker}`,
                isPublished: false,
            })
            const publishedCafe = await insertCafe({
                name: `Published cafe ${marker}`,
            })
            const testItem = await insertMenuItem({
                cafeId: testCafe.id,
                name: `MenuItem ${marker} test`,
            })
            const unpublishedItem = await insertMenuItem({
                cafeId: unpublishedCafe.id,
                name: `MenuItem ${marker} unpublished`,
            })
            const publishedItem = await insertMenuItem({
                cafeId: publishedCafe.id,
                name: `MenuItem ${marker} published`,
            })
            const testBlog = await insertBlog({
                authorId: viewer.id,
                cafeId: testCafe.id,
                title: `Blog ${marker} test`,
            })
            const testEvent = await insertEvent({
                title: `Event ${marker} test`,
                cafeId: testCafe.id,
            })
            const app = makeApp()
            const ip = nextIp()

            const unifiedResponse = await request(
                app,
                `/v1/search?q=${encodeURIComponent(marker)}`,
                { ip },
            )
            expect(unifiedResponse.response.status).toBe(200)
            const unified = unifiedResponse.body as UnifiedBody
            expect(ids(unified.users)).toContain(publicUser.id)
            expect(ids(unified.users)).not.toContain(privateUser.id)
            expect(ids(unified.cafes)).toContain(publishedCafe.id)
            expect(ids(unified.cafes)).not.toContain(testCafe.id)
            expect(ids(unified.cafes)).not.toContain(unpublishedCafe.id)
            expect(ids(unified.menu_items)).toContain(publishedItem.id)
            expect(ids(unified.menu_items)).not.toContain(testItem.id)
            expect(ids(unified.menu_items)).not.toContain(unpublishedItem.id)
            expect(ids(unified.blogs)).not.toContain(testBlog.id)
            expect(ids(unified.events)).not.toContain(testEvent.id)

            const typedCafes = await request(
                app,
                `/v1/search/cafes?q=${encodeURIComponent(marker)}`,
                { ip },
            )
            expect(typedCafes.response.status).toBe(200)
            expect(ids(typedCafes.body)).toContain(publishedCafe.id)
            expect(ids(typedCafes.body)).not.toContain(testCafe.id)
            expect(ids(typedCafes.body)).not.toContain(unpublishedCafe.id)

            const typedUsers = await request(
                app,
                `/v1/search/users?q=${encodeURIComponent(marker)}`,
                { ip, userId: viewer.id },
            )
            expect(typedUsers.response.status).toBe(200)
            expect(ids(typedUsers.body)).toContain(publicUser.id)
            expect(ids(typedUsers.body)).not.toContain(privateUser.id)

            const typedItems = await request(
                app,
                `/v1/search/menu-items?q=${encodeURIComponent(marker)}`,
                { ip },
            )
            expect(typedItems.response.status).toBe(200)
            expect(ids(typedItems.body)).toContain(publishedItem.id)
            expect(ids(typedItems.body)).not.toContain(testItem.id)
            expect(ids(typedItems.body)).not.toContain(unpublishedItem.id)

            const typedCommunity = await request(
                app,
                `/v1/search/community?q=${encodeURIComponent(marker)}`,
                { ip },
            )
            expect(typedCommunity.response.status).toBe(200)
            expect(ids(typedCommunity.body.blogs)).not.toContain(testBlog.id)
            expect(ids(typedCommunity.body.events)).not.toContain(testEvent.id)
        },
    )

    test.skipIf(databaseUrl === null)(
        "a query containing pattern characters is treated as literal text",
        async () => {
            const marker = token("pat")
            const literalPercent = await insertCafe({
                name: `Pat ${marker} 100% Pure`,
            })
            const decoyPercent = await insertCafe({
                name: `Pat ${marker} 1000 Pure`,
            })
            const literalUnderscore = await insertCafe({
                name: `Under ${marker} x_y`,
            })
            const decoyUnderscore = await insertCafe({
                name: `Under ${marker} xzy`,
            })
            const literalItem = await insertMenuItem({
                cafeId: literalPercent.id,
                name: `Item ${marker} 50% off`,
            })
            const decoyItem = await insertMenuItem({
                cafeId: decoyPercent.id,
                name: `Item ${marker} 500 off`,
            })
            const app = makeApp()
            const ip = nextIp()

            const percent = await request(
                app,
                `/v1/search/cafes?q=${encodeURIComponent(`Pat ${marker} 100%`)}`,
                { ip },
            )
            expect(percent.response.status).toBe(200)
            expect(ids(percent.body)).toContain(literalPercent.id)
            expect(ids(percent.body)).not.toContain(decoyPercent.id)

            const underscore = await request(
                app,
                `/v1/search/cafes?q=${encodeURIComponent(`Under ${marker} x_y`)}`,
                { ip },
            )
            expect(underscore.response.status).toBe(200)
            expect(ids(underscore.body)).toContain(literalUnderscore.id)
            expect(ids(underscore.body)).not.toContain(decoyUnderscore.id)

            const itemSearch = await request(
                app,
                `/v1/search/menu-items?q=${encodeURIComponent(`Item ${marker} 50%`)}`,
                { ip },
            )
            expect(itemSearch.response.status).toBe(200)
            expect(ids(itemSearch.body)).toContain(literalItem.id)
            expect(ids(itemSearch.body)).not.toContain(decoyItem.id)
        },
    )

    test.skipIf(databaseUrl === null)(
        "search is rate limited",
        async () => {
            const app = makeApp()
            const ip = nextIp()
            const limit = SEARCH_RATE_LIMIT.limit
            const statuses: number[] = []
            let limitedResponse: Response | null = null
            let limitedBody: any = null

            for (let attempt = 0; attempt < limit + 2; attempt += 1) {
                const result = await request(app, "/v1/search?q=a", { ip })
                statuses.push(result.response.status)
                if (result.response.status === 429) {
                    limitedResponse = result.response
                    limitedBody = result.body
                }
            }

            expect(statuses.slice(0, limit).every((status) => status === 200)).toBe(true)
            expect(statuses.slice(limit).every((status) => status === 429)).toBe(true)
            expect(limitedBody.error.code).toBe("rate_limited")
            expect(limitedBody.error.retryable).toBe(true)
            expect(Number(limitedResponse!.headers.get("retry-after"))).toBeGreaterThanOrEqual(1)
            expect(limitedResponse!.headers.get("ratelimit-limit")).toBe(String(limit))
            expect(limitedResponse!.headers.get("ratelimit-remaining")).toBe("0")

            const typed = await request(app, "/v1/search/cafes?q=a", { ip })
            expect(typed.response.status).toBe(429)
            expect(typed.body.error.code).toBe("rate_limited")
        },
    )

    test("no search path uses the dead full-text column", async () => {
        const directory = path.resolve(import.meta.dir, "..")
        const files = ["repository.ts", "plugin.ts", "schemas.ts", "rates.ts", "index.ts"]
        const source = (
            await Promise.all(files.map((file) => readFile(path.join(directory, file), "utf8")))
        ).join("\n")

        expect(source).not.toMatch(/search_vector|searchVector|plainto_tsquery|ts_rank/)
        expect(source).not.toContain("@@")
        expect(source).toContain("cafes.name")
        expect(source).toContain("cafes.addressDisplay")
        expect(source).toContain("cafeMenuItems.name")
        expect(source).toContain("blogPosts.title")
        expect(source).toContain("user.username")
    })
})
