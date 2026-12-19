import { afterAll, afterEach, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { localDatabaseUrl } from "../../../__tests__/support"

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

function safeDatabaseUrl(raw: string | null): string | null {
    if (!raw) return null
    try {
        const database = decodeURIComponent(new URL(raw).pathname.replace(/^\//, ""))
        // Never run fixtures against the live production database.
        if (database === "groundsph") return null
    } catch {
        return null
    }
    return raw
}

const databaseUrl = safeDatabaseUrl(localDatabaseUrl())
if (databaseUrl) process.env.DATABASE_URL = databaseUrl

const { createApp } = await import("../../../app")

const PREFIX = `t41-${randomUUID().slice(0, 8)}`

async function withClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({ connectionString: databaseUrl! })
    await client.connect()
    try {
        return await fn(client)
    } finally {
        await client.end()
    }
}

async function databaseReachable(): Promise<boolean> {
    if (!databaseUrl) return false
    try {
        await withClient(async (client) => {
            await client.query("SELECT 1 FROM collections LIMIT 0")
            await client.query("SELECT 1 FROM cafe_crawls LIMIT 0")
        })
        return true
    } catch {
        return false
    }
}

const hasDatabase = await databaseReachable()

const userIds: string[] = []
const cafeIds: string[] = []

function buildApp() {
    return createApp({
        allowedOrigins: ["https://grounds.ph"],
        identity: {
            resolveSession: async (request: Request) => {
                const userId = request.headers.get("x-test-user")
                if (!userId) return null
                return {
                    id: `session-${userId}`,
                    userId,
                    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                    user: {
                        id: userId,
                        email: `${userId}@example.test`,
                        name: "Test Person",
                        image: null,
                    },
                }
            },
        },
    })
}

function authed(userId: string, init: RequestInit = {}): RequestInit {
    const headers = new Headers(init.headers)
    headers.set("content-type", "application/json")
    headers.set("x-test-user", userId)
    return { ...init, headers }
}

async function request(
    app: ReturnType<typeof createApp>,
    path: string,
    init: RequestInit = {},
): Promise<{ response: Response; body: unknown }> {
    const response = await app.handle(new Request(`http://localhost${path}`, init))
    const text = await response.text()
    let body: unknown = null
    try {
        body = text ? JSON.parse(text) : null
    } catch {
        body = text
    }
    return { response, body }
}

async function insertUser(): Promise<string> {
    const id = randomUUID()
    const username = `t41_${id.replace(/-/g, "").slice(-14)}`
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO "user" (id, name, email, username, role, is_private, profile_completed)
             VALUES ($1, $2, $3, $4, 'user', false, true)`,
            [id, `Person ${username}`, `${username}@example.test`, username],
        )
    })
    userIds.push(id)
    return id
}

async function insertCafe(options: { isTest?: boolean; isPublished?: boolean } = {}): Promise<{
    id: string
    slug: string
    name: string
}> {
    const id = randomUUID()
    const slug = `cafe-${id.replace(/-/g, "").slice(-12)}`
    const name = `Cafe ${slug}`
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafes
                (id, name, slug, thumbnail, address_display, city_municipality, province, region, price_level, is_test, is_published, is_active)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'mid', $9, $10, true)`,
            [
                id,
                name,
                slug,
                `https://cdn.test/${slug}.jpg`,
                "1 Test Street",
                "Cebu City",
                "Cebu",
                "Region VII",
                options.isTest ?? false,
                options.isPublished ?? true,
            ],
        )
    })
    cafeIds.push(id)
    return { id, slug, name }
}

interface SeedCollection {
    userId: string
    title?: string
    description?: string | null
    isPublic?: boolean
    itemCount?: number
    items?: Array<{ cafeId: string; note?: string }>
    createdAt?: string
    likes?: number
}

async function insertCollection(input: SeedCollection): Promise<{
    id: string
    slug: string
    title: string
}> {
    const id = randomUUID()
    const title = input.title ?? `Collection ${id.slice(0, 6)}`
    const slug = `collection-${id.replace(/-/g, "").slice(-12)}`
    const items = input.items ?? []
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO collections
                (id, user_id, title, slug, description, cover_image, items, item_count, is_public, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10::timestamptz, $10::timestamptz)`,
            [
                id,
                input.userId,
                title,
                slug,
                input.description ?? `${title} description`,
                `https://cdn.test/${slug}.jpg`,
                JSON.stringify(items),
                input.itemCount ?? items.length,
                input.isPublic ?? true,
                input.createdAt ?? new Date().toISOString(),
            ],
        )
        for (let index = 0; index < (input.likes ?? 0); index += 1) {
            const liker = randomUUID()
            const login = `t41_${liker.replace(/-/g, "").slice(-14)}`
            await client.query(
                `INSERT INTO "user" (id, name, email, username, role, is_private, profile_completed)
                 VALUES ($1, $2, $3, $4, 'user', false, true)`,
                [liker, `Person ${login}`, `${login}@example.test`, login],
            )
            userIds.push(liker)
            await client.query(
                `INSERT INTO collection_likes (collection_id, user_id) VALUES ($1, $2)`,
                [id, liker],
            )
        }
    })
    return { id, slug, title }
}

interface SeedCrawl {
    userId: string
    title?: string
    description?: string | null
    isPublic?: boolean
    status?: string
    itemCount?: number
    items?: Array<{ cafeId: string; sortOrder?: number; note?: string }>
    createdAt?: string
    saves?: number
}

async function insertCrawl(input: SeedCrawl): Promise<{
    id: string
    slug: string
    title: string
}> {
    const id = randomUUID()
    const title = input.title ?? `Crawl ${id.slice(0, 6)}`
    const slug = `crawl-${id.replace(/-/g, "").slice(-12)}`
    const items = input.items ?? []
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafe_crawls
                (id, user_id, title, slug, description, cover_image, status, is_public, item_count, saves_count, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7::crawl_status, $8, $9, $10, $11::timestamptz, $11::timestamptz)`,
            [
                id,
                input.userId,
                title,
                slug,
                input.description ?? `${title} description`,
                `https://cdn.test/${slug}.jpg`,
                input.status ?? "published",
                input.isPublic ?? true,
                input.itemCount ?? items.length,
                input.saves ?? 0,
                input.createdAt ?? new Date().toISOString(),
            ],
        )
        for (const [index, item] of items.entries()) {
            await client.query(
                `INSERT INTO cafe_crawl_items (crawl_id, cafe_id, sort_order, note)
                 VALUES ($1, $2, $3, $4)`,
                [id, item.cafeId, item.sortOrder ?? index, item.note ?? null],
            )
        }
    })
    return { id, slug, title }
}

afterEach(async () => {
    if (!databaseUrl) return
    const uniqueCafeIds = [...new Set(cafeIds.splice(0))]
    const uniqueUserIds = [...new Set(userIds.splice(0))]
    await withClient(async (client) => {
        if (uniqueCafeIds.length > 0) {
            await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [uniqueCafeIds])
        }
        if (uniqueUserIds.length > 0) {
            await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [uniqueUserIds])
        }
    })
})

afterAll(async () => {
    // Pool connections from the API module are released when the process exits.
})

type ListBody<T = Record<string, unknown>> = {
    data: T[]
    page: { next_cursor: string | null; has_more: boolean; limit: number }
}

describe("public collections and crawls", () => {
    test.skipIf(!hasDatabase)(
        "[test] a visitor pages through public collections with sort and search",
        async () => {
            const app = buildApp()
            const owner = await insertUser()
            const base = Date.parse("2026-06-01T00:00:00.000Z")
            const first = await insertCollection({
                userId: owner,
                title: "Morning ritual",
                itemCount: 1,
                description: "Best breakfast coffee",
                createdAt: new Date(base + 1000).toISOString(),
                likes: 1,
            })
            const second = await insertCollection({
                userId: owner,
                title: "Cebu crawl list",
                itemCount: 1,
                description: "Espresso bars",
                createdAt: new Date(base + 2000).toISOString(),
                likes: 2,
            })
            const third = await insertCollection({
                userId: owner,
                title: "Rainy day cafes",
                itemCount: 1,
                description: "Comfort drinks",
                createdAt: new Date(base + 3000).toISOString(),
                likes: 0,
            })
            await insertCollection({
                userId: owner,
                title: "Private notes",
                itemCount: 1,
                isPublic: false,
                createdAt: new Date(base + 4000).toISOString(),
            })
            await insertCollection({
                userId: owner,
                title: "Empty public list",
                itemCount: 0,
                createdAt: new Date(base + 5000).toISOString(),
            })

            const recentPage = await request(
                app,
                `/v1/community/collections?sort=recent&limit=2`,
            )
            expect(recentPage.response.status).toBe(200)
            const page1 = recentPage.body as ListBody<{ id: string; title: string }>
            expect(page1.data.map((row) => row.id)).toEqual([third.id, second.id])
            expect(page1.page.has_more).toBe(true)
            expect(page1.page.limit).toBe(2)
            expect(typeof page1.page.next_cursor).toBe("string")

            const nextPage = await request(
                app,
                `/v1/community/collections?sort=recent&limit=2&cursor=${encodeURIComponent(page1.page.next_cursor!)}`,
            )
            expect(nextPage.response.status).toBe(200)
            const page2 = nextPage.body as ListBody<{ id: string; title: string }>
            expect(page2.data.map((row) => row.id)).toEqual([first.id])
            expect(page2.page.has_more).toBe(false)

            const popular = await request(
                app,
                `/v1/community/collections?sort=popular&limit=10`,
            )
            expect(popular.response.status).toBe(200)
            const popularBody = popular.body as ListBody<{ id: string }>
            expect(popularBody.data.map((row) => row.id)).toEqual([
                second.id,
                first.id,
                third.id,
            ])

            const searched = await request(
                app,
                `/v1/community/collections?search=espresso&limit=10`,
            )
            expect(searched.response.status).toBe(200)
            const searchedBody = searched.body as ListBody<{ id: string }>
            expect(searchedBody.data.map((row) => row.id)).toEqual([second.id])

            const refusedSort = await request(app, `/v1/community/collections?sort=bogus`)
            expect(refusedSort.response.status).toBe(422)
        },
        30_000,
    )

    test.skipIf(!hasDatabase)(
        "[test] a visitor pages through public crawls with sort and search",
        async () => {
            const app = buildApp()
            const owner = await insertUser()
            const base = Date.parse("2026-06-02T00:00:00.000Z")
            const first = await insertCrawl({
                userId: owner,
                title: "Old route",
                description: "Classic stops",
                createdAt: new Date(base + 1000).toISOString(),
                saves: 1,
            })
            const second = await insertCrawl({
                userId: owner,
                title: "Sunset espresso route",
                description: "Golden hour stops",
                createdAt: new Date(base + 2000).toISOString(),
                saves: 3,
            })
            const third = await insertCrawl({
                userId: owner,
                title: "Hidden bars",
                description: "Speakeasy crawl",
                createdAt: new Date(base + 3000).toISOString(),
                saves: 0,
            })
            await insertCrawl({
                userId: owner,
                title: "Draft route",
                status: "draft",
                createdAt: new Date(base + 4000).toISOString(),
            })
            await insertCrawl({
                userId: owner,
                title: "Private route",
                isPublic: false,
                createdAt: new Date(base + 5000).toISOString(),
            })

            const recent = await request(app, `/v1/community/crawls?sort=recent&limit=2`)
            expect(recent.response.status).toBe(200)
            const page1 = recent.body as ListBody<{ id: string; title: string }>
            expect(page1.data.map((row) => row.id)).toEqual([third.id, second.id])
            expect(page1.page.has_more).toBe(true)

            const nextPage = await request(
                app,
                `/v1/community/crawls?sort=recent&limit=2&cursor=${encodeURIComponent(page1.page.next_cursor!)}`,
            )
            expect(nextPage.response.status).toBe(200)
            const page2 = nextPage.body as ListBody<{ id: string; title: string }>
            expect(page2.data.map((row) => row.id)).toEqual([first.id])
            expect(page2.page.has_more).toBe(false)

            const popular = await request(app, `/v1/community/crawls?sort=popular&limit=10`)
            expect(popular.response.status).toBe(200)
            const popularBody = popular.body as ListBody<{ id: string }>
            expect(popularBody.data.map((row) => row.id)).toEqual([
                second.id,
                first.id,
                third.id,
            ])

            const searched = await request(
                app,
                `/v1/community/crawls?search=sunset&limit=10`,
            )
            expect(searched.response.status).toBe(200)
            const searchedBody = searched.body as ListBody<{ id: string }>
            expect(searchedBody.data.map((row) => row.id)).toEqual([second.id])
        },
        30_000,
    )
})

type ErrorBody = {
    error: { code: string; message: string; details: Record<string, unknown>; retryable: boolean }
}

function errorBody(body: unknown): ErrorBody["error"] {
    return (body as ErrorBody).error
}

describe("collections: ownership, cafes and lifecycle", () => {
    test.skipIf(!hasDatabase)(
        "[test] a person creates, edits, reorders and deletes their own collection and is refused someone else's",
        async () => {
            const app = buildApp()
            const owner = await insertUser()
            const other = await insertUser()
            const cafeA = await insertCafe()
            const cafeB = await insertCafe()

            const anonymousCreate = await request(app, "/v1/community/collections", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ title: "Anonymous" }),
            })
            expect(anonymousCreate.response.status).toBe(401)
            expect(errorBody(anonymousCreate.body).code).toBe("unauthenticated")

            const created = await request(
                app,
                "/v1/community/collections",
                authed(owner, {
                    method: "POST",
                    body: JSON.stringify({
                        title: "My Cebu List",
                        description: "Places I love",
                        is_public: true,
                    }),
                }),
            )
            expect(created.response.status).toBe(201)
            const collection = created.body as {
                id: string
                slug: string
                title: string
            }
            expect(collection.title).toBe("My Cebu List")
            expect(typeof collection.id).toBe("string")
            expect(typeof collection.slug).toBe("string")

            const duplicateTitle = await request(
                app,
                "/v1/community/collections",
                authed(owner, {
                    method: "POST",
                    body: JSON.stringify({ title: "My Cebu List" }),
                }),
            )
            expect(duplicateTitle.response.status).toBe(201)
            const duplicate = duplicateTitle.body as { slug: string; id: string }
            expect(duplicate.slug).not.toBe(collection.slug)

            for (const [method, path, body] of [
                ["PATCH", `/v1/community/collections/${collection.id}`, { title: "Hijacked" }],
                ["DELETE", `/v1/community/collections/${collection.id}`, undefined],
                ["GET", `/v1/community/collections/${collection.id}/edit`, undefined],
                [
                    "POST",
                    `/v1/community/collections/${collection.id}/cafes`,
                    { cafe_id: cafeA.id },
                ],
                [
                    "DELETE",
                    `/v1/community/collections/${collection.id}/cafes/${cafeA.id}`,
                    undefined,
                ],
            ] as Array<[string, string, unknown]>) {
                const refused = await request(
                    app,
                    path,
                    authed(other, {
                        method,
                        body: body === undefined ? undefined : JSON.stringify(body),
                    }),
                )
                expect(refused.response.status).toBe(403)
                expect(errorBody(refused.body).code).toBe("forbidden")
            }

            const missing = await request(
                app,
                `/v1/community/collections/${randomUUID()}`,
                authed(owner, { method: "PATCH", body: JSON.stringify({ title: "Nope" }) }),
            )
            expect(missing.response.status).toBe(404)
            expect(errorBody(missing.body).code).toBe("not_found")

            const addedA = await request(
                app,
                `/v1/community/collections/${collection.id}/cafes`,
                authed(owner, {
                    method: "POST",
                    body: JSON.stringify({ cafe_id: cafeA.id, note: "First" }),
                }),
            )
            expect(addedA.response.status).toBe(200)
            const addedB = await request(
                app,
                `/v1/community/collections/${collection.id}/cafes`,
                authed(owner, {
                    method: "POST",
                    body: JSON.stringify({ cafe_id: cafeB.id, note: "Second" }),
                }),
            )
            expect(addedB.response.status).toBe(200)
            const duplicateAdd = await request(
                app,
                `/v1/community/collections/${collection.id}/cafes`,
                authed(owner, {
                    method: "POST",
                    body: JSON.stringify({ cafe_id: cafeA.id, note: "Again" }),
                }),
            )
            expect(duplicateAdd.response.status).toBe(200)
            expect((duplicateAdd.body as { already_exists: boolean }).already_exists).toBe(true)

            const edited = await request(
                app,
                `/v1/community/collections/${collection.id}`,
                authed(owner, {
                    method: "PATCH",
                    body: JSON.stringify({
                        title: "Renamed Collection",
                        description: "Updated description",
                        is_public: true,
                    }),
                }),
            )
            expect(edited.response.status).toBe(200)

            const editView = await request(
                app,
                `/v1/community/collections/${collection.id}/edit`,
                authed(owner),
            )
            expect(editView.response.status).toBe(200)
            const editBody = editView.body as {
                title: string
                description: string | null
                slug: string
                items: Array<{ cafeId?: string; cafe_id?: string; note?: string }>
            }
            expect(editBody.title).toBe("Renamed Collection")
            expect(editBody.description).toBe("Updated description")
            expect(editBody.items).toHaveLength(2)

            const reordered = await request(
                app,
                `/v1/community/collections/${collection.id}`,
                authed(owner, {
                    method: "PATCH",
                    body: JSON.stringify({
                        items: [
                            { cafe_id: cafeB.id, note: "Now first" },
                            { cafe_id: cafeA.id, note: "Now second" },
                        ],
                    }),
                }),
            )
            expect(reordered.response.status).toBe(200)

            const detail = await request(
                app,
                `/v1/community/collections/${editBody.slug}`,
            )
            expect(detail.response.status).toBe(200)
            const detailBody = detail.body as {
                id: string
                cafes: Array<{ id: string; slug: string }>
                item_count: number
            }
            expect(detailBody.id).toBe(collection.id)
            expect(detailBody.cafes.map((cafe) => cafe.id)).toEqual([cafeB.id, cafeA.id])
            expect(detailBody.item_count).toBe(2)

            const removed = await request(
                app,
                `/v1/community/collections/${collection.id}/cafes/${cafeA.id}`,
                authed(owner, { method: "DELETE" }),
            )
            expect(removed.response.status).toBe(200)
            const afterRemove = await request(app, `/v1/community/collections/${editBody.slug}`)
            expect(
                (afterRemove.body as { cafes: Array<{ id: string }> }).cafes.map(
                    (cafe) => cafe.id,
                ),
            ).toEqual([cafeB.id])

            const mine = await request(app, "/v1/me/collections", authed(owner))
            expect(mine.response.status).toBe(200)
            const mineBody = mine.body as ListBody<{ id: string; title: string }>
            expect(mineBody.data.map((row) => row.id)).toContain(collection.id)
            expect(mineBody.data.map((row) => row.id)).toContain(duplicate.id)

            const deleted = await request(
                app,
                `/v1/community/collections/${collection.id}`,
                authed(owner, { method: "DELETE" }),
            )
            expect(deleted.response.status).toBe(200)
            const gone = await request(
                app,
                `/v1/community/collections/${collection.id}/edit`,
                authed(owner),
            )
            expect(gone.response.status).toBe(404)
            const gonePublic = await request(app, `/v1/community/collections/${editBody.slug}`)
            expect(gonePublic.response.status).toBe(404)
        },
        30_000,
    )
})

describe("crawls: ownership and lifecycle", () => {
    test.skipIf(!hasDatabase)(
        "[test] a person creates, edits, reorders and deletes their own crawl and is refused someone else's",
        async () => {
            const app = buildApp()
            const owner = await insertUser()
            const other = await insertUser()
            const cafeA = await insertCafe()
            const cafeB = await insertCafe()

            const anonymous = await request(app, "/v1/community/crawls", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ title: "Anonymous" }),
            })
            expect(anonymous.response.status).toBe(401)

            const created = await request(
                app,
                "/v1/community/crawls",
                authed(owner, {
                    method: "POST",
                    body: JSON.stringify({
                        title: "Cebu Coffee Crawl",
                        description: "Two stops",
                        status: "published",
                        is_public: true,
                        items: [
                            { cafe_id: cafeA.id, note: "Start" },
                            { cafe_id: cafeB.id, note: "Finish" },
                        ],
                    }),
                }),
            )
            expect(created.response.status).toBe(201)
            const crawl = created.body as { id: string; slug: string; title: string }

            const byId = await request(app, `/v1/community/crawls/${crawl.id}`)
            expect(byId.response.status).toBe(200)
            expect(
                (byId.body as { items: Array<{ cafe_id?: string; cafeId?: string }> }).items.map(
                    (item) => item.cafe_id ?? item.cafeId,
                ),
            ).toEqual([cafeA.id, cafeB.id])

            const bySlug = await request(app, `/v1/community/crawls/slug/${crawl.slug}`)
            expect(bySlug.response.status).toBe(200)
            expect((bySlug.body as { id: string }).id).toBe(crawl.id)

            for (const [method, path, body] of [
                ["PATCH", `/v1/community/crawls/${crawl.id}`, { title: "Hijacked" }],
                [
                    "PUT",
                    `/v1/community/crawls/${crawl.id}/order`,
                    { items: [{ cafe_id: cafeA.id, sort_order: 0 }] },
                ],
                ["DELETE", `/v1/community/crawls/${crawl.id}`, undefined],
            ] as Array<[string, string, unknown]>) {
                const refused = await request(
                    app,
                    path,
                    authed(other, {
                        method,
                        body: body === undefined ? undefined : JSON.stringify(body),
                    }),
                )
                expect(refused.response.status).toBe(403)
                expect(errorBody(refused.body).code).toBe("forbidden")
            }

            const edited = await request(
                app,
                `/v1/community/crawls/${crawl.id}`,
                authed(owner, {
                    method: "PATCH",
                    body: JSON.stringify({ title: "Renamed Crawl", description: "New route" }),
                }),
            )
            expect(edited.response.status).toBe(200)

            const reordered = await request(
                app,
                `/v1/community/crawls/${crawl.id}/order`,
                authed(owner, {
                    method: "PUT",
                    body: JSON.stringify({
                        items: [
                            { cafe_id: cafeB.id, sort_order: 0 },
                            { cafe_id: cafeA.id, sort_order: 1 },
                        ],
                    }),
                }),
            )
            expect(reordered.response.status).toBe(200)
            const afterOrder = await request(app, `/v1/community/crawls/${crawl.id}`)
            expect(
                (
                    afterOrder.body as {
                        items: Array<{ cafe_id?: string; cafeId?: string }>
                    }
                ).items.map((item) => item.cafe_id ?? item.cafeId),
            ).toEqual([cafeB.id, cafeA.id])

            const replaceItems = await request(
                app,
                `/v1/community/crawls/${crawl.id}`,
                authed(owner, {
                    method: "PATCH",
                    body: JSON.stringify({
                        items: [{ cafe_id: cafeA.id, note: "Only stop" }],
                    }),
                }),
            )
            expect(replaceItems.response.status).toBe(200)
            const afterReplace = await request(app, `/v1/community/crawls/${crawl.id}`)
            const replacedBody = afterReplace.body as {
                title: string
                item_count: number
                items: Array<{ cafe_id?: string; cafeId?: string }>
            }
            expect(replacedBody.title).toBe("Renamed Crawl")
            expect(replacedBody.item_count).toBe(1)
            expect(
                replacedBody.items.map((item) => item.cafe_id ?? item.cafeId),
            ).toEqual([cafeA.id])

            const mine = await request(app, "/v1/me/crawls", authed(owner))
            expect(mine.response.status).toBe(200)
            expect(
                (mine.body as ListBody<{ id: string }>).data.map((row) => row.id),
            ).toContain(crawl.id)

            const deleted = await request(
                app,
                `/v1/community/crawls/${crawl.id}`,
                authed(owner, { method: "DELETE" }),
            )
            expect(deleted.response.status).toBe(200)
            const gone = await request(app, `/v1/community/crawls/${crawl.id}`)
            expect(gone.response.status).toBe(404)
        },
        30_000,
    )
})

describe("likes, saves and reports", () => {
    test.skipIf(!hasDatabase)(
        "[test] liking, saving and reporting are toggles or one-shot actions that do not double-count",
        async () => {
            const app = buildApp()
            const owner = await insertUser()
            const actor = await insertUser()
            const cafe = await insertCafe()

            const collection = await insertCollection({
                userId: owner,
                title: "Likeable list",
                itemCount: 1,
                items: [{ cafeId: cafe.id }],
            })
            const crawl = await insertCrawl({
                userId: owner,
                title: "Likeable crawl",
                items: [{ cafeId: cafe.id }],
            })

            const anonymousLike = await request(
                app,
                `/v1/community/collections/${collection.id}/like`,
                { method: "POST" },
            )
            expect(anonymousLike.response.status).toBe(401)

            const like1 = await request(
                app,
                `/v1/community/collections/${collection.id}/like`,
                authed(actor, { method: "POST" }),
            )
            expect(like1.response.status).toBe(200)
            expect((like1.body as { liked: boolean }).liked).toBe(true)
            const like2 = await request(
                app,
                `/v1/community/collections/${collection.id}/like`,
                authed(actor, { method: "POST" }),
            )
            expect(like2.response.status).toBe(200)
            expect((like2.body as { liked: boolean }).liked).toBe(false)
            const like3 = await request(
                app,
                `/v1/community/collections/${collection.id}/like`,
                authed(actor, { method: "POST" }),
            )
            expect((like3.body as { liked: boolean }).liked).toBe(true)
            const collectionLikeRows = await withClient(async (client) => {
                const result = await client.query<{ count: string }>(
                    `SELECT count(*)::text AS count FROM collection_likes WHERE collection_id = $1`,
                    [collection.id],
                )
                const likesCount = await client.query<{ likes_count: number }>(
                    `SELECT likes_count FROM collections WHERE id = $1`,
                    [collection.id],
                )
                return {
                    rows: Number(result.rows[0]?.count ?? 0),
                    counter: Number(likesCount.rows[0]?.likes_count ?? 0),
                }
            })
            expect(collectionLikeRows).toEqual({ rows: 1, counter: 1 })

            const viewerDetail = await request(
                app,
                `/v1/community/collections/${collection.slug}`,
                authed(actor),
            )
            expect((viewerDetail.body as { has_liked: boolean }).has_liked).toBe(true)
            expect((viewerDetail.body as { has_saved: boolean }).has_saved).toBe(false)
            expect((viewerDetail.body as { likes_count: number }).likes_count).toBe(1)

            const save1 = await request(
                app,
                `/v1/community/collections/${collection.id}/save`,
                authed(actor, { method: "POST" }),
            )
            expect(save1.response.status).toBe(200)
            expect((save1.body as { saved: boolean }).saved).toBe(true)
            const save2 = await request(
                app,
                `/v1/community/collections/${collection.id}/save`,
                authed(actor, { method: "POST" }),
            )
            expect(save2.response.status).toBe(200)
            expect((save2.body as { saved: boolean }).saved).toBe(false)
            const save3 = await request(
                app,
                `/v1/community/collections/${collection.id}/save`,
                authed(actor, { method: "POST" }),
            )
            expect((save3.body as { saved: boolean }).saved).toBe(true)

            const savedCollections = await request(
                app,
                "/v1/me/collections/saved",
                authed(actor),
            )
            expect(savedCollections.response.status).toBe(200)
            expect(
                (savedCollections.body as ListBody<{ id: string }>).data.map((row) => row.id),
            ).toContain(collection.id)

            const detached = await request(
                app,
                `/v1/community/collections/${collection.slug}`,
            )
            expect((detached.body as { likes_count: number }).likes_count).toBe(1)
            expect((detached.body as { saves_count: number }).saves_count).toBe(1)

            const viewerSavedDetail = await request(
                app,
                `/v1/community/collections/${collection.slug}`,
                authed(actor),
            )
            expect((viewerSavedDetail.body as { has_liked: boolean }).has_liked).toBe(true)
            expect((viewerSavedDetail.body as { has_saved: boolean }).has_saved).toBe(true)

            const crawlLike1 = await request(
                app,
                `/v1/community/crawls/${crawl.id}/like`,
                authed(actor, { method: "POST" }),
            )
            expect((crawlLike1.body as { liked: boolean }).liked).toBe(true)
            const crawlLike2 = await request(
                app,
                `/v1/community/crawls/${crawl.id}/like`,
                authed(actor, { method: "POST" }),
            )
            expect((crawlLike2.body as { liked: boolean }).liked).toBe(false)
            const crawlLike3 = await request(
                app,
                `/v1/community/crawls/${crawl.id}/like`,
                authed(actor, { method: "POST" }),
            )
            expect((crawlLike3.body as { liked: boolean }).liked).toBe(true)

            const crawlSave1 = await request(
                app,
                `/v1/community/crawls/${crawl.id}/save`,
                authed(actor, { method: "POST" }),
            )
            expect((crawlSave1.body as { saved: boolean }).saved).toBe(true)
            const crawlSave2 = await request(
                app,
                `/v1/community/crawls/${crawl.id}/save`,
                authed(actor, { method: "POST" }),
            )
            expect((crawlSave2.body as { saved: boolean }).saved).toBe(false)
            const crawlSave3 = await request(
                app,
                `/v1/community/crawls/${crawl.id}/save`,
                authed(actor, { method: "POST" }),
            )
            expect((crawlSave3.body as { saved: boolean }).saved).toBe(true)

            const savedCrawls = await request(app, "/v1/me/crawls/saved", authed(actor))
            expect(savedCrawls.response.status).toBe(200)
            expect(
                (savedCrawls.body as ListBody<{ id: string }>).data.map((row) => row.id),
            ).toContain(crawl.id)

            const crawlCounters = await withClient(async (client) => {
                const likes = await client.query<{ likes_count: number }>(
                    `SELECT likes_count FROM cafe_crawls WHERE id = $1`,
                    [crawl.id],
                )
                const saves = await client.query<{ saves_count: number }>(
                    `SELECT saves_count FROM cafe_crawls WHERE id = $1`,
                    [crawl.id],
                )
                const likeRows = await client.query<{ count: string }>(
                    `SELECT count(*)::text AS count FROM cafe_crawl_likes WHERE crawl_id = $1`,
                    [crawl.id],
                )
                const saveRows = await client.query<{ count: string }>(
                    `SELECT count(*)::text AS count FROM cafe_crawl_saves WHERE crawl_id = $1`,
                    [crawl.id],
                )
                return {
                    likes: Number(likes.rows[0]?.likes_count ?? 0),
                    saves: Number(saves.rows[0]?.saves_count ?? 0),
                    likeRows: Number(likeRows.rows[0]?.count ?? 0),
                    saveRows: Number(saveRows.rows[0]?.count ?? 0),
                }
            })
            expect(crawlCounters).toEqual({
                likes: 1,
                saves: 1,
                likeRows: 1,
                saveRows: 1,
            })

            const selfReport = await request(
                app,
                `/v1/community/crawls/${crawl.id}/report`,
                authed(owner, {
                    method: "POST",
                    body: JSON.stringify({ reason: "spam" }),
                }),
            )
            expect(selfReport.response.status).toBe(403)

            const report1 = await request(
                app,
                `/v1/community/crawls/${crawl.id}/report`,
                authed(actor, {
                    method: "POST",
                    body: JSON.stringify({ reason: "spam", details: "Looks promotional" }),
                }),
            )
            expect(report1.response.status).toBe(200)
            expect((report1.body as { reported: boolean }).reported).toBe(true)
            const report2 = await request(
                app,
                `/v1/community/crawls/${crawl.id}/report`,
                authed(actor, {
                    method: "POST",
                    body: JSON.stringify({ reason: "spam", details: "Duplicate report" }),
                }),
            )
            expect(report2.response.status).toBe(200)
            expect((report2.body as { reported: boolean }).reported).toBe(true)
            expect((report2.body as { already_reported: boolean }).already_reported).toBe(true)
            const reportRows = await withClient(async (client) => {
                const result = await client.query<{ count: string }>(
                    `SELECT count(*)::text AS count FROM cafe_crawl_reports
                     WHERE crawl_id = $1 AND reporter_id = $2`,
                    [crawl.id, actor],
                )
                return Number(result.rows[0]?.count ?? 0)
            })
            expect(reportRows).toBe(1)
        },
        30_000,
    )
})

describe("test cafe visibility", () => {
    test.skipIf(!hasDatabase)(
        "[test] a collection's member cafes exclude Test cafes for a visitor",
        async () => {
            const app = buildApp()
            const owner = await insertUser()
            const publicCafe = await insertCafe()
            const testCafe = await insertCafe({ isTest: true })
            const collection = await insertCollection({
                userId: owner,
                title: "Mixed list",
                items: [{ cafeId: publicCafe.id }, { cafeId: testCafe.id }],
            })

            const detail = await request(
                app,
                `/v1/community/collections/${collection.slug}`,
            )
            expect(detail.response.status).toBe(200)
            const cafes = (detail.body as { cafes: Array<{ id: string; slug: string }> })
                .cafes
            expect(cafes.map((cafe) => cafe.id)).toEqual([publicCafe.id])
            expect(cafes.some((cafe) => cafe.id === testCafe.id)).toBe(false)

            const crawl = await insertCrawl({
                userId: owner,
                title: "Mixed crawl",
                items: [{ cafeId: publicCafe.id }, { cafeId: testCafe.id }],
            })
            const crawlDetail = await request(app, `/v1/community/crawls/${crawl.id}`)
            expect(crawlDetail.response.status).toBe(200)
            const crawlItems = (
                crawlDetail.body as { items: Array<{ cafe_id?: string; cafeId?: string }> }
            ).items
            expect(crawlItems.map((item) => item.cafe_id ?? item.cafeId)).toEqual([
                publicCafe.id,
            ])
        },
        30_000,
    )
})
