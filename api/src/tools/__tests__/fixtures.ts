import { randomUUID } from "node:crypto"
import { Client } from "pg"

export interface CafeFixture {
    id: string
    slug: string
    name: string
}

export interface ToolsFixture {
    suffix: string
    active: CafeFixture
    second: CafeFixture
    third: CafeFixture
    testCafe: CafeFixture
    draftCafe: CafeFixture
    inactiveCafe: CafeFixture
    oversizedCafe: CafeFixture
    limitCafes: CafeFixture[]
    menuMarker: CafeFixture
    blogAuthorId: string
    blogAuthorUsername: string
    blogWithCafe: string
    blogWithNullCafe: string
    blogTestCafe: string
    blogDraft: string
    blogTieA: string
    blogTieB: string
    blogCap: string
}

const OPEN_24_HOURS = [
    "mon",
    "tue",
    "wed",
    "thu",
    "fri",
    "sat",
    "sun",
].map((day) => ({
    day,
    open: "00:00",
    close: "23:59",
    is_24_hours: true,
}))

function slug(prefix: string, suffix: string, index?: number): string {
    return `tool-${prefix}-${suffix}${index === undefined ? "" : `-${String(index).padStart(2, "0")}`}`
}

async function insertCafe(
    client: Client,
    values: {
        name: string
        slug: string
        lat?: number | null
        lng?: number | null
        isTest?: boolean
        isPublished?: boolean
        isActive?: boolean
        city?: string
        province?: string
        region?: string
        priceLevel?: string
        address?: string
        description?: string | null
        tags?: string[] | null
        operatingHours?: unknown
        rating?: number | null
        reviews?: number | null
    },
): Promise<string> {
    const id = randomUUID()
    await client.query(
        `INSERT INTO cafes
            (id, name, slug, address_display, city_municipality, province, region,
             price_level, lat, lng, is_test, is_published, is_active, tags,
             description, operating_hours, is_verified)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
        [
            id,
            values.name,
            values.slug,
            values.address ?? "123 Tool Street",
            values.city ?? "Manila",
            values.province ?? "Metro Manila",
            values.region ?? "NCR",
            values.priceLevel ?? "mid",
            values.lat === undefined ? 0.5 : values.lat,
            values.lng === undefined ? 0.5 : values.lng,
            values.isTest ?? false,
            values.isPublished ?? true,
            values.isActive ?? true,
            values.tags ?? ["coffee"],
            values.description ?? null,
            values.operatingHours === undefined
                ? JSON.stringify(OPEN_24_HOURS)
                : values.operatingHours === null
                  ? null
                  : JSON.stringify(values.operatingHours),
            false,
        ],
    )
    if (values.rating !== undefined || values.reviews !== undefined) {
        await client.query(
            `INSERT INTO cafe_rating_stats (cafe_id, average_rating, total_reviews)
             VALUES ($1, $2, $3)
             ON CONFLICT (cafe_id) DO UPDATE
                SET average_rating = EXCLUDED.average_rating,
                    total_reviews = EXCLUDED.total_reviews`,
            [id, values.rating ?? null, values.reviews ?? 0],
        )
    }
    return id
}

async function insertMenuItem(
    client: Client,
    values: {
        cafeId: string
        name: string
        price: number
        category?: string
        isAvailable?: boolean
        description?: string | null
    },
): Promise<string> {
    const id = randomUUID()
    await client.query(
        `INSERT INTO cafe_menu_items
            (id, cafe_id, name, category, price, is_available, description)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
            id,
            values.cafeId,
            values.name,
            values.category ?? "Coffee",
            values.price,
            values.isAvailable ?? true,
            values.description ?? null,
        ],
    )
    return id
}

async function insertBlog(
    client: Client,
    values: {
        authorId: string
        cafeId: string | null
        title: string
        slug: string
        status: string
        publishedAt: string | null
        excerpt: string | null
        content: string
    },
): Promise<string> {
    const id = randomUUID()
    await client.query(
        `INSERT INTO blog_posts
            (id, author_id, cafe_id, title, slug, content, excerpt, status, published_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
            id,
            values.authorId,
            values.cafeId,
            values.title,
            values.slug,
            values.content,
            values.excerpt,
            values.status,
            values.publishedAt,
        ],
    )
    return id
}

export interface ToolsFixtureHandle {
    fixture: ToolsFixture
    cleanup: () => Promise<void>
}

export async function createToolsFixture(databaseUrl: string): Promise<ToolsFixtureHandle> {
    const suffix = randomUUID().slice(0, 8)
    const client = new Client({ connectionString: databaseUrl })
    await client.connect()
    const cafeIds: string[] = []
    const blogIds: string[] = []
    const userIds: string[] = []

    const cleanup = async () => {
        const cleanupClient = new Client({ connectionString: databaseUrl })
        await cleanupClient.connect()
        try {
            if (blogIds.length > 0) {
                await cleanupClient.query(
                    "DELETE FROM blog_posts WHERE id = ANY($1::uuid[])",
                    [blogIds],
                )
            }
            if (cafeIds.length > 0) {
                await cleanupClient.query(
                    "DELETE FROM cafes WHERE id = ANY($1::uuid[])",
                    [cafeIds],
                )
            }
            if (userIds.length > 0) {
                await cleanupClient.query(
                    "DELETE FROM \"user\" WHERE id = ANY($1::uuid[])",
                    [userIds],
                )
            }
        } finally {
            await cleanupClient.end()
        }
    }

    try {
        const active = {
            id: await insertCafe(client, {
                name: "Tool Active Cafe",
                slug: slug("active", suffix),
                rating: 4.5,
                reviews: 12,
                tags: ["wifi", "<b>tag</b>", "**bold**"],
                address: "<b>123</b> Tool Street",
            }),
            slug: slug("active", suffix),
            name: "Tool Active Cafe",
        }
        cafeIds.push(active.id)

        const second = {
            id: await insertCafe(client, {
                name: "Tool Second Cafe",
                slug: slug("second", suffix),
                rating: 4.5,
                reviews: 5,
            }),
            slug: slug("second", suffix),
            name: "Tool Second Cafe",
        }
        cafeIds.push(second.id)

        const third = {
            id: await insertCafe(client, {
                name: "Tool Third Cafe",
                slug: slug("third", suffix),
                rating: 4.2,
                reviews: 8,
                lat: 0.505,
                lng: 0.505,
            }),
            slug: slug("third", suffix),
            name: "Tool Third Cafe",
        }
        cafeIds.push(third.id)

        const testCafe = {
            id: await insertCafe(client, {
                name: "Tool Test Cafe Marker",
                slug: slug("testcafe", suffix),
                isTest: true,
                rating: 5,
                reviews: 99,
            }),
            slug: slug("testcafe", suffix),
            name: "Tool Test Cafe Marker",
        }
        cafeIds.push(testCafe.id)

        const draftCafe = {
            id: await insertCafe(client, {
                name: "Tool Draft Cafe Marker",
                slug: slug("draft", suffix),
                isPublished: false,
            }),
            slug: slug("draft", suffix),
            name: "Tool Draft Cafe Marker",
        }
        cafeIds.push(draftCafe.id)

        const inactiveCafe = {
            id: await insertCafe(client, {
                name: "Tool Inactive Cafe Marker",
                slug: slug("inactive", suffix),
                isActive: false,
            }),
            slug: slug("inactive", suffix),
            name: "Tool Inactive Cafe Marker",
        }
        cafeIds.push(inactiveCafe.id)

        const oversizedSlug = slug("oversized", suffix)
        const oversizedCafe = {
            id: await insertCafe(client, {
                name: "Overflowing " + "Cafe Name ".repeat(25),
                slug: oversizedSlug,
                address: "123 " + "Very Long Address Street ".repeat(20),
                description: "Description " + "with a great many words ".repeat(30),
                tags: Array.from({ length: 12 }, (_, index) =>
                    `tag-${index}-${"long".repeat(8)}`,
                ),
                lat: null,
                lng: null,
                rating: 4.8,
                reviews: 431,
            }),
            slug: oversizedSlug,
            name: "Overflowing " + "Cafe Name ".repeat(25),
        }
        cafeIds.push(oversizedCafe.id)

        const limitCafes: CafeFixture[] = []
        for (let index = 1; index <= 12; index += 1) {
            const limitSlug = slug("limit", suffix, index)
            const name = `LimitCap Cafe ${String(index).padStart(2, "0")}`
            const id = await insertCafe(client, {
                name,
                slug: limitSlug,
                lat: null,
                lng: null,
                rating: 4 + index / 100,
                reviews: index,
            })
            cafeIds.push(id)
            limitCafes.push({ id, slug: limitSlug, name })
        }

        const menuMarkerSlug = slug("menumarker", suffix)
        const menuMarker = {
            id: await insertCafe(client, {
                name: "Tool Menu Marker Cafe",
                slug: menuMarkerSlug,
                lat: null,
                lng: null,
            }),
            slug: menuMarkerSlug,
            name: "Tool Menu Marker Cafe",
        }
        cafeIds.push(menuMarker.id)
        await insertMenuItem(client, {
            cafeId: menuMarker.id,
            name: "MarkTool <b>Latte</b> **bold**",
            price: 180,
        })
        await insertMenuItem(client, {
            cafeId: menuMarker.id,
            name: "MarkTool Hidden",
            price: 999,
            isAvailable: false,
        })
        await insertMenuItem(client, {
            cafeId: testCafe.id,
            name: "MarkTool Test Cafe",
            price: 100,
        })
        await insertMenuItem(client, {
            cafeId: draftCafe.id,
            name: "MarkTool Draft Cafe",
            price: 110,
        })
        await insertMenuItem(client, {
            cafeId: inactiveCafe.id,
            name: "MarkTool Inactive Cafe",
            price: 120,
        })
        await insertMenuItem(client, {
            cafeId: active.id,
            name: "MarkTool Espresso",
            price: 120,
        })
        for (let index = 1; index <= 11; index += 1) {
            await insertMenuItem(client, {
                cafeId: menuMarker.id,
                name: `MenuCap Item ${String(index).padStart(2, "0")}`,
                price: 150 + index,
            })
        }

        const blogAuthorId = randomUUID()
        const blogAuthorUsername = `tool_private_${suffix}`
        userIds.push(blogAuthorId)
        await client.query(
            `INSERT INTO "user" (id, name, email, username, is_private)
             VALUES ($1, $2, $3, $4, true)`,
            [
                blogAuthorId,
                "Private Tool Author",
                `${blogAuthorId}@example.test`,
                blogAuthorUsername,
            ],
        )

        const blogPublishedAt = "2026-11-01T00:00:00.000Z"
        const blogWithCafeSlug = slug("blog-with-cafe", suffix)
        blogIds.push(
            await insertBlog(client, {
                authorId: blogAuthorId,
                cafeId: active.id,
                title: "MarkBlog Guide <b>bold</b>",
                slug: blogWithCafeSlug,
                status: "published",
                publishedAt: blogPublishedAt,
                excerpt:
                    "**Strong** excerpt <script>alert(1)</script> [site](https://example.com/path)",
                content: "Body html <div>content</div>",
            }),
        )

        const blogWithNullSlug = slug("blog-with-null", suffix)
        blogIds.push(
            await insertBlog(client, {
                authorId: blogAuthorId,
                cafeId: null,
                title: "MarkBlog Notebook",
                slug: blogWithNullSlug,
                status: "published",
                publishedAt: blogPublishedAt,
                excerpt: "Plain excerpt for the null cafe post",
                content: "Plain content",
            }),
        )

        const blogTestCafeSlug = slug("blog-testcafe", suffix)
        blogIds.push(
            await insertBlog(client, {
                authorId: blogAuthorId,
                cafeId: testCafe.id,
                title: "MarkBlog Test Cafe Post",
                slug: blogTestCafeSlug,
                status: "published",
                publishedAt: blogPublishedAt,
                excerpt: "Should never be visible",
                content: "Hidden because the cafe is a test cafe",
            }),
        )

        const blogDraftSlug = slug("blog-draft", suffix)
        blogIds.push(
            await insertBlog(client, {
                authorId: blogAuthorId,
                cafeId: null,
                title: "MarkBlog Draft Post",
                slug: blogDraftSlug,
                status: "draft",
                publishedAt: blogPublishedAt,
                excerpt: "Draft post should not be visible",
                content: "Draft content",
            }),
        )

        const blogTieASlug = slug("blog-tie-a", suffix)
        const blogTieBSlug = slug("blog-tie-b", suffix)
        blogIds.push(
            await insertBlog(client, {
                authorId: blogAuthorId,
                cafeId: null,
                title: "MarkBlog Tie A",
                slug: blogTieASlug,
                status: "published",
                publishedAt: "2026-10-01T00:00:00.000Z",
                excerpt: "Tie post A",
                content: "Tie post A content",
            }),
        )
        blogIds.push(
            await insertBlog(client, {
                authorId: blogAuthorId,
                cafeId: null,
                title: "MarkBlog Tie B",
                slug: blogTieBSlug,
                status: "published",
                publishedAt: "2026-10-01T00:00:00.000Z",
                excerpt: "Tie post B",
                content: "Tie post B content",
            }),
        )

        const blogCapSlug = slug("blog-cap", suffix)
        for (let index = 1; index <= 11; index += 1) {
            const entrySlug = `${blogCapSlug}-${String(index).padStart(2, "0")}`
            blogIds.push(
                await insertBlog(client, {
                    authorId: blogAuthorId,
                    cafeId: null,
                    title: `CapBlog Entry ${String(index).padStart(2, "0")}`,
                    slug: entrySlug,
                    status: "published",
                    publishedAt: `2026-09-${String(index).padStart(2, "0")}T00:00:00.000Z`,
                    excerpt: `Cap blog excerpt ${index}`,
                    content: `Cap blog content ${index}`,
                }),
            )
        }

        await client.end()
        return {
            fixture: {
                suffix,
                active,
                second,
                third,
                testCafe,
                draftCafe,
                inactiveCafe,
                oversizedCafe,
                limitCafes,
                menuMarker,
                blogAuthorId,
                blogAuthorUsername,
                blogWithCafe: blogWithCafeSlug,
                blogWithNullCafe: blogWithNullSlug,
                blogTestCafe: blogTestCafeSlug,
                blogDraft: blogDraftSlug,
                blogTieA: blogTieASlug,
                blogTieB: blogTieBSlug,
                blogCap: blogCapSlug,
            },
            cleanup,
        }
    } catch (error) {
        await client.end().catch(() => undefined)
        await cleanup().catch(() => undefined)
        throw error
    }
}
