import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { localDatabaseUrl } from "../../__tests__/support"

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

async function liveDatabaseUrl(): Promise<string | null> {
    const candidate = localDatabaseUrl()
    if (!candidate) return null
    try {
        const database = new URL(candidate).pathname.replace(/^\//, "")
        if (database === "groundsph") return null
    } catch {
        return null
    }
    const client = new Client({
        connectionString: candidate,
        connectionTimeoutMillis: 2000,
    })
    try {
        await client.connect()
        await client.query("SELECT 1 FROM cafes LIMIT 0")
        await client.query("SELECT 1 FROM cafe_menu_items LIMIT 0")
        await client.query("SELECT 1 FROM blog_posts LIMIT 0")
        await client.query("SELECT 1 FROM collections LIMIT 0")
        await client.query("SELECT 1 FROM cafe_crawls LIMIT 0")
        await client.query('SELECT 1 FROM "user" LIMIT 0')
        return candidate
    } catch {
        return null
    } finally {
        await client.end().catch(() => {})
    }
}

const dbUrl = await liveDatabaseUrl()
if (dbUrl) process.env.DATABASE_URL ??= dbUrl

const { createApp } = await import("../../app")

const client = dbUrl ? new Client({ connectionString: dbUrl }) : null
if (client) await client.connect()

interface SitemapEntry {
    slug: string
    updatedAt: string | null
}

interface SitemapProfileEntry {
    username: string
    updatedAt: string | null
}

interface SitemapLocationEntry {
    province: string
    city: string
    provinceSlug: string
    citySlug: string
    updatedAt: string | null
}

interface SitemapFeed {
    cafes: SitemapEntry[]
    menus: SitemapEntry[]
    blogs: SitemapEntry[]
    collections: SitemapEntry[]
    crawls: SitemapEntry[]
    profiles: SitemapProfileEntry[]
    locations: SitemapLocationEntry[]
}

const token = randomUUID().replace(/-/g, "").slice(0, 10)

const createdCafeIds: string[] = []
const createdUserIds: string[] = []
const createdBlogIds: string[] = []
const createdCollectionIds: string[] = []
const createdCrawlIds: string[] = []

const fixtures = {
    publicCafeSlug: `sitemap-cafe-${token}`,
    variantCafeSlug: `sitemap-variant-${token}`,
    unpublishedCafeSlug: `sitemap-unpublished-${token}`,
    inactiveCafeSlug: `sitemap-inactive-${token}`,
    testCafeSlug: `sitemap-test-${token}`,
    publishedBlogSlug: `sitemap-blog-${token}`,
    draftBlogSlug: `sitemap-draft-blog-${token}`,
    publicCollectionSlug: `sitemap-collection-${token}`,
    privateCollectionSlug: `sitemap-private-collection-${token}`,
    publicCrawlSlug: `sitemap-crawl-${token}`,
    draftCrawlSlug: `sitemap-draft-crawl-${token}`,
    privateCrawlSlug: `sitemap-private-crawl-${token}`,
    publicProfileUsername: `sitemap-public-${token}`,
    privateProfileUsername: `sitemap-private-${token}`,
    incompleteProfileUsername: `sitemap-incomplete-${token}`,
    province: "Misamis Oriental",
    variantCity: "Cagayan de Oro City",
    canonicalCity: "Cagayan de Oro",
    canonicalCitySlug: "cagayan-de-oro",
    hiddenProvince: `Hiddenprovince${token}`,
    hiddenCity: `Hiddencity${token}`,
}

async function insertCafe(input: {
    slug: string
    city: string
    province: string
    updatedAt: string
    isPublished?: boolean
    isActive?: boolean
    isTest?: boolean
}): Promise<string> {
    if (!client) throw new Error("database unavailable")
    const id = randomUUID()
    await client.query(
        `INSERT INTO cafes
            (id, name, slug, thumbnail, address_display, city_municipality,
             province, region, price_level, is_test, is_published, is_active, updated_at)
         VALUES ($1, $2, $3, $4, '1 Sitemap Street', $5, $6, 'Sitemap Region', 'mid', $7, $8, $9, $10)`,
        [
            id,
            `Sitemap Cafe ${input.slug}`,
            input.slug,
            `https://cdn.test/${input.slug}.jpg`,
            input.city,
            input.province,
            input.isTest ?? false,
            input.isPublished ?? true,
            input.isActive ?? true,
            input.updatedAt,
        ],
    )
    createdCafeIds.push(id)
    return id
}

async function insertMenuItem(cafeId: string, isAvailable: boolean): Promise<void> {
    if (!client) throw new Error("database unavailable")
    await client.query(
        `INSERT INTO cafe_menu_items (cafe_id, name, category, price, is_available)
         VALUES ($1, $2, 'coffee', 120, $3)`,
        [cafeId, `Sitemap Item ${isAvailable ? "available" : "unavailable"}`, isAvailable],
    )
}

async function insertUser(input: {
    username: string | null
    profileCompleted: boolean
    isPrivate: boolean
}): Promise<string> {
    if (!client) throw new Error("database unavailable")
    const id = randomUUID()
    await client.query(
        `INSERT INTO "user" (id, name, email, username, profile_completed, is_private)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
            id,
            `Sitemap User ${id.slice(0, 8)}`,
            `sitemap-${id}@example.test`,
            input.username,
            input.profileCompleted,
            input.isPrivate,
        ],
    )
    createdUserIds.push(id)
    return id
}

async function seedFixtures(): Promise<void> {
    if (!client) return
    const authorId = await insertUser({
        username: `sitemap-author-${token}`,
        profileCompleted: false,
        isPrivate: false,
    })

    const publicCafeId = await insertCafe({
        slug: fixtures.publicCafeSlug,
        city: fixtures.variantCity,
        province: fixtures.province,
        updatedAt: "2026-10-01T00:00:00Z",
    })
    await insertMenuItem(publicCafeId, true)

    const variantCafeId = await insertCafe({
        slug: fixtures.variantCafeSlug,
        city: fixtures.canonicalCity,
        province: fixtures.province,
        updatedAt: "2026-10-02T00:00:00Z",
    })
    await insertMenuItem(variantCafeId, false)

    for (const [slug, flags] of [
        [
            fixtures.unpublishedCafeSlug,
            { isPublished: false, isActive: true, isTest: false },
        ],
        [
            fixtures.inactiveCafeSlug,
            { isPublished: true, isActive: false, isTest: false },
        ],
        [
            fixtures.testCafeSlug,
            { isPublished: true, isActive: true, isTest: true },
        ],
    ] as const) {
        const id = await insertCafe({
            slug,
            city: fixtures.hiddenCity,
            province: fixtures.hiddenProvince,
            updatedAt: "2026-10-03T00:00:00Z",
            ...flags,
        })
        await insertMenuItem(id, true)
    }

    for (const [slug, status] of [
        [fixtures.publishedBlogSlug, "published"],
        [fixtures.draftBlogSlug, "draft"],
    ] as const) {
        const id = randomUUID()
        await client.query(
            `INSERT INTO blog_posts
                (id, author_id, title, slug, content, status, updated_at)
             VALUES ($1, $2, $3, $4, 'Sitemap body', $5, '2026-10-04T00:00:00Z')`,
            [id, authorId, `Sitemap Post ${status}`, slug, status],
        )
        createdBlogIds.push(id)
    }

    for (const [slug, isPublic] of [
        [fixtures.publicCollectionSlug, true],
        [fixtures.privateCollectionSlug, false],
    ] as const) {
        const id = randomUUID()
        await client.query(
            `INSERT INTO collections
                (id, user_id, title, slug, is_public, updated_at)
             VALUES ($1, $2, $3, $4, $5, '2026-10-05T00:00:00Z')`,
            [id, authorId, `Sitemap Collection`, slug, isPublic],
        )
        createdCollectionIds.push(id)
    }

    for (const [slug, isPublic, status] of [
        [fixtures.publicCrawlSlug, true, "published"],
        [fixtures.draftCrawlSlug, true, "draft"],
        [fixtures.privateCrawlSlug, false, "published"],
    ] as const) {
        const id = randomUUID()
        await client.query(
            `INSERT INTO cafe_crawls
                (id, user_id, title, slug, is_public, status, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, '2026-10-06T00:00:00Z')`,
            [id, authorId, "Sitemap Crawl", slug, isPublic, status],
        )
        createdCrawlIds.push(id)
    }

    await insertUser({
        username: fixtures.publicProfileUsername,
        profileCompleted: true,
        isPrivate: false,
    })
    await insertUser({
        username: fixtures.privateProfileUsername,
        profileCompleted: true,
        isPrivate: true,
    })
    await insertUser({
        username: fixtures.incompleteProfileUsername,
        profileCompleted: false,
        isPrivate: false,
    })
    await insertUser({
        username: null,
        profileCompleted: true,
        isPrivate: false,
    })
}

async function cleanupFixtures(): Promise<void> {
    if (!client) return
    if (createdBlogIds.length > 0) {
        await client.query("DELETE FROM blog_posts WHERE id = ANY($1::uuid[])", [
            createdBlogIds.splice(0),
        ])
    }
    if (createdCollectionIds.length > 0) {
        await client.query("DELETE FROM collections WHERE id = ANY($1::uuid[])", [
            createdCollectionIds.splice(0),
        ])
    }
    if (createdCrawlIds.length > 0) {
        await client.query("DELETE FROM cafe_crawls WHERE id = ANY($1::uuid[])", [
            createdCrawlIds.splice(0),
        ])
    }
    if (createdCafeIds.length > 0) {
        await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [
            createdCafeIds.splice(0),
        ])
    }
    if (createdUserIds.length > 0) {
        await client.query('DELETE FROM "user" WHERE id = ANY($1::uuid[])', [
            createdUserIds.splice(0),
        ])
    }
}

beforeAll(async () => {
    await seedFixtures()
})

afterAll(async () => {
    await cleanupFixtures()
    await client?.end().catch(() => {})
})

async function fetchSitemap(headers?: Record<string, string>) {
    const app = createApp({ allowedOrigins: ["https://grounds.ph"] })
    const response = await app.handle(
        new Request("http://localhost/v1/sitemap", { headers }),
    )
    const body = (await response.json()) as SitemapFeed
    return { response, body }
}

describe("GET /v1/sitemap", () => {
    test("is public and returns each section with slug or name and updatedAt", async () => {
        const { response, body } = await fetchSitemap()
        expect(response.status).toBe(200)

        expect(
            body.cafes.find((entry) => entry.slug === fixtures.publicCafeSlug),
        ).toEqual({
            slug: fixtures.publicCafeSlug,
            updatedAt: "2026-10-01T00:00:00.000Z",
        })

        expect(body.menus.map((entry) => entry.slug)).toContain(
            fixtures.publicCafeSlug,
        )
        expect(body.menus.map((entry) => entry.slug)).not.toContain(
            fixtures.variantCafeSlug,
        )

        expect(body.blogs.map((entry) => entry.slug)).toContain(
            fixtures.publishedBlogSlug,
        )
        expect(body.blogs.map((entry) => entry.slug)).not.toContain(
            fixtures.draftBlogSlug,
        )

        expect(body.collections.map((entry) => entry.slug)).toContain(
            fixtures.publicCollectionSlug,
        )
        expect(body.collections.map((entry) => entry.slug)).not.toContain(
            fixtures.privateCollectionSlug,
        )

        expect(body.crawls.map((entry) => entry.slug)).toContain(
            fixtures.publicCrawlSlug,
        )
        expect(body.crawls.map((entry) => entry.slug)).not.toContain(
            fixtures.draftCrawlSlug,
        )
        expect(body.crawls.map((entry) => entry.slug)).not.toContain(
            fixtures.privateCrawlSlug,
        )

        const profile = body.profiles.find(
            (entry) => entry.username === fixtures.publicProfileUsername,
        )
        expect(profile).toBeDefined()
        expect(typeof profile?.updatedAt).toBe("string")

        const location = body.locations.find(
            (entry) =>
                entry.province === fixtures.province &&
                entry.citySlug === fixtures.canonicalCitySlug,
        )
        expect(location).toEqual({
            province: fixtures.province,
            city: fixtures.canonicalCity,
            provinceSlug: "misamis-oriental",
            citySlug: fixtures.canonicalCitySlug,
            updatedAt: "2026-10-02T00:00:00.000Z",
        })
    })

    test("omits unpublished, inactive and test cafes and private profiles from every section", async () => {
        const { body } = await fetchSitemap()

        for (const slug of [
            fixtures.unpublishedCafeSlug,
            fixtures.inactiveCafeSlug,
            fixtures.testCafeSlug,
        ]) {
            expect(body.cafes.map((entry) => entry.slug)).not.toContain(slug)
            expect(body.menus.map((entry) => entry.slug)).not.toContain(slug)
        }

        expect(
            body.locations.some(
                (entry) => entry.province === fixtures.hiddenProvince,
            ),
        ).toBe(false)

        expect(body.profiles.map((entry) => entry.username)).not.toContain(
            fixtures.privateProfileUsername,
        )
        expect(body.profiles.map((entry) => entry.username)).not.toContain(
            fixtures.incompleteProfileUsername,
        )
        expect(body.profiles.every((entry) => entry.username.length > 0)).toBe(
            true,
        )
    })

    test("collapses two spellings of one city into one canonical pair", async () => {
        const { body } = await fetchSitemap()

        const pairs = body.locations.filter(
            (entry) =>
                entry.provinceSlug === "misamis-oriental" &&
                entry.citySlug === fixtures.canonicalCitySlug,
        )
        expect(pairs).toHaveLength(1)
        expect(pairs[0]?.city).toBe(fixtures.canonicalCity)
        expect(pairs[0]?.city).not.toBe(fixtures.variantCity)
    })

    test("carries the public cache header for anonymous callers", async () => {
        const { response } = await fetchSitemap()
        expect(response.headers.get("cache-control")).toBe("public, max-age=60")

        const authed = await fetchSitemap({
            cookie: "better-auth.session_token=test",
        })
        expect(authed.response.headers.get("cache-control")).toBe(
            "private, no-store",
        )
    })

    test("caps public profiles at 500", async () => {
        if (!client) return
        const capEmailPrefix = `sitemap-cap-${token}`
        try {
            await client.query(
                `INSERT INTO "user" (name, email, username, profile_completed, is_private)
                 SELECT
                    'Sitemap Cap ' || n,
                    $1 || '-' || n || '@example.test',
                    $2 || '-' || n,
                    true,
                    false
                 FROM generate_series(1, 505) AS n`,
                [capEmailPrefix, `sitemap-cap-${token}`],
            )
            const { body } = await fetchSitemap()
            expect(body.profiles).toHaveLength(500)
        } finally {
            await client.query(
                'DELETE FROM "user" WHERE email LIKE $1',
                [`${capEmailPrefix}%`],
            )
        }
    })
})
