import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { localDatabaseUrl } from "./support"

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

async function reachable(url: string | null): Promise<string | null> {
    if (!url) return null
    try {
        const database = new URL(url).pathname.replace(/^\//, "")
        // Never run fixtures against the live production database.
        if (database === "groundsph") return null
    } catch {
        return null
    }
    const client = new Client({ connectionString: url, connectionTimeoutMillis: 2000 })
    try {
        await client.connect()
        await client.query(
            "SELECT username FROM \"user\" LIMIT 0",
        )
        await client.query("SELECT id FROM notifications LIMIT 0")
        await client.query("SELECT id FROM user_follows LIMIT 0")
        await client.query("SELECT id FROM follow_requests LIMIT 0")
        return url
    } catch {
        return null
    } finally {
        await client.end().catch(() => {})
    }
}

const liveDatabaseUrl = await reachable(localDatabaseUrl())
if (liveDatabaseUrl) process.env.DATABASE_URL = liveDatabaseUrl

const { createApp } = await import("../app")

const TRUSTED_ORIGIN = "https://grounds.ph"

type ErrorEnvelope = {
    error: { code: string; message: string; details: Record<string, unknown> }
    request_id: string
    server_time: string
}

interface TestUser {
    id: string
    username: string
    name: string
}

const createdUserIds: string[] = []
const createdCafeIds: string[] = []
let client: Client | null = null

async function dbClient(): Promise<Client> {
    if (!client) {
        client = new Client({ connectionString: liveDatabaseUrl! })
        await client.connect()
    }
    return client
}

async function createUser(options: { isPrivate?: boolean; name?: string } = {}): Promise<TestUser> {
    const id = randomUUID()
    const username = `t37_${id.replace(/-/g, "").slice(-14)}`
    const name = options.name ?? `Ticket 37 ${id.slice(0, 8)}`
    const db = await dbClient()
    await db.query(
        `INSERT INTO "user"
            (id, name, email, username, role, is_private, profile_completed)
         VALUES ($1, $2, $3, $4, 'user', $5, true)`,
        [id, name, `${username}@example.com`, username, options.isPrivate ?? false],
    )
    createdUserIds.push(id)
    return { id, username, name }
}

async function createCafe(options: {
    isTest?: boolean
    isPublished?: boolean
    isActive?: boolean
    name?: string
} = {}): Promise<{ id: string; name: string; slug: string }> {
    const id = randomUUID()
    const suffix = id.replace(/-/g, "").slice(-12)
    const name = options.name ?? `Cafe ${suffix}`
    const slug = `t37-cafe-${suffix}`
    const db = await dbClient()
    await db.query(
        `INSERT INTO cafes
            (id, name, slug, address_display, city_municipality, province, region,
             price_level, is_test, is_published, is_active)
         VALUES ($1, $2, $3, '1 Test Street', 'Manila', 'Metro Manila', 'NCR',
                 'budget', $4, $5, $6)`,
        [
            id,
            name,
            slug,
            options.isTest ?? false,
            options.isPublished ?? true,
            options.isActive ?? true,
        ],
    )
    createdCafeIds.push(id)
    return { id, name, slug }
}

async function seedNotification(
    userId: string,
    options: { title?: string; read?: boolean; createdAt?: Date } = {},
): Promise<string> {
    const db = await dbClient()
    const id = randomUUID()
    await db.query(
        `INSERT INTO notifications (id, user_id, type, title, message, data, read, created_at)
         VALUES ($1, $2, 'test', $3, $4, $5, $6, $7)`,
        [
            id,
            userId,
            options.title ?? `Notification ${id.slice(0, 8)}`,
            "Message body",
            JSON.stringify({ ref: id }),
            options.read ?? false,
            options.createdAt ?? new Date(),
        ],
    )
    return id
}

async function seedVisit(
    userId: string,
    cafeId: string,
    visitedAt: Date,
    companions: string[] = [],
): Promise<string> {
    const db = await dbClient()
    const id = randomUUID()
    await db.query(
        `INSERT INTO cafe_visits (id, user_id, cafe_id, visited_at, companions)
         VALUES ($1, $2, $3, $4, $5)`,
        [id, userId, cafeId, visitedAt, companions],
    )
    return id
}

function makeApp() {
    const tokens = new Map<string, string>()
    const security = {
        tokens,
        resolveSession: async (request: Request) => {
            const cookie = request.headers.get("cookie") ?? ""
            const match = cookie.match(/(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=([^;]+)/)
            if (!match) return null
            const userId = tokens.get(match[1]!)
            if (!userId) return null
            return {
                id: `session-${userId}`,
                userId,
                expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                user: {
                    id: userId,
                    email: `${userId}@example.com`,
                    name: userId,
                    image: null,
                },
            }
        },
    }
    const app = createApp({
        allowedOrigins: [TRUSTED_ORIGIN],
        identity: { resolveSession: security.resolveSession },
    })
    function authHeaders(user: TestUser, extra: Record<string, string> = {}) {
        const token = `t-${user.id}`
        tokens.set(token, user.id)
        return {
            cookie: `better-auth.session_token=${token}`,
            origin: TRUSTED_ORIGIN,
            ...extra,
        }
    }
    async function request(
        method: string,
        path: string,
        user?: TestUser,
        body?: unknown,
    ) {
        const headers: Record<string, string> = {}
        if (user) Object.assign(headers, authHeaders(user))
        if (body !== undefined) headers["content-type"] = "application/json"
        return app.handle(
            new Request(`http://localhost${path}`, {
                method,
                headers,
                body: body === undefined ? undefined : JSON.stringify(body),
            }),
        )
    }
    return { app, request }
}

beforeEach(() => {
    createdUserIds.length = 0
    createdCafeIds.length = 0
})

afterEach(async () => {
    if (!client) return
    if (createdUserIds.length > 0) {
        await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [createdUserIds])
    }
    if (createdCafeIds.length > 0) {
        await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [createdCafeIds])
    }
})

describe("me notifications", () => {
    test.skipIf(liveDatabaseUrl === null)(
        "reads only the caller's own notifications, and no endpoint accepts a user identifier",
        async () => {
            const alice = await createUser()
            const bob = await createUser()
            const aliceNote = await seedNotification(alice.id, {
                title: "Alice note",
                createdAt: new Date("2026-01-01T00:00:00Z"),
            })
            const bobNote = await seedNotification(bob.id, {
                title: "Bob note",
                createdAt: new Date("2026-01-02T00:00:00Z"),
            })

            const { request } = makeApp()

            const anonymous = await request("GET", "/v1/me/notifications")
            expect(anonymous.status).toBe(401)
            expect(((await anonymous.json()) as ErrorEnvelope).error.code).toBe("unauthenticated")

            const response = await request(
                "GET",
                `/v1/me/notifications?user_id=${bob.id}&userId=${bob.id}`,
                alice,
            )
            expect(response.status).toBe(200)
            const body = (await response.json()) as {
                data: Array<{ id: string; title: string; read: boolean }>
                page: { limit: number }
            }
            expect(body.data.map((row) => row.id)).toEqual([aliceNote])
            expect(body.data.some((row) => row.id === bobNote)).toBe(false)
            expect(body.data[0]?.read).toBe(false)

            // A body-scoped identifier on a read endpoint is likewise ignored.
            const readAttempt = await request(
                "POST",
                `/v1/me/notifications/${bobNote}/read`,
                alice,
                { user_id: bob.id, userId: bob.id },
            )
            expect(readAttempt.status).toBe(404)
            expect(((await readAttempt.json()) as ErrorEnvelope).error.code).toBe("not_found")

            const db = await dbClient()
            const bobRow = await db.query(
                "SELECT read FROM notifications WHERE id = $1",
                [bobNote],
            )
            expect(bobRow.rows[0].read).toBe(false)

            // Bob still sees his own notification unread.
            const bobList = await request("GET", "/v1/me/notifications", bob)
            expect(bobList.status).toBe(200)
            const bobBody = (await bobList.json()) as { data: Array<{ id: string; read: boolean }> }
            expect(bobBody.data.map((row) => row.id)).toEqual([bobNote])
            expect(bobBody.data[0]?.read).toBe(false)
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "marks one notification read and then all read, with the unread count agreeing",
        async () => {
            const alice = await createUser()
            const first = await seedNotification(alice.id, {
                title: "First",
                createdAt: new Date("2026-01-01T00:00:00Z"),
            })
            const second = await seedNotification(alice.id, {
                title: "Second",
                createdAt: new Date("2026-01-02T00:00:00Z"),
            })
            const third = await seedNotification(alice.id, {
                title: "Third",
                createdAt: new Date("2026-01-03T00:00:00Z"),
            })

            const { request } = makeApp()

            const initialCount = await request("GET", "/v1/me/notifications/unread-count", alice)
            expect(initialCount.status).toBe(200)
            expect(await initialCount.json()).toEqual({ count: 3 })

            const markOne = await request(
                "POST",
                `/v1/me/notifications/${second}/read`,
                alice,
            )
            expect(markOne.status).toBe(200)
            expect(await markOne.json()).toEqual({ id: second, read: true })

            const afterOne = await request("GET", "/v1/me/notifications/unread-count", alice)
            expect(await afterOne.json()).toEqual({ count: 2 })

            const list = await request("GET", "/v1/me/notifications", alice)
            const listBody = (await list.json()) as {
                data: Array<{ id: string; read: boolean }>
            }
            expect(listBody.data.map((row) => row.id)).toEqual([third, second, first])
            expect(listBody.data.find((row) => row.id === second)?.read).toBe(true)
            expect(listBody.data.find((row) => row.id === first)?.read).toBe(false)

            // Marking the same one again is idempotent.
            const markAgain = await request(
                "POST",
                `/v1/me/notifications/${second}/read`,
                alice,
            )
            expect(markAgain.status).toBe(200)

            const markAll = await request("POST", "/v1/me/notifications/read-all", alice)
            expect(markAll.status).toBe(200)
            expect(await markAll.json()).toEqual({ updated_count: 2 })

            const afterAll = await request("GET", "/v1/me/notifications/unread-count", alice)
            expect(await afterAll.json()).toEqual({ count: 0 })

            const finalList = await request("GET", "/v1/me/notifications", alice)
            const finalBody = (await finalList.json()) as {
                data: Array<{ id: string; read: boolean }>
            }
            expect(finalBody.data.every((row) => row.read)).toBe(true)

            const missing = await request(
                "POST",
                `/v1/me/notifications/${randomUUID()}/read`,
                alice,
            )
            expect(missing.status).toBe(404)
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "pages notifications with a stable keyset cursor and refuses a mismatched sort",
        async () => {
            const alice = await createUser()
            const first = await seedNotification(alice.id, {
                title: "Oldest",
                createdAt: new Date("2026-01-01T00:00:00Z"),
            })
            const second = await seedNotification(alice.id, {
                title: "Middle",
                createdAt: new Date("2026-01-02T00:00:00Z"),
            })
            const third = await seedNotification(alice.id, {
                title: "Newest",
                createdAt: new Date("2026-01-03T00:00:00Z"),
            })

            const { request } = makeApp()
            const pageOne = await request(
                "GET",
                "/v1/me/notifications?limit=2",
                alice,
            )
            expect(pageOne.status).toBe(200)
            const firstBody = (await pageOne.json()) as {
                data: Array<{ id: string }>
                page: { next_cursor: string | null; has_more: boolean; limit: number }
            }
            expect(firstBody.data.map((row) => row.id)).toEqual([third, second])
            expect(firstBody.page.has_more).toBe(true)
            expect(firstBody.page.limit).toBe(2)
            expect(typeof firstBody.page.next_cursor).toBe("string")

            const pageTwo = await request(
                "GET",
                `/v1/me/notifications?limit=2&cursor=${firstBody.page.next_cursor}`,
                alice,
            )
            expect(pageTwo.status).toBe(200)
            const secondBody = (await pageTwo.json()) as {
                data: Array<{ id: string }>
                page: { next_cursor: string | null; has_more: boolean }
            }
            expect(secondBody.data.map((row) => row.id)).toEqual([first])
            expect(secondBody.page.has_more).toBe(false)
            expect(secondBody.page.next_cursor).toBeNull()

            const wrongSort = await request(
                "GET",
                `/v1/me/notifications?sort=oldest&cursor=${firstBody.page.next_cursor}`,
                alice,
            )
            expect(wrongSort.status).toBe(422)
            expect(((await wrongSort.json()) as ErrorEnvelope).error.code).toBe(
                "validation_failed",
            )
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "an empty notification list is an empty list, not an error",
        async () => {
            const alice = await createUser()
            const { request } = makeApp()
            const response = await request("GET", "/v1/me/notifications", alice)
            expect(response.status).toBe(200)
            const body = (await response.json()) as {
                data: unknown[]
                page: { has_more: boolean; next_cursor: string | null; limit: number }
            }
            expect(body.data).toEqual([])
            expect(body.page.has_more).toBe(false)
            expect(body.page.next_cursor).toBeNull()

            const count = await request("GET", "/v1/me/notifications/unread-count", alice)
            expect(await count.json()).toEqual({ count: 0 })
        },
    )
})

describe("follows and follow requests", () => {
    test.skipIf(liveDatabaseUrl === null)(
        "following a private profile creates a request rather than a follow",
        async () => {
            const requester = await createUser()
            const privateTarget = await createUser({ isPrivate: true })
            const publicTarget = await createUser({ isPrivate: false })

            const { request } = makeApp()

            const privateFollow = await request(
                "POST",
                `/v1/users/${privateTarget.username}/follow`,
                requester,
            )
            expect(privateFollow.status).toBe(200)
            const privateBody = (await privateFollow.json()) as {
                following: boolean
                requires_approval: boolean
                request_id: string | null
            }
            expect(privateBody.following).toBe(false)
            expect(privateBody.requires_approval).toBe(true)
            expect(typeof privateBody.request_id).toBe("string")

            const db = await dbClient()
            const privateFollowRows = await db.query(
                `SELECT id FROM user_follows
                  WHERE follower_id = $1 AND following_id = $2`,
                [requester.id, privateTarget.id],
            )
            expect(privateFollowRows.rowCount).toBe(0)
            const privateRequestRows = await db.query(
                `SELECT id, status FROM follow_requests
                  WHERE requester_id = $1 AND target_id = $2`,
                [requester.id, privateTarget.id],
            )
            expect(privateRequestRows.rowCount).toBe(1)
            expect(privateRequestRows.rows[0].status).toBe("pending")
            expect(privateRequestRows.rows[0].id).toBe(privateBody.request_id)

            const publicFollow = await request(
                "POST",
                `/v1/users/${publicTarget.username}/follow`,
                requester,
            )
            expect(publicFollow.status).toBe(200)
            const publicBody = (await publicFollow.json()) as {
                following: boolean
                requires_approval: boolean
                request_id: string | null
            }
            expect(publicBody.following).toBe(true)
            expect(publicBody.requires_approval).toBe(false)
            expect(publicBody.request_id).toBeNull()

            const publicFollowRows = await db.query(
                `SELECT id FROM user_follows
                  WHERE follower_id = $1 AND following_id = $2`,
                [requester.id, publicTarget.id],
            )
            expect(publicFollowRows.rowCount).toBe(1)

            const selfFollow = await request(
                "POST",
                `/v1/users/${requester.username}/follow`,
                requester,
            )
            expect(selfFollow.status).toBe(422)
            expect(((await selfFollow.json()) as ErrorEnvelope).error.code).toBe(
                "validation_failed",
            )

            const missingTarget = await request(
                "POST",
                "/v1/users/no_such_user_ticket_37/follow",
                requester,
            )
            expect(missingTarget.status).toBe(404)

            const anonymous = await request(
                "POST",
                `/v1/users/${publicTarget.username}/follow`,
            )
            expect(anonymous.status).toBe(401)

            const unfollow = await request(
                "DELETE",
                `/v1/users/${publicTarget.username}/follow`,
                requester,
            )
            expect(unfollow.status).toBe(200)
            const afterUnfollow = await db.query(
                `SELECT id FROM user_follows
                  WHERE follower_id = $1 AND following_id = $2`,
                [requester.id, publicTarget.id],
            )
            expect(afterUnfollow.rowCount).toBe(0)
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "accepting and declining follow requests updates the request and follow counts",
        async () => {
            const target = await createUser({ isPrivate: true })
            const requesterA = await createUser()
            const requesterB = await createUser()

            const maker = makeApp()
            await maker.request(
                "POST",
                `/v1/users/${target.username}/follow`,
                requesterA,
            )
            await maker.request(
                "POST",
                `/v1/users/${target.username}/follow`,
                requesterB,
            )

            const initialRequests = await maker.request(
                "GET",
                "/v1/me/follow-requests",
                target,
            )
            expect(initialRequests.status).toBe(200)
            const initialBody = (await initialRequests.json()) as {
                data: Array<{
                    id: string
                    requester: { id: string; username: string; display_name: string }
                }>
                page: { has_more: boolean }
            }
            expect(initialBody.data).toHaveLength(2)
            expect(initialBody.data.map((row) => row.requester.id).sort()).toEqual(
                [requesterA.id, requesterB.id].sort(),
            )

            const initialCount = await maker.request(
                "GET",
                "/v1/me/follow-requests/count",
                target,
            )
            expect(initialCount.status).toBe(200)
            expect(await initialCount.json()).toEqual({ count: 2 })

            const requestA = initialBody.data.find(
                (row) => row.requester.id === requesterA.id,
            )!
            const requestB = initialBody.data.find(
                (row) => row.requester.id === requesterB.id,
            )!

            const accept = await maker.request(
                "POST",
                `/v1/me/follow-requests/${requestA.id}/accept`,
                target,
            )
            expect(accept.status).toBe(200)
            expect(await accept.json()).toEqual({ id: requestA.id, status: "accepted" })

            const afterAcceptCount = await maker.request(
                "GET",
                "/v1/me/follow-requests/count",
                target,
            )
            expect(await afterAcceptCount.json()).toEqual({ count: 1 })

            // A private profile's follow counts are indistinguishable from a
            // missing profile for anyone the owner has not approved.
            const anonymousPrivateCounts = await maker.request(
                "GET",
                `/v1/users/${target.username}/follow-counts`,
            )
            expect(anonymousPrivateCounts.status).toBe(404)
            const missingProfileCounts = await maker.request(
                "GET",
                "/v1/users/no_such_user_ticket_37/follow-counts",
            )
            expect(missingProfileCounts.status).toBe(404)

            const targetCounts = await maker.request(
                "GET",
                `/v1/users/${target.username}/follow-counts`,
                requesterA,
            )
            expect(targetCounts.status).toBe(200)
            expect(await targetCounts.json()).toEqual({ followers: 1, following: 0 })

            const requesterACounts = await maker.request(
                "GET",
                `/v1/users/${requesterA.username}/follow-counts`,
            )
            expect(requesterACounts.status).toBe(200)
            expect(await requesterACounts.json()).toEqual({ followers: 0, following: 1 })

            const relationship = await maker.request(
                "GET",
                `/v1/users/${target.username}/follow-relationship`,
                requesterA,
            )
            expect(relationship.status).toBe(200)
            expect(await relationship.json()).toEqual({
                is_following: true,
                is_follower: false,
                has_pending_request: false,
                is_private: true,
            })

            const decline = await maker.request(
                "POST",
                `/v1/me/follow-requests/${requestB.id}/decline`,
                target,
            )
            expect(decline.status).toBe(200)
            expect(await decline.json()).toEqual({ id: requestB.id, status: "declined" })

            const afterDeclineCount = await maker.request(
                "GET",
                "/v1/me/follow-requests/count",
                target,
            )
            expect(await afterDeclineCount.json()).toEqual({ count: 0 })

            const targetCountsAfterAnonymous = await maker.request(
                "GET",
                `/v1/users/${target.username}/follow-counts`,
            )
            expect(targetCountsAfterAnonymous.status).toBe(404)
            const targetCountsAfter = await maker.request(
                "GET",
                `/v1/users/${target.username}/follow-counts`,
                requesterA,
            )
            expect(targetCountsAfter.status).toBe(200)
            expect(await targetCountsAfter.json()).toEqual({ followers: 1, following: 0 })

            const requesterBCounts = await maker.request(
                "GET",
                `/v1/users/${requesterB.username}/follow-counts`,
            )
            expect(requesterBCounts.status).toBe(200)
            expect(await requesterBCounts.json()).toEqual({ followers: 0, following: 0 })

            const requesterBRelationship = await maker.request(
                "GET",
                `/v1/users/${target.username}/follow-relationship`,
                requesterB,
            )
            expect(await requesterBRelationship.json()).toEqual({
                is_following: false,
                is_follower: false,
                has_pending_request: false,
                is_private: true,
            })

            // A requester cannot answer someone else's request.
            const foreignAccept = await maker.request(
                "POST",
                `/v1/me/follow-requests/${requestA.id}/accept`,
                requesterB,
            )
            expect(foreignAccept.status).toBe(404)

            const anonymousRequests = await maker.request("GET", "/v1/me/follow-requests")
            expect(anonymousRequests.status).toBe(401)
            const anonymousFeed = await maker.request("GET", "/v1/me/feed")
            expect(anonymousFeed.status).toBe(401)
        },
        30_000,
    )
})

describe("followed-users feed", () => {
    test.skipIf(liveDatabaseUrl === null)(
        "contains check-ins from followed people only, excludes Test cafes, and groups by cafe",
        async () => {
            const viewer = await createUser()
            const followedA = await createUser({ name: "Followed A" })
            const followedB = await createUser({ name: "Followed B" })
            const stranger = await createUser({ name: "Stranger" })

            const cafeOne = await createCafe({ name: "Feed Cafe One" })
            const cafeTwo = await createCafe({ name: "Feed Cafe Two" })
            const strangerCafe = await createCafe({ name: "Stranger Cafe" })
            const testCafe = await createCafe({ name: "Feed Test Cafe", isTest: true })

            // Followed A and Followed B visit Cafe One; Followed A also visits Cafe Two.
            await seedVisit(followedA.id, cafeOne.id, new Date("2026-02-01T10:00:00Z"))
            await seedVisit(followedB.id, cafeOne.id, new Date("2026-02-01T12:00:00Z"))
            await seedVisit(followedA.id, cafeTwo.id, new Date("2026-02-01T11:00:00Z"))
            // Stranger visits Cafe One and their own cafe; neither visit is in the feed.
            await seedVisit(stranger.id, cafeOne.id, new Date("2026-02-01T13:00:00Z"))
            await seedVisit(stranger.id, strangerCafe.id, new Date("2026-02-01T14:00:00Z"))
            // Followed A visits a Test cafe; it must be excluded even at the newest time.
            await seedVisit(followedA.id, testCafe.id, new Date("2026-02-01T15:00:00Z"))

            const maker = makeApp()
            const followA = await maker.request(
                "POST",
                `/v1/users/${followedA.username}/follow`,
                viewer,
            )
            expect(followA.status).toBe(200)
            const followB = await maker.request(
                "POST",
                `/v1/users/${followedB.username}/follow`,
                viewer,
            )
            expect(followB.status).toBe(200)

            const response = await maker.request("GET", "/v1/me/feed", viewer)
            expect(response.status).toBe(200)
            const body = (await response.json()) as {
                data: Array<{
                    cafe_id: string
                    cafe_name: string
                    cafe_slug: string
                    latest_visited_at: string
                    visitor_count: number
                    visitors: Array<{ id: string; username: string; display_name: string }>
                }>
            }

            expect(body.data.map((group) => group.cafe_id)).toEqual([
                cafeOne.id,
                cafeTwo.id,
            ])
            expect(body.data.some((group) => group.cafe_id === testCafe.id)).toBe(false)
            expect(body.data.some((group) => group.cafe_id === strangerCafe.id)).toBe(false)

            const groupOne = body.data[0]!
            expect(groupOne.cafe_name).toBe(cafeOne.name)
            expect(groupOne.latest_visited_at).toBe("2026-02-01T12:00:00.000Z")
            expect(groupOne.visitor_count).toBe(2)
            expect(groupOne.visitors.map((v) => v.id).sort()).toEqual(
                [followedA.id, followedB.id].sort(),
            )

            const groupTwo = body.data[1]!
            expect(groupTwo.cafe_id).toBe(cafeTwo.id)
            expect(groupTwo.visitor_count).toBe(1)
            expect(groupTwo.visitors.map((v) => v.id)).toEqual([followedA.id])

            // A viewer who follows nobody gets an empty feed, not an error.
            const loner = await createUser()
            const empty = await maker.request("GET", "/v1/me/feed", loner)
            expect(empty.status).toBe(200)
            expect(await empty.json()).toEqual({ data: [] })
        },
    )
})
