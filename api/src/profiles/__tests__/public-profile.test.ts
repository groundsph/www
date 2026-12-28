import { afterAll, afterEach, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { Client } from "pg"

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

function rootEnvDatabaseUrl(): string | null {
    const envPath = path.resolve(import.meta.dir, "../../../../.env.local")
    if (!existsSync(envPath)) return null
    const raw = readFileSync(envPath, "utf8")
    return /^DATABASE_URL\s*=\s*"?([^"\n]+)"?/m.exec(raw)?.[1]?.trim() || null
}

async function reachableDatabaseUrl(): Promise<string | null> {
    const candidate = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? rootEnvDatabaseUrl()
    if (!candidate) return null
    try {
        const name = new URL(candidate).pathname.replace(/^\//, "")
        if (name === "groundsph" || !name) return null
    } catch {
        return null
    }
    const client = new Client({ connectionString: candidate, connectionTimeoutMillis: 2000 })
    try {
        await client.connect()
        await client.query("SELECT id, username, is_private FROM \"user\" LIMIT 0")
        return candidate
    } catch {
        return null
    } finally {
        await client.end().catch(() => {})
    }
}

const databaseUrl = await reachableDatabaseUrl()
if (databaseUrl) process.env.DATABASE_URL = databaseUrl

const { createApp } = await import("../../app")

type ErrorEnvelope = {
    error: { code: string; message: string; details: Record<string, unknown>; retryable: boolean }
    request_id: string
    server_time: string
}

function errorEnvelope(body: unknown): ErrorEnvelope["error"] {
    return (body as ErrorEnvelope).error
}

function sessionFor(userId: string, name = "Test User") {
    return {
        id: `session-${userId}`,
        userId,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        user: { id: userId, email: `${userId}@example.com`, name, image: null },
    }
}

function cookie(userId: string): string {
    return `better-auth.session_token=token-${userId}`
}

function makeApp() {
    return createApp({
        allowedOrigins: ["https://grounds.ph"],
        identity: {
            resolveSession: async (request: Request) => {
                const raw = request.headers.get("cookie") ?? ""
                const match = raw.match(/better-auth\.session_token=token-([^;]+)/)
                if (!match) return null
                return sessionFor(match[1]!)
            },
        },
    })
}

async function request(
    app: ReturnType<typeof makeApp>,
    pathname: string,
    options: { userId?: string; headers?: Record<string, string> } = {},
) {
    const headers: Record<string, string> = { ...(options.headers ?? {}) }
    if (options.userId) headers.cookie = cookie(options.userId)
    return app.handle(new Request(`http://localhost${pathname}`, { headers }))
}

const userIds: string[] = []
const cafeIds: string[] = []
const badgeDefinitionIds: string[] = []

const fixtureClient =
    databaseUrl === null ? null : new Client({ connectionString: databaseUrl })
if (fixtureClient) await fixtureClient.connect()

afterAll(async () => {
    await fixtureClient?.end().catch(() => {})
})

async function withClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    if (!fixtureClient) throw new Error("test database is unavailable")
    return fn(fixtureClient)
}

async function insertUser(input: {
    username?: string
    name?: string
    isPrivate?: boolean
    bio?: string
    role?: string
    dietaryAllergens?: string[]
    image?: string | null
} = {}): Promise<{ id: string; username: string }> {
    const id = randomUUID()
    const username = input.username ?? `u_${id.replace(/-/g, "").slice(-16)}`
    const name = input.name ?? `Name ${username}`
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO "user"
                (id, name, email, username, role, is_private, bio, image, dietary_allergens, profile_completed)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, true)`,
            [
                id,
                name,
                `${id}@example.com`,
                username,
                input.role ?? "user",
                input.isPrivate ?? false,
                input.bio ?? "Coffee explorer",
                input.image ?? null,
                input.dietaryAllergens ?? null,
            ],
        )
    })
    userIds.push(id)
    return { id, username }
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

async function insertReview(input: {
    userId: string
    cafeId: string
    comment?: string
    rating?: number
    createdAt?: string
    status?: string
}): Promise<string> {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO reviews
                (id, cafe_id, user_id, rating, comment, status, images, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
                id,
                input.cafeId,
                input.userId,
                input.rating ?? 5,
                input.comment ?? "Lovely coffee",
                input.status ?? "published",
                [`https://cdn.test/${id}.jpg`],
                input.createdAt ?? "2026-06-01T00:00:00.000Z",
            ],
        )
    })
    return id
}

async function insertCollection(input: {
    userId: string
    title?: string
    isPublic?: boolean
    createdAt?: string
}): Promise<string> {
    const id = randomUUID()
    const slug = `collection-${id.replace(/-/g, "").slice(-12)}`
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO collections
                (id, user_id, title, slug, description, cover_image, item_count, is_public, created_at)
             VALUES ($1, $2, $3, $4, 'A list', $5, 3, $6, $7)`,
            [
                id,
                input.userId,
                input.title ?? "Favourites",
                slug,
                `https://cdn.test/${slug}.jpg`,
                input.isPublic ?? true,
                input.createdAt ?? "2026-06-01T00:00:00.000Z",
            ],
        )
    })
    return id
}

async function insertCrawl(input: {
    userId: string
    title?: string
    isPublic?: boolean
    status?: string
    createdAt?: string
}): Promise<{ id: string; slug: string }> {
    const id = randomUUID()
    const slug = `crawl-${id.replace(/-/g, "").slice(-12)}`
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafe_crawls
                (id, user_id, title, slug, description, cover_image, status, is_public, item_count, created_at)
             VALUES ($1, $2, $3, $4, 'A route', $5, $6, $7, 2, $8)`,
            [
                id,
                input.userId,
                input.title ?? "Coffee crawls",
                slug,
                `https://cdn.test/${slug}.jpg`,
                input.status ?? "published",
                input.isPublic ?? true,
                input.createdAt ?? "2026-06-01T00:00:00.000Z",
            ],
        )
    })
    return { id, slug }
}

async function insertVisit(userId: string, cafeId: string, visitedAt: string): Promise<void> {
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafe_visits (id, user_id, cafe_id, visited_at)
             VALUES ($1, $2, $3, $4)`,
            [randomUUID(), userId, cafeId, visitedAt],
        )
    })
}

async function insertBadge(userId: string, name = "First Sip") {
    const badgeId = randomUUID()
    const assignmentId = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO badge_definitions (id, name, description, image_url, category, rarity)
             VALUES ($1, $2, 'A badge', 'https://cdn.test/badge.png', 'achievement', 'common')`,
            [badgeId, name],
        )
        await client.query(
            `INSERT INTO user_badges (id, user_id, badge_id, awarded_at, evidence_url)
             VALUES ($1, $2, $3, $4, 'https://cdn.test/evidence.png')`,
            [assignmentId, userId, badgeId, "2026-05-01T00:00:00.000Z"],
        )
    })
    badgeDefinitionIds.push(badgeId)
    return { badgeId, assignmentId }
}

async function insertContribution(userId: string, cafeId: string, createdAt = "2026-04-01T00:00:00.000Z") {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO contribution_logs (id, user_id, cafe_id, action_type, details, created_at)
             VALUES ($1, $2, $3, 'UPDATE', '{"field":"hours"}', $4)`,
            [id, userId, cafeId, createdAt],
        )
    })
    return id
}

async function insertFollow(followerId: string, followingId: string, createdAt: string): Promise<string> {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO user_follows (id, follower_id, following_id, created_at)
             VALUES ($1, $2, $3, $4)`,
            [id, followerId, followingId, createdAt],
        )
    })
    return id
}

afterEach(async () => {
    if (!databaseUrl) return
    const uniqueCafeIds = [...new Set(cafeIds.splice(0))]
    const uniqueUserIds = [...new Set(userIds.splice(0))]
    const uniqueBadgeIds = [...new Set(badgeDefinitionIds.splice(0))]
    await withClient(async (client) => {
        if (uniqueCafeIds.length > 0) {
            // Delete reviews first: the production database trigger
            // update_cafe_rating_stats() upserts a cafe_rating_stats row for
            // the review's cafe, which fails if the cafe was cascade-deleted
            // in the same statement.
            await client.query("DELETE FROM reviews WHERE cafe_id = ANY($1::uuid[])", [
                uniqueCafeIds,
            ])
            await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [uniqueCafeIds])
        }
        if (uniqueUserIds.length > 0) {
            await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [uniqueUserIds])
        }
        if (uniqueBadgeIds.length > 0) {
            await client.query("DELETE FROM badge_definitions WHERE id = ANY($1::uuid[])", [uniqueBadgeIds])
        }
    })
})

describe("public profiles", () => {
    test.skipIf(databaseUrl === null)(
        "[test] a visitor reads a person's profile, reviews, collections, crawls, visits, badges and contributions",
        async () => {
            const app = makeApp()
            const author = await insertUser({
                bio: "I review cafes",
                dietaryAllergens: ["milk"],
                image: "https://cdn.test/avatar.jpg",
            })
            const follower = await insertUser()
            const cafe = await insertCafe()
            const secondCafe = await insertCafe()
            await insertReview({ userId: author.id, cafeId: cafe.id, comment: "Great latte" })
            await insertCollection({ userId: author.id, title: "Public list", isPublic: true })
            await insertCollection({ userId: author.id, title: "Private list", isPublic: false })
            await insertCrawl({ userId: author.id, title: "Public crawl", isPublic: true, status: "published" })
            await insertCrawl({ userId: author.id, title: "Draft crawl", isPublic: true, status: "draft" })
            await insertVisit(author.id, cafe.id, "2026-06-01T00:00:00.000Z")
            await insertVisit(author.id, cafe.id, "2026-06-03T00:00:00.000Z")
            await insertVisit(author.id, secondCafe.id, "2026-06-02T00:00:00.000Z")
            const { badgeId } = await insertBadge(author.id, "First Sip")
            await insertContribution(author.id, cafe.id)
            await insertFollow(follower.id, author.id, "2026-06-05T00:00:00.000Z")

            const profileResponse = await request(app, `/v1/users/${author.username}`)
            expect(profileResponse.status).toBe(200)
            const profile = (await profileResponse.json()) as Record<string, unknown>
            expect(profile.id).toBe(author.id)
            expect(profile.username).toBe(author.username)
            expect(String(profile.display_name)).toContain("Name")
            expect(profile.bio).toBe("I review cafes")
            expect(profile.avatar_url).toBe("https://cdn.test/avatar.jpg")
            expect(profile.is_private).toBe(false)
            expect(Array.isArray(profile.badges)).toBe(true)
            expect((profile.badges as Array<Record<string, unknown>>)[0]?.badge_id).toBe(badgeId)
            expect("dietary_allergens" in profile).toBe(false)
            expect(JSON.stringify(profile)).not.toContain("milk")

            const reviewsResponse = await request(app, `/v1/users/${author.username}/reviews`)
            expect(reviewsResponse.status).toBe(200)
            const reviews = (await reviewsResponse.json()) as {
                data: Array<Record<string, unknown>>
                page: { limit: number }
            }
            expect(reviews.data).toHaveLength(1)
            expect(reviews.data[0]?.comment).toBe("Great latte")
            expect(reviews.data[0]?.is_liked).toBe(false)
            expect((reviews.data[0]?.cafe as Record<string, unknown>)?.slug).toBe(cafe.slug)
            expect(reviews.page.limit).toBe(20)

            const visitorCollections = await request(app, `/v1/users/${author.username}/collections`)
            expect(visitorCollections.status).toBe(200)
            const collections = (await visitorCollections.json()) as {
                data: Array<Record<string, unknown>>
            }
            expect(collections.data.map((c) => c.title)).toEqual(["Public list"])
            expect(collections.data[0]?.createdAt).toBe("2026-06-01T00:00:00.000Z")

            const ownerCollections = await request(app, `/v1/users/${author.username}/collections`, {
                userId: author.id,
            })
            expect(ownerCollections.status).toBe(200)
            const allCollections = (await ownerCollections.json()) as {
                data: Array<Record<string, unknown>>
            }
            expect(allCollections.data.map((c) => c.title).sort()).toEqual([
                "Private list",
                "Public list",
            ])

            const crawlsResponse = await request(app, `/v1/users/${author.username}/crawls`)
            expect(crawlsResponse.status).toBe(200)
            const crawls = (await crawlsResponse.json()) as { data: Array<Record<string, unknown>> }
            expect(crawls.data.map((c) => c.title)).toEqual(["Public crawl"])
            expect((crawls.data[0]?.author as Record<string, unknown>)?.id).toBe(author.id)

            const visitsResponse = await request(
                app,
                `/v1/users/${author.username}/visits?limit=1`,
            )
            expect(visitsResponse.status).toBe(200)
            const visits = (await visitsResponse.json()) as {
                data: Array<Record<string, unknown>>
                page: { next_cursor: string | null; has_more: boolean }
            }
            expect(visits.data).toHaveLength(1)
            expect(visits.data[0]?.cafeId).toBe(cafe.id)
            expect(visits.data[0]?.visitCount).toBe(2)
            expect(new Date(String(visits.data[0]?.lastVisit)).toISOString()).toBe(
                "2026-06-03T00:00:00.000Z",
            )
            expect(visits.page.has_more).toBe(true)
            const nextVisits = await request(
                app,
                `/v1/users/${author.username}/visits?limit=1&cursor=${visits.page.next_cursor}`,
            )
            expect(nextVisits.status).toBe(200)
            const nextVisitsBody = (await nextVisits.json()) as {
                data: Array<Record<string, unknown>>
            }
            expect(nextVisitsBody.data[0]?.cafeId).toBe(secondCafe.id)
            expect(nextVisitsBody.data[0]?.visitCount).toBe(1)

            const badgesResponse = await request(app, `/v1/users/${author.username}/badges`)
            expect(badgesResponse.status).toBe(200)
            const badges = (await badgesResponse.json()) as { data: Array<Record<string, unknown>> }
            expect(badges.data.map((b) => b.badge_id)).toEqual([badgeId])

            const contributionsResponse = await request(
                app,
                `/v1/users/${author.username}/contributions`,
            )
            expect(contributionsResponse.status).toBe(200)
            const contributions = (await contributionsResponse.json()) as {
                data: Array<Record<string, unknown>>
            }
            expect(contributions.data).toHaveLength(1)
            expect(contributions.data[0]?.action_type).toBe("UPDATE")
            expect((contributions.data[0]?.cafe as Record<string, unknown>)?.slug).toBe(cafe.slug)

            const countsResponse = await request(app, `/v1/users/${author.username}/follow-counts`)
            expect(countsResponse.status).toBe(200)
            expect(await countsResponse.json()).toEqual({ followers: 1, following: 0 })
        }
    )

    test.skipIf(databaseUrl === null)(
        "[test] a private profile returns a response byte-identical to a missing profile",
        async () => {
            const app = makeApp()
            const privateUser = await insertUser({
                username: `priv_${randomUUID().slice(0, 8)}`,
                isPrivate: true,
            })
            const stranger = await insertUser()
            const cafe = await insertCafe()
            await insertReview({ userId: privateUser.id, cafeId: cafe.id })
            const missingUsername = `missing_${randomUUID().slice(0, 8)}`

            const compare = async (suffix = "", userId?: string) => {
                const privateResponse = await request(
                    app,
                    `/v1/users/${privateUser.username}${suffix}`,
                    { userId },
                )
                const missingResponse = await request(
                    app,
                    `/v1/users/${missingUsername}${suffix}`,
                    { userId },
                )
                expect(privateResponse.status).toBe(missingResponse.status)
                expect(privateResponse.status).toBe(404)
                expect(privateResponse.headers.get("content-type")).toBe(
                    missingResponse.headers.get("content-type"),
                )
                const privateBody = (await privateResponse.json()) as ErrorEnvelope
                const missingBody = (await missingResponse.json()) as ErrorEnvelope
                expect(errorEnvelope(privateBody)).toEqual(errorEnvelope(missingBody))
                expect(errorEnvelope(privateBody).code).toBe("not_found")
            }

            await compare()
            await compare("", stranger.id)
            await compare("/reviews")
            await compare("/collections")
            await compare("/followers")
            await compare("/follow-counts", stranger.id)
            await compare("/profile-data")
            await compare("/profile-data", stranger.id)
        }
    )

    test.skipIf(databaseUrl === null)(
        "[test] an approved follower and the owner can read a private profile while a stranger and a pending requester cannot",
        async () => {
            const app = makeApp()
            const privateUser = await insertUser({
                username: `priv_${randomUUID().slice(0, 8)}`,
                isPrivate: true,
            })
            const approvedFollower = await insertUser()
            const stranger = await insertUser()
            const requester = await insertUser()
            const cafe = await insertCafe()
            await insertReview({ userId: privateUser.id, cafeId: cafe.id, comment: "Private review" })
            await insertFollow(approvedFollower.id, privateUser.id, "2026-06-10T00:00:00.000Z")
            await withClient(async (client) => {
                await client.query(
                    `INSERT INTO follow_requests (requester_id, target_id, status)
                     VALUES ($1, $2, 'pending')`,
                    [requester.id, privateUser.id],
                )
            })

            for (const userId of [undefined, stranger.id, requester.id]) {
                const denied = await request(app, `/v1/users/${privateUser.username}`, { userId })
                expect(denied.status).toBe(404)
                expect(errorEnvelope(await denied.json()).code).toBe("not_found")
            }

            for (const userId of [approvedFollower.id, privateUser.id]) {
                const allowed = await request(app, `/v1/users/${privateUser.username}`, { userId })
                expect(allowed.status).toBe(200)
                const body = (await allowed.json()) as Record<string, unknown>
                expect(body.id).toBe(privateUser.id)
                expect(body.is_private).toBe(true)
                if (userId === privateUser.id) {
                    expect("dietary_allergens" in body).toBe(false)
                }
            }

            const followerReviews = await request(app, `/v1/users/${privateUser.username}/reviews`, {
                userId: approvedFollower.id,
            })
            expect(followerReviews.status).toBe(200)
            const followerReviewsBody = (await followerReviews.json()) as { data: unknown[] }
            expect(followerReviewsBody.data).toHaveLength(1)
        }
    )

    test.skipIf(databaseUrl === null)(
        "[test] no endpoint accepts a caller-supplied viewer identity",
        async () => {
            const app = makeApp()
            const privateUser = await insertUser({
                username: `priv_${randomUUID().slice(0, 8)}`,
                isPrivate: true,
            })
            const approvedFollower = await insertUser()
            const stranger = await insertUser()
            const liker = await insertUser()
            await insertFollow(approvedFollower.id, privateUser.id, "2026-06-10T00:00:00.000Z")

            const publicAuthor = await insertUser()
            const cafe = await insertCafe()
            const reviewId = await insertReview({ userId: publicAuthor.id, cafeId: cafe.id })
            await withClient(async (client) => {
                await client.query(
                    `INSERT INTO review_interactions (id, review_id, user_id, interaction_type)
                     VALUES ($1, $2, $3, 'like')`,
                    [randomUUID(), reviewId, liker.id],
                )
            })

            const suffixes = [
                "",
                "/reviews",
                "/collections",
                "/crawls",
                "/visits",
                "/badges",
                "/contributions",
                "/followers",
                "/following",
                "/follow-counts",
                "/profile-data",
            ]
            const spoof = `viewerId=${approvedFollower.id}&viewer_id=${approvedFollower.id}&as_user=${approvedFollower.id}`
            for (const suffix of suffixes) {
                const anonymous = await request(
                    app,
                    `/v1/users/${privateUser.username}${suffix}?${spoof}`,
                    { headers: { "x-viewer-id": approvedFollower.id, "x-user-id": approvedFollower.id } },
                )
                expect(anonymous.status).toBe(404)
                const signedInStranger = await request(
                    app,
                    `/v1/users/${privateUser.username}${suffix}?${spoof}`,
                    {
                        userId: stranger.id,
                        headers: { "x-viewer-id": approvedFollower.id, "x-user-id": approvedFollower.id },
                    },
                )
                expect(signedInStranger.status).toBe(404)
            }

            const strangerReviews = await request(
                app,
                `/v1/users/${publicAuthor.username}/reviews?viewerId=${liker.id}&viewer_id=${liker.id}`,
                { userId: stranger.id, headers: { "x-viewer-id": liker.id } },
            )
            expect(strangerReviews.status).toBe(200)
            const strangerBody = (await strangerReviews.json()) as {
                data: Array<Record<string, unknown>>
            }
            expect(strangerBody.data[0]?.is_liked).toBe(false)

            const likerReviews = await request(app, `/v1/users/${publicAuthor.username}/reviews`, {
                userId: liker.id,
            })
            expect(likerReviews.status).toBe(200)
            const likerBody = (await likerReviews.json()) as { data: Array<Record<string, unknown>> }
            expect(likerBody.data[0]?.is_liked).toBe(true)
        }
    )

    test.skipIf(databaseUrl === null)(
        "[test] follower and following lists page with a stable cursor and respect privacy",
        async () => {
            const app = makeApp()
            const target = await insertUser()
            const publicFollowers: string[] = []
            for (let index = 0; index < 5; index += 1) {
                const follower = await insertUser()
                publicFollowers.push(follower.id)
                await insertFollow(follower.id, target.id, `2026-01-0${index + 1}T00:00:00.000Z`)
            }
            const privateFollower = await insertUser({ isPrivate: true })
            await insertFollow(privateFollower.id, target.id, "2026-01-09T00:00:00.000Z")

            const first = await request(app, `/v1/users/${target.username}/followers?limit=2`)
            expect(first.status).toBe(200)
            const firstBody = (await first.json()) as {
                data: Array<Record<string, unknown>>
                page: { next_cursor: string | null; has_more: boolean; limit: number }
            }
            expect(firstBody.page.limit).toBe(2)
            expect(firstBody.page.has_more).toBe(true)
            expect(typeof firstBody.page.next_cursor).toBe("string")

            // Insert mid-scroll; it must not duplicate or displace rows already seen.
            const late = await insertUser()
            await insertFollow(late.id, target.id, new Date().toISOString())

            const collected: Array<Record<string, unknown>> = [...firstBody.data]
            let cursor: string | null = firstBody.page.next_cursor
            let guard = 0
            while (cursor !== null && guard < 10) {
                guard += 1
                const page = await request(
                    app,
                    `/v1/users/${target.username}/followers?limit=2&cursor=${cursor}`,
                )
                expect(page.status).toBe(200)
                const pageBody = (await page.json()) as {
                    data: Array<Record<string, unknown>>
                    page: { next_cursor: string | null; has_more: boolean }
                }
                collected.push(...pageBody.data)
                cursor = pageBody.page.has_more ? pageBody.page.next_cursor : null
            }

            const ids = collected.map((row) => String(row.id))
            expect(new Set(ids).size).toBe(ids.length)
            expect(ids.sort()).toEqual([...publicFollowers].sort())
            expect(ids).not.toContain(privateFollower.id)
            expect(ids).not.toContain(late.id)

            const ownerFollowers = await request(
                app,
                `/v1/users/${target.username}/followers?limit=100`,
                { userId: target.id },
            )
            expect(ownerFollowers.status).toBe(200)
            const ownerBody = (await ownerFollowers.json()) as { data: Array<Record<string, unknown>> }
            expect(ownerBody.data.map((r) => r.id)).toContain(privateFollower.id)
            expect(ownerBody.data.map((r) => r.id)).toContain(late.id)

            const viewerWhoFollowsPrivate = await insertUser()
            await insertFollow(viewerWhoFollowsPrivate.id, privateFollower.id, "2026-02-01T00:00:00.000Z")
            const allowedFollowers = await request(
                app,
                `/v1/users/${target.username}/followers?limit=100`,
                { userId: viewerWhoFollowsPrivate.id },
            )
            expect(allowedFollowers.status).toBe(200)
            const allowedBody = (await allowedFollowers.json()) as { data: Array<Record<string, unknown>> }
            expect(allowedBody.data.map((r) => r.id)).toContain(privateFollower.id)

            const followingPublic = await insertUser()
            const followingPublic2 = await insertUser()
            const followingPrivate = await insertUser({ isPrivate: true })
            const followingDraft = await insertUser({ isPrivate: true })
            await insertFollow(target.id, followingPublic.id, "2026-01-01T00:00:00.000Z")
            await insertFollow(target.id, followingPrivate.id, "2026-01-02T00:00:00.000Z")
            await insertFollow(target.id, followingDraft.id, "2026-01-03T00:00:00.000Z")
            await insertFollow(target.id, followingPublic2.id, "2026-01-04T00:00:00.000Z")

            const anonymousFollowing = await request(
                app,
                `/v1/users/${target.username}/following?limit=1`,
            )
            expect(anonymousFollowing.status).toBe(200)
            const anonymousFollowingBody = (await anonymousFollowing.json()) as {
                data: Array<Record<string, unknown>>
                page: { next_cursor: string | null; has_more: boolean }
            }
            expect(anonymousFollowingBody.data).toHaveLength(1)
            expect(anonymousFollowingBody.page.has_more).toBe(true)
            const anonymousIds: string[] = anonymousFollowingBody.data.map((r) => String(r.id))
            cursor = anonymousFollowingBody.page.next_cursor
            while (cursor !== null) {
                const page = await request(
                    app,
                    `/v1/users/${target.username}/following?limit=1&cursor=${cursor}`,
                )
                const pageBody = (await page.json()) as {
                    data: Array<Record<string, unknown>>
                    page: { next_cursor: string | null; has_more: boolean }
                }
                anonymousIds.push(...pageBody.data.map((r) => String(r.id)))
                cursor = pageBody.page.has_more ? pageBody.page.next_cursor : null
            }
            expect(anonymousIds).toEqual([followingPublic2.id, followingPublic.id])

            const ownerFollowing = await request(
                app,
                `/v1/users/${target.username}/following?limit=100`,
                { userId: target.id },
            )
            const ownerFollowingBody = (await ownerFollowing.json()) as {
                data: Array<Record<string, unknown>>
            }
            expect(ownerFollowingBody.data.map((r) => r.id)).toEqual(
                expect.arrayContaining([followingPublic.id, followingPrivate.id, followingDraft.id]),
            )

            const invalidSort = await request(
                app,
                `/v1/users/${target.username}/followers?sort=updated`,
            )
            expect(invalidSort.status).toBe(422)
            const invalidCursor = await request(
                app,
                `/v1/users/${target.username}/followers?cursor=not-a-cursor`,
            )
            expect(invalidCursor.status).toBe(422)
        }
    )
})
