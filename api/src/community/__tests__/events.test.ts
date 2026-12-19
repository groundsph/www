import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { localDatabaseUrl } from "../../__tests__/support"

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

const { createApp } = await import("../../app")

const PREFIX = `t42-${randomUUID().slice(0, 8)}`

type EventBody = {
    id: string
    title: string
    description: string | null
    start_date: string
    end_date: string | null
    location_name: string | null
    address: string | null
    city: string | null
    province: string | null
    region: string | null
    cafe_id: string | null
    image_url: string | null
    ticket_link: string | null
    is_national: boolean
    status: string
    created_by: string | null
    created_at: string
    updated_at: string
    cafe: { id: string; name: string; slug: string; thumbnail: string } | null
    creator: { id: string; display_name: string; avatar_url: string | null } | null
}

type ListBody = {
    data: EventBody[]
    page: { next_cursor: string | null; has_more: boolean; limit: number }
}

type ErrorBody = {
    error: { code: string; message: string; details: Record<string, unknown>; retryable: boolean }
}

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
            await client.query("SELECT 1 FROM events LIMIT 0")
        })
        return true
    } catch {
        return false
    }
}

const hasDatabase = await databaseReachable()

const userIds = {
    regular: randomUUID(),
    writer: randomUUID(),
    moderator: randomUUID(),
    admin: randomUUID(),
}
const cafeIds = {
    cebu: randomUUID(),
    manila: randomUUID(),
    test: randomUUID(),
}

const seededEventIds: string[] = []

const REGION_CEBU = `${PREFIX} Central Visayas`
const REGION_MANILA = `${PREFIX} Metro Manila`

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

function eventTitles(body: ListBody): string[] {
    return body.data.map((event) => event.title)
}

function eventIds(body: ListBody): string[] {
    return body.data.map((event) => event.id)
}

type SeedInput = {
    title: string
    status?: string
    startDate: string
    endDate?: string | null
    cafeId?: string | null
    region?: string | null
    city?: string | null
    province?: string | null
    isNational?: boolean
    createdBy?: string | null
}

async function seedEventOn(client: Client, input: SeedInput): Promise<string> {
    const result = await client.query<{ id: string }>(
        `INSERT INTO events
            (title, description, start_date, end_date, location_name, address,
             city, province, region, cafe_id, ticket_link, is_national, status, created_by)
         VALUES ($1, $2, $3::timestamptz, $4::timestamptz, $5, $6, $7, $8, $9, $10, $11, $12, $13::event_status, $14)
         RETURNING id`,
        [
            input.title,
            `${input.title} description`,
            input.startDate,
            input.endDate ?? null,
            "Test Venue",
            "1 Test Street",
            input.city ?? null,
            input.province ?? null,
            input.region ?? null,
            input.cafeId ?? null,
            "https://example.test/tickets",
            input.isNational ?? false,
            input.status ?? "published",
            input.createdBy ?? userIds.regular,
        ],
    )
    const id = result.rows[0]!.id
    seededEventIds.push(id)
    return id
}

async function seedEvent(input: SeedInput): Promise<string> {
    return withClient((client) => seedEventOn(client, input))
}

async function eventStatusInDb(id: string): Promise<string | null> {
    return withClient(async (client) => {
        const result = await client.query<{ status: string }>(
            "SELECT status FROM events WHERE id = $1",
            [id],
        )
        return result.rows[0]?.status ?? null
    })
}

const fixture = {
    cebuPublishedId: "",
    manilaPublishedId: "",
    nationalPublishedId: "",
    pendingId: "",
    draftId: "",
    cancelledId: "",
    testCafePublishedId: "",
    marchBoundaryId: "",
    aprilBoundaryId: "",
    mayBoundaryId: "",
    futureId: "",
    pastId: "",
}

beforeAll(async () => {
    if (!hasDatabase) return
    await withClient(async (client) => {
        const roleByUser: Array<[string, string]> = [
            [userIds.regular, "user"],
            [userIds.writer, "writer"],
            [userIds.moderator, "moderator"],
            [userIds.admin, "admin"],
        ]
        for (const [id, role] of roleByUser) {
            await client.query(
                `INSERT INTO "user" (id, name, email, username, role)
                 VALUES ($1, $2, $3, $4, $5)`,
                [id, `Test ${role}`, `${id}@example.test`, `t42_${id.slice(0, 8)}`, role],
            )
        }

        const cafesInput: Array<{ id: string; slug: string; region: string; city: string; isTest: boolean }> = [
            {
                id: cafeIds.cebu,
                slug: `${PREFIX}-cebu`,
                region: REGION_CEBU,
                city: `${PREFIX} Cebu City`,
                isTest: false,
            },
            {
                id: cafeIds.manila,
                slug: `${PREFIX}-manila`,
                region: REGION_MANILA,
                city: `${PREFIX} Manila`,
                isTest: false,
            },
            {
                id: cafeIds.test,
                slug: `${PREFIX}-test`,
                region: REGION_CEBU,
                city: `${PREFIX} Cebu City`,
                isTest: true,
            },
        ]
        for (const cafe of cafesInput) {
            await client.query(
                `INSERT INTO cafes
                    (id, name, slug, address_display, city_municipality, province, region, price_level, is_published, is_active, is_test)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, 'mid', true, true, $8)`,
                [
                    cafe.id,
                    `Cafe ${cafe.slug}`,
                    cafe.slug,
                    "1 Test Street",
                    cafe.city,
                    "Test Province",
                    cafe.region,
                    cafe.isTest,
                ],
            )
        }

        fixture.cebuPublishedId = await seedEventOn(client, {
            title: `${PREFIX} Cebu published`,
            startDate: "2026-04-10T02:00:00Z",
            cafeId: cafeIds.cebu,
            region: REGION_CEBU,
            city: `${PREFIX} Cebu City`,
            province: "Test Province",
        })
        fixture.manilaPublishedId = await seedEventOn(client, {
            title: `${PREFIX} Manila published`,
            startDate: "2026-04-12T02:00:00Z",
            region: REGION_MANILA,
            city: `${PREFIX} Manila`,
            province: "Test Province",
        })
        fixture.nationalPublishedId = await seedEventOn(client, {
            title: `${PREFIX} National published`,
            startDate: "2026-04-14T02:00:00Z",
            isNational: true,
        })
        fixture.pendingId = await seedEventOn(client, {
            title: `${PREFIX} Pending event`,
            startDate: "2026-04-16T02:00:00Z",
            status: "pending",
            region: REGION_CEBU,
        })
        fixture.draftId = await seedEventOn(client, {
            title: `${PREFIX} Draft event`,
            startDate: "2026-04-17T02:00:00Z",
            status: "draft",
            region: REGION_CEBU,
        })
        fixture.cancelledId = await seedEventOn(client, {
            title: `${PREFIX} Cancelled event`,
            startDate: "2026-04-18T02:00:00Z",
            status: "cancelled",
            region: REGION_CEBU,
        })
        fixture.testCafePublishedId = await seedEventOn(client, {
            title: `${PREFIX} Test cafe hidden event`,
            startDate: "2026-04-19T02:00:00Z",
            status: "published",
            cafeId: cafeIds.test,
            region: REGION_CEBU,
        })

        // Manila month boundaries: UTC+8 with no DST.
        // 2026-03-31T15:59:00Z is 2026-03-31 23:59 Manila (March).
        // 2026-03-31T16:30:00Z is 2026-04-01 00:30 Manila (April).
        // 2026-04-30T16:00:00Z is 2026-05-01 00:00 Manila (May).
        fixture.marchBoundaryId = await seedEventOn(client, {
            title: `${PREFIX} March boundary`,
            startDate: "2026-03-31T15:59:00Z",
            region: REGION_CEBU,
        })
        fixture.aprilBoundaryId = await seedEventOn(client, {
            title: `${PREFIX} April boundary`,
            startDate: "2026-03-31T16:30:00Z",
            region: REGION_CEBU,
        })
        fixture.mayBoundaryId = await seedEventOn(client, {
            title: `${PREFIX} May boundary`,
            startDate: "2026-04-30T16:00:00Z",
            region: REGION_CEBU,
        })

        fixture.futureId = await seedEventOn(client, {
            title: `${PREFIX} Future event`,
            startDate: "2099-01-01T00:00:00Z",
        })
        fixture.pastId = await seedEventOn(client, {
            title: `${PREFIX} Past event`,
            startDate: "2000-01-01T00:00:00Z",
        })
    })
}, 30_000)

afterAll(async () => {
    if (!hasDatabase || !databaseUrl) return
    await withClient(async (client) => {
        const ids = Object.values(userIds)
        await client.query(
            "DELETE FROM events WHERE created_by = ANY($1::uuid[]) OR title LIKE $2",
            [ids, `${PREFIX}%`],
        )
        await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [
            Object.values(cafeIds),
        ])
        await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [ids])
    })
})

describe.skipIf(!hasDatabase)("community events", () => {
    test("a visitor lists only published events and can filter by region, cafe, national scope and month", async () => {
        const app = buildApp()

        const region = await request(
            app,
            `/v1/community/events?region=${encodeURIComponent(REGION_CEBU)}&limit=50`,
        )
        expect(region.response.status).toBe(200)
        const regionBody = region.body as ListBody
        expect(regionBody.data.length).toBeGreaterThan(0)
        expect(regionBody.data.every((event) => event.region === REGION_CEBU)).toBe(true)
        expect(regionBody.data.every((event) => event.status === "published")).toBe(true)
        expect(eventIds(regionBody)).toContain(fixture.cebuPublishedId)
        expect(eventIds(regionBody)).not.toContain(fixture.manilaPublishedId)
        expect(eventIds(regionBody)).not.toContain(fixture.nationalPublishedId)
        expect(eventIds(regionBody)).not.toContain(fixture.pendingId)
        expect(eventIds(regionBody)).not.toContain(fixture.cancelledId)

        const byCafeId = await request(
            app,
            `/v1/community/events?cafe=${cafeIds.cebu}&limit=50`,
        )
        expect(byCafeId.response.status).toBe(200)
        const byCafeIdBody = byCafeId.body as ListBody
        expect(eventIds(byCafeIdBody)).toContain(fixture.cebuPublishedId)
        expect(eventIds(byCafeIdBody)).not.toContain(fixture.manilaPublishedId)

        const byCafeSlug = await request(
            app,
            `/v1/community/events?cafe=${encodeURIComponent(`${PREFIX}-cebu`)}&limit=50`,
        )
        expect(byCafeSlug.response.status).toBe(200)
        expect(eventIds(byCafeSlug.body as ListBody)).toContain(fixture.cebuPublishedId)

        const national = await request(
            app,
            `/v1/community/events?is_national=true&limit=50`,
        )
        expect(national.response.status).toBe(200)
        const nationalBody = national.body as ListBody
        expect(eventIds(nationalBody)).toContain(fixture.nationalPublishedId)
        expect(nationalBody.data.every((event) => event.is_national === true)).toBe(true)
        expect(eventIds(nationalBody)).not.toContain(fixture.cebuPublishedId)

        const month = await request(
            app,
            `/v1/community/events?month=2026-04&region=${encodeURIComponent(REGION_CEBU)}&limit=100`,
        )
        expect(month.response.status).toBe(200)
        expect(eventIds(month.body as ListBody)).toContain(fixture.cebuPublishedId)
        expect(eventIds(month.body as ListBody)).not.toContain(fixture.marchBoundaryId)
        expect(eventIds(month.body as ListBody)).not.toContain(fixture.mayBoundaryId)
    })

    test("a month filter is anchored to Philippine time rather than UTC or the runtime clock", async () => {
        const app = buildApp()

        const march = await request(
            app,
            `/v1/community/events?month=2026-03&limit=100`,
        )
        expect(march.response.status).toBe(200)
        const marchIds = eventIds(march.body as ListBody)
        expect(marchIds).toContain(fixture.marchBoundaryId)
        expect(marchIds).not.toContain(fixture.aprilBoundaryId)

        const april = await request(
            app,
            `/v1/community/events?month=2026-04&limit=100`,
        )
        expect(april.response.status).toBe(200)
        const aprilIds = eventIds(april.body as ListBody)
        expect(aprilIds).toContain(fixture.aprilBoundaryId)
        expect(aprilIds).not.toContain(fixture.marchBoundaryId)
        expect(aprilIds).not.toContain(fixture.mayBoundaryId)

        const may = await request(
            app,
            `/v1/community/events?month=2026-05&limit=100`,
        )
        expect(may.response.status).toBe(200)
        const mayIds = eventIds(may.body as ListBody)
        expect(mayIds).toContain(fixture.mayBoundaryId)
        expect(mayIds).not.toContain(fixture.aprilBoundaryId)

        const monthEndpoint = await request(
            app,
            `/v1/community/events/month?year=2026&month=4&limit=100`,
        )
        expect(monthEndpoint.response.status).toBe(200)
        const monthEndpointIds = (monthEndpoint.body as EventBody[]).map((event) => event.id)
        expect(monthEndpointIds).toContain(fixture.aprilBoundaryId)
        expect(monthEndpointIds).not.toContain(fixture.marchBoundaryId)
        expect(monthEndpointIds).not.toContain(fixture.mayBoundaryId)

        const monthString = await request(
            app,
            `/v1/community/events/month?month=2026-04&limit=100`,
        )
        expect(monthString.response.status).toBe(200)
        expect((monthString.body as EventBody[]).map((event) => event.id)).toContain(
            fixture.aprilBoundaryId,
        )

        const invalid = await request(app, `/v1/community/events?month=2026-13`)
        expect(invalid.response.status).toBe(422)
        expect((invalid.body as ErrorBody).error.code).toBe("validation_failed")
    })

    test("a pending, draft, cancelled or test-cafe event never appears in a visitor's list or detail", async () => {
        const app = buildApp()

        const list = await request(
            app,
            `/v1/community/events?search=${encodeURIComponent(PREFIX)}&limit=100`,
        )
        expect(list.response.status).toBe(200)
        const ids = eventIds(list.body as ListBody)
        expect(ids).toContain(fixture.cebuPublishedId)
        expect(ids).not.toContain(fixture.pendingId)
        expect(ids).not.toContain(fixture.draftId)
        expect(ids).not.toContain(fixture.cancelledId)
        expect(ids).not.toContain(fixture.testCafePublishedId)

        for (const id of [fixture.pendingId, fixture.draftId, fixture.cancelledId, fixture.testCafePublishedId]) {
            const detail = await request(app, `/v1/community/events/${id}`)
            expect(detail.response.status).toBe(404)
            expect((detail.body as ErrorBody).error.code).toBe("not_found")
        }

        const published = await request(
            app,
            `/v1/community/events/${fixture.cebuPublishedId}`,
        )
        expect(published.response.status).toBe(200)
        const event = published.body as EventBody
        expect(event.id).toBe(fixture.cebuPublishedId)
        expect(event.cafe?.id).toBe(cafeIds.cebu)
        expect(event.cafe?.thumbnail).toBe("placeholder")
        expect(event.creator?.id).toBe(userIds.regular)

        const upcoming = await request(app, "/v1/community/events/upcoming?limit=100")
        expect(upcoming.response.status).toBe(200)
        const upcomingIds = (upcoming.body as EventBody[]).map((event) => event.id)
        expect(upcomingIds).toContain(fixture.futureId)
        expect(upcomingIds).not.toContain(fixture.pastId)
    })

    test("a community submission is queued for a non-staff submitter and published for staff", async () => {
        const app = buildApp()
        const submission = {
            title: `${PREFIX} Submitted meetup`,
            description: "A coffee cupping for the community.",
            start_date: "2026-06-01T10:00:00Z",
            end_date: "2026-06-01T12:00:00Z",
            location_name: "Test Roastery",
            address: "1 Test Street",
            city: `${PREFIX} Cebu City`,
            province: "Test Province",
            region: REGION_CEBU,
            ticket_link: "https://example.test/meetup",
        }

        const anonymous = await request(app, "/v1/community/events/submissions", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(submission),
        })
        expect(anonymous.response.status).toBe(401)
        expect((anonymous.body as ErrorBody).error.code).toBe("unauthenticated")

        const invalid = await request(app, "/v1/community/events/submissions", authed(userIds.regular, {
            method: "POST",
            body: JSON.stringify({ ...submission, title: "   " }),
        }))
        expect(invalid.response.status).toBe(422)
        expect((invalid.body as ErrorBody).error.code).toBe("validation_failed")

        const queued = await request(app, "/v1/community/events/submissions", authed(userIds.regular, {
            method: "POST",
            body: JSON.stringify(submission),
        }))
        expect(queued.response.status).toBe(201)
        const queuedBody = queued.body as EventBody
        expect(queuedBody.status).toBe("pending")
        expect(queuedBody.created_by).toBe(userIds.regular)
        expect(queuedBody.is_national).toBe(false)
        expect(await eventStatusInDb(queuedBody.id)).toBe("pending")

        const writerQueued = await request(app, "/v1/community/events/submissions", authed(userIds.writer, {
            method: "POST",
            body: JSON.stringify({ ...submission, title: `${PREFIX} Writer meetup` }),
        }))
        expect(writerQueued.response.status).toBe(201)
        expect((writerQueued.body as EventBody).status).toBe("pending")

        const staffPublished = await request(app, "/v1/community/events/submissions", authed(userIds.moderator, {
            method: "POST",
            body: JSON.stringify({ ...submission, title: `${PREFIX} Moderator meetup` }),
        }))
        expect(staffPublished.response.status).toBe(201)
        expect((staffPublished.body as EventBody).status).toBe("published")
        expect(await eventStatusInDb((staffPublished.body as EventBody).id)).toBe("published")

        const adminPublished = await request(app, "/v1/community/events/submissions", authed(userIds.admin, {
            method: "POST",
            body: JSON.stringify({ ...submission, title: `${PREFIX} Admin meetup` }),
        }))
        expect(adminPublished.response.status).toBe(201)
        expect((adminPublished.body as EventBody).status).toBe("published")
    })

    test("an author cannot publish, cancel or edit the status of their own queued event", async () => {
        const app = buildApp()
        const submission = {
            title: `${PREFIX} Author status bypass attempt`,
            description: "Attempting to bypass moderation.",
            start_date: "2026-07-01T10:00:00Z",
            location_name: "Test Venue",
            address: "1 Test Street",
            region: REGION_CEBU,
            ticket_link: "https://example.test/attempt",
        }

        const forged = await request(app, "/v1/community/events/submissions", authed(userIds.regular, {
            method: "POST",
            body: JSON.stringify({
                ...submission,
                status: "published",
                is_national: true,
                created_by: userIds.moderator,
            }),
        }))
        expect(forged.response.status).toBe(201)
        const forgedBody = forged.body as EventBody
        expect(forgedBody.status).toBe("pending")
        expect(forgedBody.is_national).toBe(false)
        expect(forgedBody.created_by).toBe(userIds.regular)
        expect(await eventStatusInDb(forgedBody.id)).toBe("pending")

        const attempts: Array<{ path: string; method: string; body?: string }> = [
            {
                path: `/v1/community/events/${forgedBody.id}`,
                method: "PATCH",
                body: JSON.stringify({ status: "published" }),
            },
            {
                path: `/v1/community/events/${forgedBody.id}/publish`,
                method: "POST",
            },
            {
                path: `/v1/community/events/${forgedBody.id}/cancel`,
                method: "POST",
            },
            {
                path: `/v1/manage/events/${forgedBody.id}`,
                method: "PATCH",
                body: JSON.stringify({ status: "published" }),
            },
            {
                path: `/v1/manage/events/${forgedBody.id}/publish`,
                method: "POST",
            },
            {
                path: `/v1/manage/events/${forgedBody.id}/cancel`,
                method: "POST",
            },
        ]

        for (const attempt of attempts) {
            const result = await request(
                app,
                attempt.path,
                authed(userIds.regular, {
                    method: attempt.method,
                    body: attempt.body,
                }),
            )
            expect(result.response.status).toBeGreaterThanOrEqual(400)
            expect(result.response.status).not.toBe(500)
            expect(await eventStatusInDb(forgedBody.id)).toBe("pending")
        }
    })
})
