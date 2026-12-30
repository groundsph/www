import { afterEach, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import bcrypt from "bcrypt"
import { reachableDatabaseUrl } from "../../__tests__/support"

const databaseUrl = await reachableDatabaseUrl()

const { createApp } = await import("../../app")
const { loadProfileFromDatabase } = await import("../../identity/profile")
const { hardDeleteExpiredAccounts } = await import("../repository")

interface ErrorEnvelope {
    error: { code: string; message: string; details: Record<string, unknown> }
}

interface SessionInput {
    id: string
    userId: string
    expiresAt: Date
    user: { id: string; email?: string | null; name?: string | null; image?: string | null }
}

interface Fixture {
    userId: string
    cafeId: string
    session: SessionInput
    password: string
    passwordHash: string
    schemaName: string
    dbUrl: string
    supporterPaymentIds: string[]
}

const createdFixtures: Fixture[] = []

function withSearchPath(baseUrl: string, schemaName: string): string {
    const url = new URL(baseUrl)
    url.searchParams.set("options", `-c search_path=${schemaName},public`)
    return url.toString()
}

async function withClient<T>(url: string, fn: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({ connectionString: url })
    await client.connect()
    try {
        return await fn(client)
    } finally {
        await client.end().catch(() => {})
    }
}

async function seedFixture(
    options: { withDevices?: boolean; phoneNumber?: string } = {},
): Promise<Fixture> {
    const userId = randomUUID()
    const cafeId = randomUUID()
    const schemaName = `acct_test_${userId.replace(/-/g, "").slice(0, 16)}`
    const password = "GroundsPH-Delete-1!"
    const passwordHash = await bcrypt.hash(password, 4)
    const dbUrl = withSearchPath(databaseUrl!, schemaName)
    const session: SessionInput = {
        id: `session-${userId}`,
        userId,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        user: {
            id: userId,
            email: `person-${userId}@example.test`,
            name: "Delete Me",
            image: null,
        },
    }

    const fixture: Fixture = {
        userId,
        cafeId,
        session,
        password,
        passwordHash,
        schemaName,
        dbUrl,
        supporterPaymentIds: [],
    }
    createdFixtures.push(fixture)

    await withClient(databaseUrl!, async (client) => {
        await client.query(
            `INSERT INTO cafes
                (id, name, slug, address_display, city_municipality, province, region, price_level, is_test)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true)`,
            [
                cafeId,
                "Account Deletion Fixture Cafe",
                `account-deletion-${userId}`,
                "123 Test Street",
                "Cebu City",
                "Cebu",
                "Central Visayas",
                "budget",
            ],
        )
        await client.query(
            `INSERT INTO "user" (
                id, name, email, username, image, bio, phone_number, phone_number_verified,
                role, is_supporter, support_since, supporter_expires_at, total_contribution,
                profile_completed, is_private, passport, stats, moderator_regions, dietary_allergens,
                email_verified
             ) VALUES (
                $1, $2, $3, $4, $5, $6, $7, true,
                'user', true, now(), now(), 42,
                true, true, $8, $9, $10, $11,
                true
             )`,
            [
                userId,
                "Delete Me",
                `person-${userId}@example.test`,
                `del_${userId.replace(/-/g, "").slice(0, 16)}`,
                "https://cdn.grounds.ph/avatar.png",
                "Personal bio that must be gone",
                options.phoneNumber ?? "+639171234567",
                { country: "PH" },
                { visits: 2 },
                ["Metro Manila"],
                ["milk"],
            ],
        )
        await client.query(
            `INSERT INTO account
                (id, account_id, provider_id, user_id, password, created_at, updated_at)
             VALUES (gen_random_uuid(), $1, 'credential', $2, $3, now(), now())`,
            [userId, userId, passwordHash],
        )
        for (const index of [1, 2]) {
            await client.query(
                `INSERT INTO session
                    (id, expires_at, token, user_id, created_at, updated_at)
                 VALUES (gen_random_uuid(), now() + interval '7 days', $1, $2, now(), now())`,
                [`token-${userId}-${index}`, userId],
            )
        }
        await client.query(
            `INSERT INTO notifications (id, user_id, type, title, message)
             VALUES (gen_random_uuid(), $1, 'system', 'Hello', 'Welcome')`,
            [userId],
        )
        await client.query(
            `INSERT INTO reviews (id, cafe_id, user_id, rating, comment)
             VALUES (gen_random_uuid(), $1, $2, 5, $3)`,
            [cafeId, userId, `Review by ${userId}`],
        )
        await client.query(
            `INSERT INTO cafe_visits (id, user_id, cafe_id, visited_at)
             VALUES (gen_random_uuid(), $1, $2, now())`,
            [userId, cafeId],
        )
        if (options.withDevices) {
            await client.query(`CREATE SCHEMA ${schemaName}`)
            await client.query(
                `CREATE TABLE ${schemaName}.devices (
                    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
                    user_id uuid NOT NULL
                )`,
            )
            await client.query(
                `CREATE TABLE ${schemaName}.widget_push_tokens (
                    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
                    device_id uuid NOT NULL REFERENCES ${schemaName}.devices(id) ON DELETE CASCADE,
                    token text NOT NULL
                )`,
            )
            await client.query(
                `CREATE TABLE ${schemaName}.device_topics (
                    device_id uuid NOT NULL REFERENCES ${schemaName}.devices(id) ON DELETE CASCADE,
                    topic text NOT NULL
                )`,
            )
            await client.query(
                `CREATE TABLE ${schemaName}.notification_preferences (
                    user_id uuid NOT NULL,
                    type text NOT NULL,
                    channel text NOT NULL,
                    enabled boolean NOT NULL DEFAULT true
                )`,
            )
            await client.query(
                `INSERT INTO ${schemaName}.devices (id, user_id)
                 VALUES (gen_random_uuid(), $1), (gen_random_uuid(), $1)`,
                [userId],
            )
            await client.query(
                `INSERT INTO ${schemaName}.widget_push_tokens (device_id, token)
                 SELECT id, 'widget-token-' || id::text FROM ${schemaName}.devices`,
            )
            await client.query(
                `INSERT INTO ${schemaName}.device_topics (device_id, topic)
                 SELECT id, 'review_reply' FROM ${schemaName}.devices`,
            )
            await client.query(
                `INSERT INTO ${schemaName}.notification_preferences (user_id, type, channel, enabled)
                 VALUES ($1, 'review_reply', 'push', true)`,
                [userId],
            )
        }
    })
    return fixture
}

async function cleanupFixture(fixture: Fixture): Promise<void> {
    await withClient(databaseUrl!, async (client) => {
        await client.query(`DROP SCHEMA IF EXISTS ${fixture.schemaName} CASCADE`)
        if (fixture.supporterPaymentIds.length > 0) {
            await client.query(
                "DELETE FROM supporter_subscriptions WHERE id = ANY($1::uuid[])",
                [fixture.supporterPaymentIds.splice(0)],
            )
        }
        await client.query("DELETE FROM blog_posts WHERE author_id = $1", [fixture.userId])
        await client.query("DELETE FROM events WHERE created_by = $1", [fixture.userId])
        await client.query("DELETE FROM cafes WHERE id = $1", [fixture.cafeId])
        await client.query("DELETE FROM \"user\" WHERE id = $1", [fixture.userId])
    })
}

function appFor(fixture: Fixture, options: { session?: SessionInput | null } = {}) {
    return createApp({
        databaseUrl: fixture.dbUrl,
        allowedOrigins: ["https://grounds.ph"],
        identity: {
            resolveSession: async () => (options.session === undefined ? fixture.session : options.session),
        },
    })
}

function deleteRequest(body: unknown): Request {
    return new Request("http://localhost/v1/me", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
    })
}

function readStoredZipFile(zip: Uint8Array, expectedName: string): string {
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
    for (let offset = 0; offset + 30 <= zip.length; offset += 1) {
        if (view.getUint32(offset, true) !== 0x04034b50) continue
        const method = view.getUint16(offset + 8, true)
        const compressedSize = view.getUint32(offset + 18, true)
        const nameLength = view.getUint16(offset + 26, true)
        const extraLength = view.getUint16(offset + 28, true)
        const nameBytes = zip.slice(offset + 30, offset + 30 + nameLength)
        const name = new TextDecoder().decode(nameBytes)
        if (name !== expectedName) continue
        if (method !== 0) throw new Error(`Unsupported compression method ${method}`)
        const start = offset + 30 + nameLength + extraLength
        return new TextDecoder().decode(zip.slice(start, start + compressedSize))
    }
    throw new Error(`Archive did not contain ${expectedName}`)
}

afterEach(async () => {
    for (const fixture of createdFixtures.splice(0)) {
        await cleanupFixture(fixture)
    }
})

describe("account deletion", () => {
    test.skipIf(databaseUrl === null)(
        "deleting an account requires re-authentication",
        async () => {
            const fixture = await seedFixture()
            const app = appFor(fixture)

            const noProof = await app.handle(deleteRequest({ confirm: "DELETE" }))
            expect(noProof.status).toBe(403)
            expect(((await noProof.json()) as ErrorEnvelope).error.code).toBe(
                "reauthentication_required",
            )

            const wrongPassword = await app.handle(
                deleteRequest({ confirm: "DELETE", password: "not-the-password" }),
            )
            expect(wrongPassword.status).toBe(403)
            expect(((await wrongPassword.json()) as ErrorEnvelope).error.code).toBe(
                "reauthentication_required",
            )

            const missingConfirmation = await app.handle(
                deleteRequest({ password: fixture.password }),
            )
            expect(missingConfirmation.status).toBe(422)
            expect(((await missingConfirmation.json()) as ErrorEnvelope).error.code).toBe(
                "validation_failed",
            )

            const row = await withClient(databaseUrl!, (client) =>
                client.query<{ deleted_at: Date | null }>(
                    "SELECT deleted_at FROM \"user\" WHERE id = $1",
                    [fixture.userId],
                ),
            )
            expect(row.rows[0]?.deleted_at).toBeNull()

            const sessions = await withClient(databaseUrl!, (client) =>
                client.query<{ count: string }>(
                    "SELECT count(*)::text AS count FROM session WHERE user_id = $1",
                    [fixture.userId],
                ),
            )
            expect(Number(sessions.rows[0]?.count)).toBe(2)
        }
    )

    test.skipIf(databaseUrl === null)(
        "after deletion every session is invalid, push tokens are gone and personal data is nulled",
        async () => {
            const fixture = await seedFixture({ withDevices: true })
            const app = appFor(fixture)

            const response = await app.handle(
                deleteRequest({ confirm: "DELETE", password: fixture.password, reason: "done" }),
            )
            expect(response.status).toBe(200)
            const body = (await response.json()) as {
                deleted: boolean
                deleted_at: string
                hard_delete_at: string
                hard_delete_within_days: number
                sessions_revoked: number
                push_tokens_deleted: boolean
            }
            expect(body.deleted).toBe(true)
            expect(body.hard_delete_within_days).toBe(30)
            expect(Number.isNaN(Date.parse(body.deleted_at))).toBe(false)
            expect(Number.isNaN(Date.parse(body.hard_delete_at))).toBe(false)
            expect(body.sessions_revoked).toBe(2)
            expect(body.push_tokens_deleted).toBe(true)

            const expectedWindowMs =
                Date.parse(body.hard_delete_at) - Date.parse(body.deleted_at)
            expect(Math.round(expectedWindowMs / (24 * 60 * 60 * 1000))).toBe(30)

            await withClient(databaseUrl!, async (client) => {
                const userRow = await client.query<Record<string, unknown>>(
                    "SELECT * FROM \"user\" WHERE id = $1",
                    [fixture.userId],
                )
                expect(userRow.rowCount).toBe(1)
                const row = userRow.rows[0]!
                expect(row.deleted_at).not.toBeNull()
                expect(new Date(row.deleted_at as string).toISOString()).toBe(body.deleted_at)
                expect(new Date(row.hard_delete_at as string).toISOString()).toBe(
                    body.hard_delete_at,
                )
                expect(row.name).toBe("Deleted user")
                expect(String(row.email)).not.toContain(fixture.userId)
                expect(String(row.email)).not.toContain("person-")
                expect(String(row.email)).toMatch(/@deleted\.invalid$/)
                expect(row.username).toBeNull()
                expect(row.image).toBeNull()
                expect(row.bio).toBeNull()
                expect(row.phone_number).toBeNull()
                expect(row.passport).toBeNull()
                expect(row.stats).toBeNull()
                expect(row.moderator_regions).toBeNull()
                expect(row.dietary_allergens).toBeNull()
                expect(row.is_supporter).toBe(false)
                expect(row.support_since).toBeNull()
                expect(row.supporter_expires_at).toBeNull()
                expect(Number(row.total_contribution)).toBe(0)
                expect(row.profile_completed).toBe(false)
                expect(row.is_private).toBe(false)
                expect(row.role).toBe("user")
                expect(row.email_verified).toBe(false)

                const sessions = await client.query<{ count: string }>(
                    "SELECT count(*)::text AS count FROM session WHERE user_id = $1",
                    [fixture.userId],
                )
                expect(Number(sessions.rows[0]?.count)).toBe(0)

                const accounts = await client.query<{ count: string }>(
                    "SELECT count(*)::text AS count FROM account WHERE user_id = $1",
                    [fixture.userId],
                )
                expect(Number(accounts.rows[0]?.count)).toBe(0)

                const notifications = await client.query<{ count: string }>(
                    "SELECT count(*)::text AS count FROM notifications WHERE user_id = $1",
                    [fixture.userId],
                )
                expect(Number(notifications.rows[0]?.count)).toBe(0)

                const devices = await client.query<{ count: string }>(
                    `SELECT count(*)::text AS count FROM ${fixture.schemaName}.devices WHERE user_id = $1`,
                    [fixture.userId],
                )
                expect(Number(devices.rows[0]?.count)).toBe(0)

                const tokens = await client.query<{ count: string }>(
                    `SELECT count(*)::text AS count FROM ${fixture.schemaName}.widget_push_tokens`,
                )
                expect(Number(tokens.rows[0]?.count)).toBe(0)

                const topics = await client.query<{ count: string }>(
                    `SELECT count(*)::text AS count FROM ${fixture.schemaName}.device_topics`,
                )
                expect(Number(topics.rows[0]?.count)).toBe(0)

                const preferences = await client.query<{ count: string }>(
                    `SELECT count(*)::text AS count FROM ${fixture.schemaName}.notification_preferences WHERE user_id = $1`,
                    [fixture.userId],
                )
                expect(Number(preferences.rows[0]?.count)).toBe(0)
            })

            // The guard still rejects a resolver that returns the stale session.
            const afterDelete = await app.handle(
                new Request("http://localhost/v1/me/export"),
            )
            expect(afterDelete.status).toBe(401)
            expect(((await afterDelete.json()) as ErrorEnvelope).error.code).toBe(
                "unauthenticated",
            )

            const profile = await loadProfileFromDatabase(fixture.userId)
            expect(profile).toBeNull()
        }
    )

    test.skipIf(databaseUrl === null)(
        "deleting an account removes authored content and detaches submitted cafes",
        async () => {
            const fixture = await seedFixture()
            const app = appFor(fixture)
            const suffix = fixture.userId.slice(0, 8)

            await withClient(databaseUrl!, async (client) => {
                await client.query(
                    `UPDATE cafes
                        SET contributor_id = $1,
                            owner_ids = ARRAY[$1::uuid],
                            is_claimed = true
                      WHERE id = $2`,
                    [fixture.userId, fixture.cafeId],
                )
                await client.query(
                    `INSERT INTO cafe_menu_items
                        (id, cafe_id, name, category, price, last_updated_by)
                     VALUES (gen_random_uuid(), $1, 'Account Fixture Latte', 'coffee', 120, $2)`,
                    [fixture.cafeId, fixture.userId],
                )
                await client.query(
                    `INSERT INTO blog_posts
                        (id, author_id, title, slug, content)
                     VALUES (gen_random_uuid(), $1, 'Account Fixture Blog', $2, 'Body')`,
                    [fixture.userId, `account-fixture-blog-${suffix}`],
                )
                await client.query(
                    `INSERT INTO events (id, title, start_date, created_by)
                     VALUES (gen_random_uuid(), 'Account Fixture Event', now(), $1)`,
                    [fixture.userId],
                )
                await client.query(
                    `INSERT INTO cafe_claims
                        (id, cafe_id, user_id, proof_text)
                     VALUES (gen_random_uuid(), $1, $2, 'Fixture claim')`,
                    [fixture.cafeId, fixture.userId],
                )
                await client.query(
                    `INSERT INTO cafe_edit_suggestions
                        (id, cafe_id, user_id, suggested_changes)
                     VALUES (gen_random_uuid(), $1, $2, '{}'::jsonb)`,
                    [fixture.cafeId, fixture.userId],
                )
                await client.query(
                    `INSERT INTO menu_item_suggestions
                        (id, cafe_id, user_id, type, suggested_data)
                     VALUES (gen_random_uuid(), $1, $2, 'add', '{}'::jsonb)`,
                    [fixture.cafeId, fixture.userId],
                )
                await client.query(
                    `INSERT INTO owner_verification_requests
                        (id, cafe_id, user_id, verification_type)
                     VALUES (gen_random_uuid(), $1, $2, 'owner')`,
                    [fixture.cafeId, fixture.userId],
                )
                await client.query(
                    `UPDATE cafe_visits SET companions = ARRAY[$1::uuid] WHERE user_id = $1`,
                    [fixture.userId],
                )
            })

            const response = await app.handle(
                deleteRequest({ confirm: "DELETE", password: fixture.password }),
            )
            expect(response.status).toBe(200)

            await withClient(databaseUrl!, async (client) => {
                const cafe = await client.query<{
                    contributor_id: string | null
                    owner_ids: string[] | null
                    is_claimed: boolean
                }>(
                    "SELECT contributor_id, owner_ids, is_claimed FROM cafes WHERE id = $1",
                    [fixture.cafeId],
                )
                expect(cafe.rows[0]?.contributor_id).toBeNull()
                expect(cafe.rows[0]?.owner_ids).toBeNull()
                expect(cafe.rows[0]?.is_claimed).toBe(false)

                const blogs = await client.query<{ count: string }>(
                    "SELECT count(*)::text AS count FROM blog_posts WHERE author_id = $1",
                    [fixture.userId],
                )
                expect(Number(blogs.rows[0]?.count)).toBe(0)

                const events = await client.query<{ count: string }>(
                    "SELECT count(*)::text AS count FROM events WHERE created_by = $1",
                    [fixture.userId],
                )
                expect(Number(events.rows[0]?.count)).toBe(0)

                for (const [table, column] of [
                    ["cafe_claims", "user_id"],
                    ["cafe_edit_suggestions", "user_id"],
                    ["menu_item_suggestions", "user_id"],
                    ["owner_verification_requests", "user_id"],
                ] as const) {
                    const rows = await client.query<{ count: string }>(
                        `SELECT count(*)::text AS count FROM ${table} WHERE ${column} = $1`,
                        [fixture.userId],
                    )
                    expect(Number(rows.rows[0]?.count)).toBe(0)
                }

                const menuItems = await client.query<{ last_updated_by: string | null }>(
                    "SELECT last_updated_by FROM cafe_menu_items WHERE cafe_id = $1",
                    [fixture.cafeId],
                )
                expect(menuItems.rowCount).toBeGreaterThan(0)
                expect(menuItems.rows.every((row) => row.last_updated_by === null)).toBe(true)

                const visit = await client.query<{ companions: string[] | null }>(
                    "SELECT companions FROM cafe_visits WHERE user_id = $1",
                    [fixture.userId],
                )
                expect(visit.rowCount).toBe(1)
                expect(visit.rows[0]?.companions ?? []).not.toContain(fixture.userId)
            })
        }
    )

    test.skipIf(databaseUrl === null)(
        "the account's reviews and visits survive under a tombstoned account",
        async () => {
            const fixture = await seedFixture()
            const app = appFor(fixture)

            const response = await app.handle(
                deleteRequest({ confirm: "DELETE", password: fixture.password }),
            )
            expect(response.status).toBe(200)

            await withClient(databaseUrl!, async (client) => {
                const reviews = await client.query<{
                    user_id: string
                    comment: string
                }>("SELECT user_id, comment FROM reviews WHERE cafe_id = $1", [
                    fixture.cafeId,
                ])
                expect(reviews.rowCount).toBe(1)
                expect(reviews.rows[0]!.user_id).toBe(fixture.userId)
                expect(reviews.rows[0]!.comment).toBe(`Review by ${fixture.userId}`)

                const visits = await client.query<{ user_id: string }>(
                    "SELECT user_id FROM cafe_visits WHERE cafe_id = $1",
                    [fixture.cafeId],
                )
                expect(visits.rowCount).toBe(1)
                expect(visits.rows[0]!.user_id).toBe(fixture.userId)

                const tombstone = await client.query<{ deleted_at: Date | null }>(
                    "SELECT deleted_at FROM \"user\" WHERE id = $1",
                    [fixture.userId],
                )
                expect(tombstone.rows[0]?.deleted_at).not.toBeNull()
            })
        }
    )

    test.skipIf(databaseUrl === null)(
        "deleting an account detaches supporter payments and clears supporter status",
        async () => {
            const fixture = await seedFixture()
            const app = appFor(fixture)
            const paymentId = randomUUID()
            const externalTransactionId = `bmc-${paymentId}`
            await withClient(databaseUrl!, async (client) => {
                await client.query(
                    `INSERT INTO supporter_subscriptions
                        (id, user_id, provider, external_transaction_id, email, from_name, amount, currency,
                         is_subscription, is_first_subscription, tier_name, created_at)
                     VALUES ($1, $2, 'buymeacoffee', $3, $4, 'Delete Me', 12, 'USD', false, false, 'Supporter', now())`,
                    [
                        paymentId,
                        fixture.userId,
                        externalTransactionId,
                        `person-${fixture.userId}@example.test`,
                    ],
                )
            })
            fixture.supporterPaymentIds.push(paymentId)

            const response = await app.handle(
                deleteRequest({ confirm: "DELETE", password: fixture.password }),
            )
            expect(response.status).toBe(200)

            await withClient(databaseUrl!, async (client) => {
                const userRow = await client.query<{
                    is_supporter: boolean
                    support_since: Date | null
                    supporter_expires_at: Date | null
                }>(
                    `SELECT is_supporter, support_since, supporter_expires_at
                       FROM "user"
                      WHERE id = $1`,
                    [fixture.userId],
                )
                expect(userRow.rows[0]?.is_supporter).toBe(false)
                expect(userRow.rows[0]?.support_since).toBeNull()
                expect(userRow.rows[0]?.supporter_expires_at).toBeNull()

                const payment = await client.query<{
                    id: string
                    user_id: string | null
                    provider: string
                    external_transaction_id: string | null
                }>(
                    `SELECT id, user_id, provider, external_transaction_id
                       FROM supporter_subscriptions
                      WHERE id = $1`,
                    [paymentId],
                )
                expect(payment.rowCount).toBe(1)
                expect(payment.rows[0]?.user_id).toBeNull()
                expect(payment.rows[0]?.provider).toBe("buymeacoffee")
                expect(payment.rows[0]?.external_transaction_id).toBe(
                    externalTransactionId,
                )
            })
        }
    )

    test.skipIf(databaseUrl === null)(
        "a deleted account cannot be read through an endpoint",
        async () => {
            const fixture = await seedFixture()
            const app = appFor(fixture)

            const before = await app.handle(new Request("http://localhost/v1/me/export"))
            expect(before.status).toBe(200)

            const deleted = await app.handle(
                deleteRequest({ confirm: "DELETE", password: fixture.password }),
            )
            expect(deleted.status).toBe(200)

            const exportAfter = await app.handle(
                new Request("http://localhost/v1/me/export"),
            )
            expect(exportAfter.status).toBe(401)
            expect(((await exportAfter.json()) as ErrorEnvelope).error.code).toBe(
                "unauthenticated",
            )

            const deleteAgain = await app.handle(
                deleteRequest({ confirm: "DELETE", password: fixture.password }),
            )
            expect(deleteAgain.status).toBe(401)
        }
    )

    test.skipIf(databaseUrl === null)(
        "hard delete removes accounts after the stated window",
        async () => {
            const fixture = await seedFixture()
            const app = appFor(fixture)
            const deleted = await app.handle(
                deleteRequest({ confirm: "DELETE", password: fixture.password }),
            )
            expect(deleted.status).toBe(200)

            const future = new Date(Date.now() + 31 * 24 * 60 * 60 * 1000)
            const removed = await hardDeleteExpiredAccounts(databaseUrl!, future)
            expect(removed).toBeGreaterThanOrEqual(1)

            await withClient(databaseUrl!, async (client) => {
                const row = await client.query<{ count: string }>(
                    "SELECT count(*)::text AS count FROM \"user\" WHERE id = $1",
                    [fixture.userId],
                )
                expect(Number(row.rows[0]?.count)).toBe(0)
            })
        }
    )

    test.skipIf(databaseUrl === null)(
        "deleting an account detaches App Store supporter payments like other supporter payments",
        async () => {
            const fixture = await seedFixture()
            const app = appFor(fixture)
            const paymentId = randomUUID()
            const externalTransactionId = `otx-${paymentId}`
            const signedAt = new Date("2027-01-10T00:00:00.000Z")
            const expiresAt = new Date("2027-02-10T00:00:00.000Z")
            await withClient(databaseUrl!, async (client) => {
                await client.query(
                    `INSERT INTO supporter_subscriptions
                        (id, user_id, provider, external_transaction_id, email, from_name,
                         amount, currency, is_subscription, is_lifetime, supporter_expires_at,
                         environment, signed_at, created_at)
                     VALUES ($1, $2, 'app_store', $3, $4, 'App Store', 149, 'PHP', true, false,
                             $5, 'Sandbox', $6, $6)`,
                    [
                        paymentId,
                        fixture.userId,
                        externalTransactionId,
                        `person-${fixture.userId}@example.test`,
                        expiresAt,
                        signedAt,
                    ],
                )
            })
            fixture.supporterPaymentIds.push(paymentId)

            const response = await app.handle(
                deleteRequest({ confirm: "DELETE", password: fixture.password }),
            )
            expect(response.status).toBe(200)

            await withClient(databaseUrl!, async (client) => {
                const userRow = await client.query<{
                    is_supporter: boolean
                    support_since: Date | null
                    supporter_expires_at: Date | null
                }>(
                    `SELECT is_supporter, support_since, supporter_expires_at
                       FROM "user"
                      WHERE id = $1`,
                    [fixture.userId],
                )
                expect(userRow.rows[0]?.is_supporter).toBe(false)
                expect(userRow.rows[0]?.support_since).toBeNull()
                expect(userRow.rows[0]?.supporter_expires_at).toBeNull()

                const payment = await client.query<{
                    user_id: string | null
                    provider: string
                    external_transaction_id: string | null
                    environment: string | null
                    signed_at: Date | null
                }>(
                    `SELECT user_id, provider, external_transaction_id, environment, signed_at
                       FROM supporter_subscriptions
                      WHERE id = $1`,
                    [paymentId],
                )
                expect(payment.rowCount).toBe(1)
                expect(payment.rows[0]?.user_id).toBeNull()
                expect(payment.rows[0]?.provider).toBe("app_store")
                expect(payment.rows[0]?.external_transaction_id).toBe(
                    externalTransactionId,
                )
                expect(payment.rows[0]?.environment).toBe("Sandbox")
                expect(new Date(payment.rows[0]!.signed_at!).toISOString()).toBe(
                    signedAt.toISOString(),
                )
            })
        },
    )
})

describe("account export", () => {
    test.skipIf(databaseUrl === null)(
        "the export returns the caller's data as a downloadable archive",
        async () => {
            const fixture = await seedFixture()
            const app = appFor(fixture)
            const response = await app.handle(
                new Request("http://localhost/v1/me/export"),
            )
            expect(response.status).toBe(200)
            expect(response.headers.get("content-type")).toBe("application/zip")
            const disposition = response.headers.get("content-disposition") ?? ""
            expect(disposition).toContain("attachment")
            expect(disposition).toContain(".zip")
            expect(response.headers.get("cache-control")).toBe("private, no-store")
            expect(response.headers.get("vary")).toContain("Authorization")
            expect(response.headers.get("x-request-id")).toBeTruthy()
            expect(
                Number.isNaN(Date.parse(response.headers.get("x-server-time") ?? "")),
            ).toBe(false)

            const zip = new Uint8Array(await response.arrayBuffer())
            expect(zip.slice(0, 4)).toEqual(new Uint8Array([0x50, 0x4b, 0x03, 0x04]))
            const json = JSON.parse(readStoredZipFile(zip, "groundsph-data.json")) as {
                format: string
                account: {
                    id: string
                    email: string
                    username: string
                    bio: string
                    password?: unknown
                }
                authentication: { providers: Array<{ provider_id: string }> }
                reviews: Array<{ comment: string }>
                visits: Array<{ cafe_id: string }>
            }

            expect(json.format).toBe("groundsph.account.export")
            expect(json.account.id).toBe(fixture.userId)
            expect(json.account.email).toBe(`person-${fixture.userId}@example.test`)
            expect(json.account.bio).toBe("Personal bio that must be gone")
            expect(json.account.password).toBeUndefined()
            expect(json.authentication.providers.some((p) => p.provider_id === "credential")).toBe(
                true,
            )
            expect(json.reviews).toHaveLength(1)
            expect(json.reviews[0]!.comment).toBe(`Review by ${fixture.userId}`)
            expect(json.visits).toHaveLength(1)
            expect(json.visits[0]!.cafe_id).toBe(fixture.cafeId)
            expect(JSON.stringify(json)).not.toContain(fixture.passwordHash)
        }
    )

    test.skipIf(databaseUrl === null)(
        "the export carries provider and external transaction id for the caller's supporter payments only",
        async () => {
            const fixture = await seedFixture()
            const other = await seedFixture({ phoneNumber: "+639171234569" })
            const app = appFor(fixture)
            const paymentIds = [randomUUID(), randomUUID(), randomUUID()]
            const [kofiPaymentId, bmcPaymentId, otherPaymentId] = paymentIds as [
                string,
                string,
                string,
            ]
            const kofiTransactionId = `kofi-${kofiPaymentId}`
            const bmcExternalTransactionId = `bmc-${bmcPaymentId}`
            const otherExternalTransactionId = `bmc-${otherPaymentId}`
            const createdAt = new Date(Date.UTC(2026, 11, 1, 0, 0, 0))
            await withClient(databaseUrl!, async (client) => {
                await client.query(
                    `INSERT INTO supporter_subscriptions
                        (id, user_id, provider, kofi_transaction_id, external_transaction_id,
                         email, from_name, amount, currency, message, is_subscription,
                         is_first_subscription, tier_name, created_at)
                     VALUES
                        ($1, $2, 'kofi', $3, NULL, $4, 'Caller', 5, 'USD', 'legacy', false, false, 'Coffee', $5),
                        ($6, $2, 'buymeacoffee', NULL, $7, $4, 'Caller', 10, 'USD', 'new', true, true, 'Supporter', $5),
                        ($8, $9, 'buymeacoffee', NULL, $10, $11, 'Other', 20, 'USD', 'other', false, false, NULL, $5)`,
                    [
                        kofiPaymentId,
                        fixture.userId,
                        kofiTransactionId,
                        `person-${fixture.userId}@example.test`,
                        createdAt,
                        bmcPaymentId,
                        bmcExternalTransactionId,
                        otherPaymentId,
                        other.userId,
                        otherExternalTransactionId,
                        `person-${other.userId}@example.test`,
                    ],
                )
            })
            fixture.supporterPaymentIds.push(kofiPaymentId, bmcPaymentId)
            other.supporterPaymentIds.push(otherPaymentId)

            const response = await app.handle(
                new Request("http://localhost/v1/me/export"),
            )
            expect(response.status).toBe(200)
            const zip = new Uint8Array(await response.arrayBuffer())
            const json = JSON.parse(readStoredZipFile(zip, "groundsph-data.json")) as {
                supporter_payments: Array<Record<string, unknown>>
            }

            expect(json.supporter_payments).toHaveLength(2)
            const kofiPayment = json.supporter_payments.find(
                (payment) => payment.kofi_transaction_id === kofiTransactionId,
            )
            const bmcPayment = json.supporter_payments.find(
                (payment) =>
                    payment.external_transaction_id === bmcExternalTransactionId,
            )
            expect(kofiPayment).toBeDefined()
            expect(bmcPayment).toBeDefined()
            expect(kofiPayment?.provider).toBe("kofi")
            expect(kofiPayment?.external_transaction_id).toBeNull()
            expect(bmcPayment?.provider).toBe("buymeacoffee")
            expect(bmcPayment?.external_transaction_id).toBe(bmcExternalTransactionId)

            const existingFields = [
                "kofi_transaction_id",
                "email",
                "from_name",
                "amount",
                "currency",
                "message",
                "is_subscription",
                "is_first_subscription",
                "tier_name",
                "created_at",
            ]
            for (const field of existingFields) {
                expect(Object.keys(bmcPayment!)).toContain(field)
                expect(Object.keys(kofiPayment!)).toContain(field)
            }
            expect(Object.keys(bmcPayment!)).toEqual(
                expect.arrayContaining(["provider", "external_transaction_id"]),
            )

            const serialized = JSON.stringify(json.supporter_payments)
            expect(serialized).not.toContain(otherExternalTransactionId)
            expect(serialized).not.toContain(`person-${other.userId}@example.test`)
        }
    )

    test.skipIf(databaseUrl === null)(
        "the export includes App Store supporter payments with their provider, environment and signing date",
        async () => {
            const fixture = await seedFixture()
            const app = appFor(fixture)
            const paymentId = randomUUID()
            const externalTransactionId = `otx-${paymentId}`
            const signedAt = new Date("2027-01-10T00:00:00.000Z")
            const expiresAt = new Date("2027-02-10T00:00:00.000Z")
            await withClient(databaseUrl!, async (client) => {
                await client.query(
                    `INSERT INTO supporter_subscriptions
                        (id, user_id, provider, external_transaction_id, email, from_name,
                         amount, currency, is_subscription, is_lifetime, supporter_expires_at,
                         environment, signed_at, created_at)
                     VALUES ($1, $2, 'app_store', $3, $4, 'App Store', 149, 'PHP', true, false,
                             $5, 'Sandbox', $6, $6)`,
                    [
                        paymentId,
                        fixture.userId,
                        externalTransactionId,
                        `person-${fixture.userId}@example.test`,
                        expiresAt,
                        signedAt,
                    ],
                )
            })
            fixture.supporterPaymentIds.push(paymentId)

            const response = await app.handle(
                new Request("http://localhost/v1/me/export"),
            )
            expect(response.status).toBe(200)
            const zip = new Uint8Array(await response.arrayBuffer())
            const json = JSON.parse(readStoredZipFile(zip, "groundsph-data.json")) as {
                supporter_payments: Array<Record<string, unknown>>
            }
            const payment = json.supporter_payments.find(
                (entry) => entry.external_transaction_id === externalTransactionId,
            )
            expect(payment).toBeDefined()
            expect(payment?.provider).toBe("app_store")
            expect(payment?.environment).toBe("Sandbox")
            expect(payment?.signed_at).toBe(signedAt.toISOString())
            expect(payment?.amount).toBe(149)
            expect(payment?.currency).toBe("PHP")
        },
    )

    test.skipIf(databaseUrl === null)(
        "the export requires a session",
        async () => {
            const fixture = await seedFixture()
            const app = appFor(fixture, { session: null })
            const response = await app.handle(new Request("http://localhost/v1/me/export"))
            expect(response.status).toBe(401)
        }
    )
})

describe("privacy inventory", () => {
    test("the privacy inventory names what is collected, retention windows and deletion behaviour", async () => {
        const app = createApp({
            databaseUrl: "postgres://nobody:nobody@127.0.0.1:1/unreachable",
        })

        for (const path of ["/v1/platform/meta/privacy"]) {
            const response = await app.handle(new Request(`http://localhost${path}`))
            expect(response.status).toBe(200)
            const body = (await response.json()) as {
                version: string
                data_collected: Array<{
                    category: string
                    fields: string[]
                    purpose: string
                }>
                retention: Record<string, { days: number | null; description: string }>
                deletion: {
                    endpoint: string
                    reauthentication_required: boolean
                    hard_delete_within_days: number
                    hard_delete_description: string
                    sessions_revoked_immediately: boolean
                    push_tokens_deleted_immediately: boolean
                    personal_data_anonymised_immediately: boolean
                    reviews_and_visits_retained_under_tombstone: boolean
                    in_app_available: boolean
                    in_app_path: string
                    app_store_requirement: string
                    export_endpoint: string
                }
            }

            expect(body.version).toBe("1")
            const categories = body.data_collected.map((entry) => entry.category)
            expect(categories).toEqual(
                expect.arrayContaining([
                    "contact_info",
                    "profile",
                    "user_content",
                    "location",
                    "identifiers",
                    "usage_data",
                    "diagnostics",
                    "payment_records",
                    "moderation_records",
                    "push_tokens",
                ]),
            )
            const contact = body.data_collected.find(
                (entry) => entry.category === "contact_info",
            )!
            expect(contact.fields).toEqual(expect.arrayContaining(["email", "name"]))
            expect(contact.purpose.length).toBeGreaterThan(0)

            expect(body.retention.sessions?.days).toBe(7)
            expect(body.retention.system_logs?.days).toBe(180)
            expect(body.retention.deleted_accounts?.days).toBe(30)
            expect(body.retention.reviews?.days).toBeNull()
            expect(body.retention.visits?.days).toBeNull()
            expect(body.retention.sessions?.description.length).toBeGreaterThan(0)

            expect(body.deletion.endpoint).toBe("DELETE /v1/me")
            expect(body.deletion.export_endpoint).toBe("GET /v1/me/export")
            expect(body.deletion.reauthentication_required).toBe(true)
            expect(body.deletion.hard_delete_within_days).toBe(30)
            expect(body.deletion.hard_delete_description).toContain("30 days")
            expect(body.deletion.sessions_revoked_immediately).toBe(true)
            expect(body.deletion.push_tokens_deleted_immediately).toBe(true)
            expect(body.deletion.personal_data_anonymised_immediately).toBe(true)
            expect(body.deletion.reviews_and_visits_retained_under_tombstone).toBe(true)
            expect(body.deletion.in_app_available).toBe(true)
            expect(body.deletion.in_app_path).toContain("Settings")
            expect(body.deletion.app_store_requirement).toContain("5.1.1(v)")
        }
    })

    test("the privacy inventory covers App Store purchases and names no retired payment provider", async () => {
        const app = createApp({
            databaseUrl: "postgres://nobody:nobody@127.0.0.1:1/unreachable",
        })
        const response = await app.handle(
            new Request("http://localhost/v1/platform/meta/privacy"),
        )
        expect(response.status).toBe(200)
        const body = (await response.json()) as {
            data_collected: Array<{
                category: string
                fields: string[]
                purpose: string
                shared_with: string[]
            }>
        }
        const paymentRecords = body.data_collected.find(
            (entry) => entry.category === "payment_records",
        )
        expect(paymentRecords?.fields).toEqual([
            "supporter_subscription",
            "provider",
            "environment",
            "amount",
            "currency",
            "transaction_id",
            "signed_at",
        ])
        expect(paymentRecords?.purpose.toLowerCase()).toContain("app store")
        expect(paymentRecords?.shared_with.join(" ").toLowerCase()).toContain(
            "app store",
        )
        const serialized = JSON.stringify(body).toLowerCase()
        for (const provider of ["kofi", "ko-fi", "buymeacoffee", "buy me a coffee"]) {
            expect(serialized).not.toContain(provider)
        }
    })
})
