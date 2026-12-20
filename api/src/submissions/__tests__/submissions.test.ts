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
        // Never run fixtures against the live production database.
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
        await client.query("SELECT id FROM cafes LIMIT 0")
        await client.query("SELECT id FROM media_uploads LIMIT 0")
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
const { CONTACT_RATE_LIMIT } = await import("../contact")

type ErrorEnvelope = {
    error: {
        code: string
        message: string
        details: Record<string, unknown>
        retryable: boolean
    }
    request_id: string
    server_time: string
}

async function withClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({ connectionString: liveDatabaseUrl! })
    await client.connect()
    try {
        return await fn(client)
    } finally {
        await client.end().catch(() => {})
    }
}

const createdUserIds: string[] = []
const contactAddresses: string[] = []

function buildApp(options: {
    sendContact?: (message: Record<string, unknown>) => Promise<void>
} = {}) {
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
                        email: `${userId}@example.com`,
                        name: "Submission Test",
                        image: null,
                    },
                }
            },
            loadProfile: async (userId: string) => ({
                id: userId,
                username: null,
                role: "user",
                isPrivate: false,
                profileCompleted: false,
                moderatorRegions: [],
            }),
        },
        submissions: options.sendContact
            ? { contact: { send: options.sendContact as never } }
            : undefined,
    })
}

async function createUser(): Promise<string> {
    const id = randomUUID()
    createdUserIds.push(id)
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO "user"
                (id, name, email, username, role, is_private, profile_completed, moderator_regions)
             VALUES ($1, $2, $3, $4, 'user', false, false, '{}')`,
            [
                id,
                "Submission Scout",
                `${id}@example.com`,
                `submission_${id.replace(/-/g, "").slice(-12)}`,
            ],
        )
    })
    return id
}

async function createUpload(
    userId: string,
    options: {
        status?: "pending" | "ready"
        purpose?: string
        bucket?: string
        publicUrl?: string | null
    } = {},
): Promise<{ id: string; publicUrl: string | null; objectPath: string }> {
    const id = randomUUID()
    const objectPath = `${userId}/${id}.webp`
    const status = options.status ?? "ready"
    const purpose = options.purpose ?? "cafe_photo"
    const bucket = options.bucket ?? "cafes"
    const publicUrl =
        options.publicUrl === undefined
            ? status === "ready"
                ? `https://cdn.grounds.ph/${bucket}/${objectPath}`
                : null
            : options.publicUrl
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO media_uploads
                (id, user_id, purpose, bucket, object_path, filename,
                 declared_content_type, declared_size, actual_content_type,
                 actual_size, status, public_url, expires_at, completed_at)
             VALUES ($1, $2, $3, $4, $5, 'photo.webp', 'image/webp', 2048,
                     $6, $7, $8, $9, $10, $11)`,
            [
                id,
                userId,
                purpose,
                bucket,
                objectPath,
                status === "ready" ? "image/webp" : null,
                status === "ready" ? 2048 : null,
                status,
                publicUrl,
                new Date(Date.now() + 60 * 60 * 1000),
                status === "ready" ? new Date() : null,
            ],
        )
    })
    return { id, publicUrl, objectPath }
}

async function seedExistingCafe(input: {
    name: string
    city?: string
    province?: string
    lat?: number | null
    lng?: number | null
}): Promise<string> {
    const id = randomUUID()
    const slug = `existing-${id}`
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafes
                (id, name, slug, address_display, city_municipality, province, region,
                 lat, lng, price_level, is_published, is_active, is_test)
             VALUES ($1, $2, $3, $4, $5, $6, 'NCR', $7, $8, 'mid', true, true, false)`,
            [
                id,
                input.name,
                slug,
                "123 Existing Street",
                input.city ?? "Makati",
                input.province ?? "Metro Manila",
                input.lat ?? 14.5547,
                input.lng ?? 121.0244,
            ],
        )
    })
    return id
}

let phoneCounter = 0
function submissionBody(overrides: Record<string, unknown> = {}) {
    phoneCounter += 1
    const suffix = Math.random().toString(36).slice(2, 8)
    return {
        name: `Probe Cafe ${suffix}`,
        description: "A scouted cafe for the API suite.",
        region: "NCR",
        province: "Metro Manila",
        city_municipality: "Makati",
        area: "Poblacion",
        address_display: `${phoneCounter} Test Street, Poblacion`,
        lat: 14.5547,
        lng: 121.0244,
        price_level: "budget",
        payment_methods: "cash, credit_card",
        has_wifi: true,
        has_outdoor_seating: true,
        specialty: ["pour over"],
        tags: ["quiet"],
        brew_methods: ["v60"],
        operating_hours: [{ day: "Monday", open: "08:00", close: "17:00" }],
        socials: [],
        menu_items: [],
        ...overrides,
    }
}

function cafeSubmissionRequest(
    app: ReturnType<typeof createApp>,
    body: unknown,
    options: {
        userId?: string
        idempotencyKey?: string
        rawBody?: string
    } = {},
) {
    const headers: Record<string, string> = {
        "content-type": "application/json",
    }
    if (options.userId) headers["x-test-user"] = options.userId
    if (options.idempotencyKey) headers["idempotency-key"] = options.idempotencyKey
    return app.handle(
        new Request("http://localhost/v1/submissions/cafes", {
            method: "POST",
            headers,
            body: options.rawBody ?? JSON.stringify(body),
        }),
    )
}

async function contactRequest(
    app: ReturnType<typeof createApp>,
    body: unknown,
    address: string,
) {
    contactAddresses.push(address)
    return app.handle(
        new Request("http://localhost/v1/contact", {
            method: "POST",
            headers: {
                "content-type": "application/json",
                "cf-connecting-ip": address,
            },
            body: JSON.stringify(body),
        }),
    )
}

async function cleanupSubmissions() {
    if (createdUserIds.length === 0) return
    await withClient(async (client) => {
        await client.query(
            "DELETE FROM cafes WHERE contributor_id = ANY($1::uuid[])",
            [createdUserIds],
        )
        await client.query(
            "DELETE FROM \"user\" WHERE id = ANY($1::uuid[])",
            [createdUserIds],
        )
    })
    createdUserIds.length = 0
}

afterEach(async () => {
    if (!liveDatabaseUrl) return
    await cleanupSubmissions()
    if (contactAddresses.length > 0) {
        await withClient(async (client) => {
            await client.query(
                "DELETE FROM rate_limit_buckets WHERE scope = $1 AND subject_id = ANY($2::text[])",
                [CONTACT_RATE_LIMIT.scope, contactAddresses.splice(0)],
            )
        })
    }
})

describe.skipIf(liveDatabaseUrl === null)("cafe submissions and contact", () => {
    test("an anonymous caller cannot submit a cafe and no row is created", async () => {
        const app = buildApp()
        const body = submissionBody({ name: "Anonymous Attempt Cafe" })

        const response = await cafeSubmissionRequest(app, body)
        expect(response.status).toBe(401)
        expect(((await response.json()) as ErrorEnvelope).error.code).toBe(
            "unauthenticated",
        )

        const belongs = await withClient(async (client) => {
            const result = await client.query<{ count: string }>(
                "SELECT count(*)::text AS count FROM cafes WHERE name = $1",
                [body.name],
            )
            return Number(result.rows[0]?.count ?? 0)
        })
        expect(belongs).toBe(0)
    })

    test("a signed-in person submits a cafe with photos and staged menu items, and it is queued for review", async () => {
        const userId = await createUser()
        const thumbnail = await createUpload(userId)
        const galleryOne = await createUpload(userId)
        const galleryTwo = await createUpload(userId)
        const menuPhoto = await createUpload(userId)
        const app = buildApp()
        const body = submissionBody({
            name: `Queued Cafe ${randomUUID().slice(0, 8)}`,
            thumbnail_upload_id: thumbnail.id,
            gallery_upload_ids: [galleryOne.id, galleryTwo.id],
            menu_items: [
                {
                    name: "Cortado",
                    category: "Espresso",
                    price: 160,
                    description: "Equal parts espresso and milk",
                    image_upload_id: menuPhoto.id,
                    is_signature: true,
                    allergens: ["milk", "not-an-allergen"],
                    size_options: [
                        { label: "8oz", price: 160 },
                        { label: "12oz", price: 190 },
                    ],
                },
                {
                    name: "Pour Over",
                    category: "Brewed",
                    price: 140,
                    description: "Single origin",
                },
            ],
        })

        const response = await cafeSubmissionRequest(app, body, { userId })
        expect(response.status).toBe(201)
        const created = (await response.json()) as {
            success: boolean
            cafe_id: string
            slug: string
            is_published: boolean
            status: string
        }
        expect(created.success).toBe(true)
        expect(created.is_published).toBe(false)
        expect(created.status).toBe("pending")
        expect(created.slug.startsWith("queued-cafe-")).toBe(true)

        const stored = await withClient(async (client) => {
            const cafe = await client.query<Record<string, unknown>>(
                `SELECT id, name, slug, thumbnail, gallery, price_level,
                        is_published, is_active, is_verified, is_claimed,
                        contributor_id, payment_methods
                   FROM cafes WHERE id = $1`,
                [created.cafe_id],
            )
            const menu = await client.query<Record<string, unknown>>(
                `SELECT name, category, price, description, image_url,
                        is_available, is_signature, allergens, size_options, sort_order
                   FROM cafe_menu_items
                  WHERE cafe_id = $1
                  ORDER BY sort_order`,
                [created.cafe_id],
            )
            return { cafe: cafe.rows[0], menu: menu.rows }
        })

        expect(stored.cafe).toBeDefined()
        expect(stored.cafe!.is_published).toBe(false)
        expect(stored.cafe!.is_active).toBe(true)
        expect(stored.cafe!.contributor_id).toBe(userId)
        expect(stored.cafe!.thumbnail).toBe(thumbnail.publicUrl)
        expect(stored.cafe!.gallery).toEqual([
            galleryOne.publicUrl,
            galleryTwo.publicUrl,
        ])
        expect(stored.cafe!.price_level).toBe("budget")
        expect(stored.cafe!.payment_methods).toBe("cash, card")
        expect(stored.menu).toHaveLength(2)
        expect(stored.menu[0]).toMatchObject({
            name: "Cortado",
            category: "Espresso",
            description: "Equal parts espresso and milk",
            image_url: menuPhoto.publicUrl,
            is_available: true,
            is_signature: true,
            allergens: ["milk"],
            sort_order: 0,
        })
        expect(stored.menu[0]!.size_options).toEqual([
            { label: "8oz", price: 160 },
            { label: "12oz", price: 190 },
        ])
        expect(stored.menu[1]).toMatchObject({
            name: "Pour Over",
            category: "Brewed",
            is_available: true,
            is_signature: false,
            sort_order: 1,
        })

        const search = await app.handle(
            new Request(
                `http://localhost/v1/tools/search/cafes?q=${encodeURIComponent(body.name)}`,
            ),
        )
        expect(search.status).toBe(200)
        expect(await search.json()).toEqual([])
    }, 20_000)

    test("duplicate detection by name and by proximity still blocks a submission", async () => {
        const userId = await createUser()
        const app = buildApp()
        const name = `Duplicate Probe ${randomUUID().slice(0, 8)}`
        await seedExistingCafe({ name, city: "Makati", province: "Metro Manila" })

        const exact = await cafeSubmissionRequest(
            app,
            submissionBody({
                name: name.toUpperCase(),
                city_municipality: "Makati",
                province: "Metro Manila",
            }),
            { userId },
        )
        expect(exact.status).toBe(422)
        const exactError = (await exact.json()) as ErrorEnvelope
        expect(exactError.error.code).toBe("validation_failed")
        expect(exactError.error.details.existing_cafes).toBeDefined()

        const proximityName = `Proximity Probe ${randomUUID().slice(0, 8)}`
        // Existing cafe with two of three words shared, ~60 m away in the same city.
        const existingWords = proximityName.split(" ")
        await seedExistingCafe({
            name: `${existingWords[0]} ${existingWords[1]} Coffee`,
            city: "Makati",
            province: "Metro Manila",
            lat: 14.5547,
            lng: 121.0244,
        })
        const nearby = await cafeSubmissionRequest(
            app,
            submissionBody({
                name: proximityName,
                city_municipality: "Makati",
                province: "Metro Manila",
                lat: 14.5551,
                lng: 121.0244,
            }),
            { userId },
        )
        expect(nearby.status).toBe(422)
        expect(((await nearby.json()) as ErrorEnvelope).error.code).toBe(
            "validation_failed",
        )

        const count = await withClient(async (client) => {
            const result = await client.query<{ count: string }>(
                "SELECT count(*)::text AS count FROM cafes WHERE contributor_id = $1",
                [userId],
            )
            return Number(result.rows[0]?.count ?? 0)
        })
        expect(count).toBe(0)
    }, 20_000)

    test("five available menu items derive the price level while fewer fall back to the submitter's selection", async () => {
        const userId = await createUser()
        const app = buildApp()

        const derived = await cafeSubmissionRequest(
            app,
            submissionBody({
                name: `Derived Price ${randomUUID().slice(0, 8)}`,
                price_level: "budget",
                menu_items: [260, 280, 300, 310, 350].map((price, index) => ({
                    name: `Derived Item ${index}`,
                    category: "Espresso",
                    price,
                })),
            }),
            { userId },
        )
        expect(derived.status).toBe(201)
        const derivedBody = (await derived.json()) as { cafe_id: string }
        const derivedLevel = await withClient(async (client) => {
            const result = await client.query<{ price_level: string }>(
                "SELECT price_level FROM cafes WHERE id = $1",
                [derivedBody.cafe_id],
            )
            return result.rows[0]?.price_level
        })
        expect(derivedLevel).toBe("premium")

        const fallback = await cafeSubmissionRequest(
            app,
            submissionBody({
                name: `Fallback Price ${randomUUID().slice(0, 8)}`,
                price_level: "luxury",
                menu_items: [100, 120, 150, 180].map((price, index) => ({
                    name: `Fallback Item ${index}`,
                    category: "Espresso",
                    price,
                })),
            }),
            { userId },
        )
        expect(fallback.status).toBe(201)
        const fallbackBody = (await fallback.json()) as { cafe_id: string }
        const fallbackLevel = await withClient(async (client) => {
            const result = await client.query<{ price_level: string }>(
                "SELECT price_level FROM cafes WHERE id = $1",
                [fallbackBody.cafe_id],
            )
            return result.rows[0]?.price_level
        })
        expect(fallbackLevel).toBe("luxury")

        const unavailable = await cafeSubmissionRequest(
            app,
            submissionBody({
                name: `Unavailable Price ${randomUUID().slice(0, 8)}`,
                price_level: "luxury",
                menu_items: [100, 100, 100, 100, 1000].map((price, index) => ({
                    name: `Unavailable Item ${index}`,
                    category: "Espresso",
                    price,
                    is_available: index < 4,
                })),
            }),
            { userId },
        )
        expect(unavailable.status).toBe(201)
        const unavailableBody = (await unavailable.json()) as { cafe_id: string }
        const unavailableLevel = await withClient(async (client) => {
            const result = await client.query<{ price_level: string }>(
                "SELECT price_level FROM cafes WHERE id = $1",
                [unavailableBody.cafe_id],
            )
            return result.rows[0]?.price_level
        })
        expect(unavailableLevel).toBe("luxury")
    }, 20_000)

    test("a retry with the same idempotency key replays the response without creating a second submission", async () => {
        const userId = await createUser()
        const app = buildApp()
        const body = submissionBody({
            name: `Idempotent Cafe ${randomUUID().slice(0, 8)}`,
            menu_items: [
                { name: "Latte", category: "Espresso", price: 150 },
            ],
        })
        const key = randomUUID()

        const first = await cafeSubmissionRequest(app, body, {
            userId,
            idempotencyKey: key,
        })
        expect(first.status).toBe(201)
        const firstBody = await first.json()

        const retry = await cafeSubmissionRequest(app, body, {
            userId,
            idempotencyKey: key,
        })
        expect(retry.status).toBe(201)
        expect(await retry.json()).toEqual(firstBody)

        const counts = await withClient(async (client) => {
            const cafes = await client.query<{ count: string }>(
                "SELECT count(*)::text AS count FROM cafes WHERE contributor_id = $1",
                [userId],
            )
            const menu = await client.query<{ count: string }>(
                `SELECT count(*)::text AS count
                   FROM cafe_menu_items i
                   JOIN cafes c ON c.id = i.cafe_id
                  WHERE c.contributor_id = $1`,
                [userId],
            )
            return {
                cafes: Number(cafes.rows[0]?.count ?? 0),
                menu: Number(menu.rows[0]?.count ?? 0),
            }
        })
        expect(counts).toEqual({ cafes: 1, menu: 1 })
    }, 20_000)

    test("uploaded objects must be ready, cafe photos, and owned by the submitter before any cafe is created", async () => {
        const userId = await createUser()
        const otherUser = await createUser()
        const app = buildApp()
        const ready = await createUpload(userId)
        const pending = await createUpload(userId, { status: "pending" })
        const foreign = await createUpload(otherUser)
        const avatar = await createUpload(userId, {
            purpose: "avatar",
            bucket: "avatars",
        })

        const attempts: Array<{ field: string; overrides: Record<string, unknown> }> = [
            {
                field: "thumbnail_upload_id",
                overrides: { thumbnail_upload_id: pending.id },
            },
            {
                field: "thumbnail_upload_id",
                overrides: { thumbnail_upload_id: foreign.id },
            },
            {
                field: "thumbnail_upload_id",
                overrides: { thumbnail_upload_id: avatar.id },
            },
            {
                field: "gallery_upload_ids",
                overrides: { gallery_upload_ids: [ready.id, pending.id] },
            },
            {
                field: "menu_items",
                overrides: {
                    menu_items: [
                        {
                            name: "Bad Photo Item",
                            category: "Espresso",
                            price: 150,
                            image_upload_id: foreign.id,
                        },
                    ],
                },
            },
            {
                field: "thumbnail_upload_id",
                overrides: { thumbnail_upload_id: randomUUID() },
            },
            {
                field: "thumbnail_url",
                overrides: { thumbnail_url: "https://evil.example/photo.webp" },
            },
        ]

        for (const attempt of attempts) {
            const response = await cafeSubmissionRequest(
                app,
                submissionBody({
                    name: `Invalid Upload ${randomUUID().slice(0, 8)}`,
                    ...attempt.overrides,
                }),
                { userId },
            )
            expect(response.status, attempt.field).toBe(422)
            const error = (await response.json()) as ErrorEnvelope
            expect(error.error.code, attempt.field).toBe("validation_failed")
        }

        const count = await withClient(async (client) => {
            const result = await client.query<{ count: string }>(
                "SELECT count(*)::text AS count FROM cafes WHERE contributor_id = $1",
                [userId],
            )
            return Number(result.rows[0]?.count ?? 0)
        })
        expect(count).toBe(0)

        const accepted = await cafeSubmissionRequest(
            app,
            submissionBody({
                name: `Valid Upload ${randomUUID().slice(0, 8)}`,
                thumbnail_upload_id: ready.id,
            }),
            { userId },
        )
        expect(accepted.status).toBe(201)
    }, 20_000)

    test("the contact form needs no session, sends a bounded message, and is rate limited", async () => {
        const sent: Array<Record<string, unknown>> = []
        const app = buildApp({
            sendContact: async (message) => {
                sent.push(message)
            },
        })
        const address = `198.51.100.${Math.floor(Math.random() * 200) + 1}`

        const valid = {
            name: "Contact Person",
            email: "person@example.test",
            subject: "Hello there",
            message: "I would like to ask about the café listings.",
        }

        const tooLong = await contactRequest(
            app,
            { ...valid, message: "x".repeat(20_000) },
            `${address.replace(/\.\d+$/, ".250")}`,
        )
        expect(tooLong.status).toBe(422)
        expect(((await tooLong.json()) as ErrorEnvelope).error.code).toBe(
            "validation_failed",
        )
        expect(sent).toHaveLength(0)

        for (let i = 0; i < CONTACT_RATE_LIMIT.limit; i += 1) {
            const accepted = await contactRequest(app, valid, address)
            expect(accepted.status, `request ${i}`).toBe(200)
            expect(await accepted.json()).toEqual({ success: true })
        }
        expect(sent).toHaveLength(CONTACT_RATE_LIMIT.limit)
        expect(sent[0]).toMatchObject(valid)

        const limited = await contactRequest(app, valid, address)
        expect(limited.status).toBe(429)
        const limitedError = (await limited.json()) as ErrorEnvelope
        expect(limitedError.error.code).toBe("rate_limited")
        expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0)
        expect(Number(limited.headers.get("ratelimit-limit"))).toBe(
            CONTACT_RATE_LIMIT.limit,
        )
        expect(sent).toHaveLength(CONTACT_RATE_LIMIT.limit)
    }, 20_000)
})
