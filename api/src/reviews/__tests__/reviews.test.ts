import { afterEach, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { localDatabaseUrl } from "../../__tests__/support"

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

async function reachable(url: string | null): Promise<string | null> {
    if (!url) return null
    try {
        const database = new URL(url).pathname.replace(/^\//, "")
        if (database === "groundsph") return null
    } catch {
        return null
    }
    const client = new Client({
        connectionString: url,
        connectionTimeoutMillis: 2000,
    })
    try {
        await client.connect()
        await client.query("SELECT 1 FROM reviews LIMIT 0")
        await client.query("SELECT 1 FROM review_idempotency_keys LIMIT 0")
        return url
    } catch {
        return null
    } finally {
        await client.end().catch(() => {})
    }
}

const liveDatabaseUrl = await reachable(localDatabaseUrl())
if (liveDatabaseUrl) process.env.DATABASE_URL = liveDatabaseUrl

const { createApp } = await import("../../app")

type ErrorEnvelope = {
    error: { code: string; message: string; details: Record<string, unknown> }
}

const createdUserIds: string[] = []
const createdCafeIds: string[] = []

async function withClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({ connectionString: liveDatabaseUrl! })
    await client.connect()
    try {
        return await fn(client)
    } finally {
        await client.end().catch(() => {})
    }
}

afterEach(async () => {
    if (!liveDatabaseUrl) return
    const userIds = createdUserIds.splice(0)
    const cafeIds = createdCafeIds.splice(0)
    await withClient(async (client) => {
        if (cafeIds.length > 0) {
            await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [
                cafeIds,
            ])
        }
        if (userIds.length > 0) {
            await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [
                userIds,
            ])
        }
    })
})

function makeApp() {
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
                        name: "Review Tester",
                        image: null,
                    },
                }
            },
        },
    })
}

type App = ReturnType<typeof makeApp>

async function request(
    app: App,
    method: string,
    path: string,
    options: {
        userId?: string
        body?: unknown
        headers?: Record<string, string>
    } = {},
) {
    const headers: Record<string, string> = { ...(options.headers ?? {}) }
    if (options.userId) headers["x-test-user"] = options.userId
    if (options.body !== undefined) headers["content-type"] = "application/json"
    const response = await app.handle(
        new Request(`http://localhost${path}`, {
            method,
            headers,
            body:
                options.body === undefined
                    ? undefined
                    : JSON.stringify(options.body),
        }),
    )
    const text = await response.text()
    let json: any = null
    try {
        json = text ? JSON.parse(text) : null
    } catch {
        json = text
    }
    return { response, body: json }
}

async function createUser(): Promise<string> {
    const id = randomUUID()
    createdUserIds.push(id)
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO "user"
                (id, name, email, username, role, is_private, profile_completed)
             VALUES ($1, $2, $3, $4, 'user', false, true)`,
            [
                id,
                "Review Tester",
                `${id}@example.test`,
                `review_${id.replace(/-/g, "").slice(-14)}`,
            ],
        )
    })
    return id
}

async function createCafe(options: { isTest?: boolean } = {}): Promise<{
    id: string
    slug: string
}> {
    const id = randomUUID()
    const slug = `review-cafe-${id.replace(/-/g, "").slice(-12)}`
    createdCafeIds.push(id)
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafes
                (id, name, slug, thumbnail, address_display, city_municipality,
                 province, region, price_level, is_test, is_published, is_active)
             VALUES ($1, $2, $3, $4, '1 Review Street', 'Makati', 'Metro Manila',
                     'NCR', 'mid', $5, true, true)`,
            [
                id,
                `Review Cafe ${slug}`,
                slug,
                `https://cdn.test/${slug}.jpg`,
                options.isTest ?? false,
            ],
        )
    })
    return { id, slug }
}

async function insertReview(input: {
    userId: string
    cafeId: string
    comment?: string
    createdAt?: string
}): Promise<string> {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO reviews
                (id, cafe_id, user_id, rating, comment, status, created_at)
             VALUES ($1, $2, $3, 5, $4, 'published', $5)`,
            [
                id,
                input.cafeId,
                input.userId,
                input.comment ?? "Inserted review",
                input.createdAt ?? "2026-06-01T00:00:00.000Z",
            ],
        )
    })
    return id
}

describe("reviews", () => {
    test.skipIf(liveDatabaseUrl === null)(
        "[test] creates a review with photos and an idempotent retry does not create a second one",
        async () => {
            const app = makeApp()
            const user = await createUser()
            const cafe = await createCafe()
            const key = randomUUID()
            const body = {
                rating: 5,
                comment: "Excellent pour over",
                images: [
                    "https://cdn.test/reviews/photo-1.jpg",
                    "https://cdn.test/reviews/photo-2.jpg",
                ],
            }

            const first = await request(
                app,
                "POST",
                `/v1/cafes/${cafe.slug}/reviews`,
                { userId: user, body, headers: { "idempotency-key": key } },
            )
            expect(first.response.status).toBe(201)
            expect(first.body.review.rating).toBe(5)
            expect(first.body.review.comment).toBe("Excellent pour over")
            expect(first.body.review.images).toEqual(body.images)
            const reviewId = first.body.review.id as string
            expect(typeof reviewId).toBe("string")

            const retry = await request(
                app,
                "POST",
                `/v1/cafes/${cafe.slug}/reviews`,
                { userId: user, body, headers: { "idempotency-key": key } },
            )
            expect(retry.response.status).toBe(201)
            expect(retry.body.review.id).toBe(reviewId)

            const state = await withClient(async (client) => {
                const reviews = await client.query<{ id: string; images: string[] }>(
                    "SELECT id, images FROM reviews WHERE user_id = $1 AND cafe_id = $2",
                    [user, cafe.id],
                )
                const userRow = await client.query<{ passport: { visited_ids?: string[] } }>(
                    "SELECT passport FROM \"user\" WHERE id = $1",
                    [user],
                )
                return { reviews: reviews.rows, passport: userRow.rows[0]?.passport }
            })
            expect(state.reviews).toHaveLength(1)
            expect(state.reviews[0]?.images).toEqual(body.images)
            expect(state.passport?.visited_ids).toContain(cafe.id)
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "[test] creates a review from the caller's completed review photo uploads",
        async () => {
            const app = makeApp()
            const user = await createUser()
            const other = await createUser()
            const cafe = await createCafe()
            const uploadId = randomUUID()
            const otherUploadId = randomUUID()
            const publicUrl = `https://cdn.grounds.ph/reviews/${uploadId}.webp`
            await withClient(async (client) => {
                for (const [id, owner, url] of [
                    [uploadId, user, publicUrl],
                    [otherUploadId, other, `https://cdn.grounds.ph/reviews/${otherUploadId}.webp`],
                ] as const) {
                    await client.query(
                        `INSERT INTO media_uploads
                            (id, user_id, purpose, bucket, object_path, filename,
                             declared_content_type, declared_size, actual_content_type,
                             actual_size, status, public_url, expires_at, completed_at)
                         VALUES ($1, $2, 'review_photo', 'reviews', $3, 'photo.webp',
                                 'image/webp', 1024, 'image/webp', 1024,
                                 'ready', $4, now() + interval '1 hour', now())`,
                        [id, owner, `reviews/${id}.webp`, url],
                    )
                }
            })

            const created = await request(
                app,
                "POST",
                `/v1/cafes/${cafe.slug}/reviews`,
                {
                    userId: user,
                    body: {
                        rating: 4,
                        comment: "With uploaded photo",
                        image_upload_ids: [uploadId],
                    },
                },
            )
            expect(created.response.status).toBe(201)
            expect(created.body.review.images).toEqual([publicUrl])

            const secondCafe = await createCafe()
            const foreign = await request(
                app,
                "POST",
                `/v1/cafes/${secondCafe.slug}/reviews`,
                {
                    userId: user,
                    body: {
                        rating: 4,
                        comment: "Borrowed photo",
                        image_upload_ids: [otherUploadId],
                    },
                },
            )
            expect(foreign.response.status).toBe(422)
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "[test] edits and deletes the caller's own review and refuses someone else's",
        async () => {
            const app = makeApp()
            const author = await createUser()
            const other = await createUser()
            const cafe = await createCafe()
            const created = await request(
                app,
                "POST",
                `/v1/cafes/${cafe.slug}/reviews`,
                {
                    userId: author,
                    body: { rating: 4, comment: "Good latte" },
                },
            )
            expect(created.response.status).toBe(201)
            const reviewId = created.body.review.id as string

            const foreignEdit = await request(
                app,
                "PATCH",
                `/v1/reviews/${reviewId}`,
                {
                    userId: other,
                    body: { rating: 1, comment: "Hijacked" },
                },
            )
            expect(foreignEdit.response.status).toBe(403)
            expect((foreignEdit.body as ErrorEnvelope).error.code).toBe("forbidden")

            const ownEdit = await request(
                app,
                "PATCH",
                `/v1/reviews/${reviewId}`,
                {
                    userId: author,
                    body: { rating: 5, comment: "Even better latte" },
                },
            )
            expect(ownEdit.response.status).toBe(200)
            expect(ownEdit.body.review.rating).toBe(5)
            expect(ownEdit.body.review.comment).toBe("Even better latte")
            expect(ownEdit.body.review.is_edited).toBe(true)

            const foreignDelete = await request(
                app,
                "DELETE",
                `/v1/reviews/${reviewId}`,
                { userId: other },
            )
            expect(foreignDelete.response.status).toBe(403)

            const ownDelete = await request(
                app,
                "DELETE",
                `/v1/reviews/${reviewId}`,
                { userId: author },
            )
            expect(ownDelete.response.status).toBe(200)
            expect(ownDelete.body.deleted).toBe(true)

            const remaining = await withClient(async (client) => {
                const result = await client.query(
                    "SELECT id FROM reviews WHERE id = $1",
                    [reviewId],
                )
                return result.rows
            })
            expect(remaining).toHaveLength(0)
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "[test] liking a review twice removes the like rather than counting it twice",
        async () => {
            const app = makeApp()
            const author = await createUser()
            const liker = await createUser()
            const cafe = await createCafe()
            const reviewId = await insertReview({
                userId: author,
                cafeId: cafe.id,
            })

            const like = await request(
                app,
                "POST",
                `/v1/reviews/${reviewId}/like`,
                { userId: liker },
            )
            expect(like.response.status).toBe(200)
            expect(like.body.liked).toBe(true)
            expect(like.body.likes_count).toBe(1)

            const unlike = await request(
                app,
                "POST",
                `/v1/reviews/${reviewId}/like`,
                { userId: liker },
            )
            expect(unlike.response.status).toBe(200)
            expect(unlike.body.liked).toBe(false)
            expect(unlike.body.likes_count).toBe(0)

            const state = await withClient(async (client) => {
                const review = await client.query<{ likes_count: number }>(
                    "SELECT likes_count FROM reviews WHERE id = $1",
                    [reviewId],
                )
                const interactions = await client.query(
                    `SELECT id FROM review_interactions
                      WHERE review_id = $1 AND user_id = $2 AND interaction_type = 'like'`,
                    [reviewId, liker],
                )
                return {
                    likesCount: review.rows[0]?.likes_count,
                    interactions: interactions.rows,
                }
            })
            expect(state.likesCount).toBe(0)
            expect(state.interactions).toHaveLength(0)
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "[test] reporting a review reaches the auto-flag threshold and rejects duplicate and self reports",
        async () => {
            const app = makeApp()
            const author = await createUser()
            const reporters = [
                await createUser(),
                await createUser(),
                await createUser(),
            ]
            const cafe = await createCafe()
            const reviewId = await insertReview({
                userId: author,
                cafeId: cafe.id,
            })
            await withClient((client) =>
                client.query(
                    `INSERT INTO widget_snapshots
                        (user_id, kind, payload, etag, computed_at, valid_until)
                     VALUES ($1, 'journey', $2::jsonb, 'warm-etag', now(), now() + interval '1 hour')`,
                    [author, JSON.stringify({ kind: "journey", v: 1, version: 1 })],
                ),
            )

            const selfReport = await request(
                app,
                "POST",
                `/v1/reviews/${reviewId}/report`,
                { userId: author },
            )
            expect(selfReport.response.status).toBe(403)

            for (const [index, reporter] of reporters.entries()) {
                const reported = await request(
                    app,
                    "POST",
                    `/v1/reviews/${reviewId}/report`,
                    { userId: reporter },
                )
                expect(reported.response.status).toBe(200)
                expect(reported.body.reported).toBe(true)
                expect(reported.body.report_count).toBe(index + 1)
            }

            const afterThreshold = await withClient(async (client) => {
                const result = await client.query<{ status: string }>(
                    "SELECT status FROM reviews WHERE id = $1",
                    [reviewId],
                )
                return result.rows[0]?.status
            })
            expect(afterThreshold).toBe("flagged")

            const snapshot = await withClient(async (client) => {
                const result = await client.query<{ valid_until: Date | string }>(
                    `SELECT valid_until FROM widget_snapshots
                      WHERE user_id = $1 AND kind = 'journey'`,
                    [author],
                )
                return result.rows[0]
            })
            expect(new Date(snapshot!.valid_until).getTime()).toBe(0)

            const duplicate = await request(
                app,
                "POST",
                `/v1/reviews/${reviewId}/report`,
                { userId: reporters[0] },
            )
            expect(duplicate.response.status).toBe(422)

            const count = await withClient(async (client) => {
                const result = await client.query<{ count: string }>(
                    `SELECT count(*)::text AS count FROM review_interactions
                      WHERE review_id = $1 AND interaction_type = 'report'`,
                    [reviewId],
                )
                return Number(result.rows[0]?.count ?? 0)
            })
            expect(count).toBe(3)
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "[test] reads the caller's own review for a cafe without listing every review",
        async () => {
            const app = makeApp()
            const user = await createUser()
            const other = await createUser()
            const cafe = await createCafe()
            const mine = await insertReview({
                userId: user,
                cafeId: cafe.id,
                comment: "My own review",
            })
            await insertReview({
                userId: other,
                cafeId: cafe.id,
                comment: "Someone else's review",
            })

            const response = await request(
                app,
                "GET",
                `/v1/cafes/${cafe.slug}/reviews/mine`,
                { userId: user },
            )
            expect(response.response.status).toBe(200)
            expect(response.body.review.id).toBe(mine)
            expect(response.body.review.comment).toBe("My own review")
            expect(JSON.stringify(response.body)).not.toContain(
                "Someone else's review",
            )

            const otherResponse = await request(
                app,
                "GET",
                `/v1/cafes/${cafe.slug}/reviews/mine`,
                { userId: await createUser() },
            )
            expect(otherResponse.response.status).toBe(404)
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "[test] recent reviews across the catalogue exclude Test cafes",
        async () => {
            const app = makeApp()
            const author = await createUser()
            const cafe = await createCafe()
            const testCafe = await createCafe({ isTest: true })
            const visibleReview = await insertReview({
                userId: author,
                cafeId: cafe.id,
                comment: "Visible recent review",
                createdAt: "2026-06-02T00:00:00.000Z",
            })
            const testReview = await insertReview({
                userId: author,
                cafeId: testCafe.id,
                comment: "Test cafe review",
                createdAt: "2099-01-01T00:00:00.000Z",
            })

            const response = await request(
                app,
                "GET",
                "/v1/reviews/recent?limit=100",
            )
            expect(response.response.status).toBe(200)
            const ids = (response.body.data as Array<{ id: string }>).map(
                (review) => review.id,
            )
            expect(ids).toContain(visibleReview)
            expect(ids).not.toContain(testReview)
            const testEntry = (response.body.data as Array<{
                id: string
                cafe: { slug: string }
            }>).find((review) => review.id === testReview)
            expect(testEntry).toBeUndefined()
            expect(JSON.stringify(response.body)).not.toContain(testCafe.slug)
        },
    )
})
