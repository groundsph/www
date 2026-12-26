import { afterAll, afterEach, describe, expect, test } from "bun:test"
import { createHash, randomUUID } from "node:crypto"
import bcrypt from "bcrypt"
import { Client } from "pg"
import { reachableDatabaseUrl } from "../../__tests__/support"

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

const databaseUrl = await reachableDatabaseUrl()
if (databaseUrl) process.env.DATABASE_URL = databaseUrl
const { createApp } = await import("../../app")
const { toPublicProfile } = await import("../profile-projection")
const { loadPublicProfileByUsername } = await import("../repository")

const run = randomUUID().replace(/-/g, "").slice(0, 8)
const createdUserIds: string[] = []
const createdRateBuckets: Array<{ scope: string; subjectId: string }> = []

async function withClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    if (!databaseUrl) throw new Error("database unavailable")
    const client = new Client({ connectionString: databaseUrl })
    await client.connect()
    try {
        return await fn(client)
    } finally {
        await client.end().catch(() => {})
    }
}

async function query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
): Promise<T[]> {
    return withClient(async (client) => {
        const result = await client.query<T>(sql, params)
        return result.rows
    })
}

interface TestUser {
    id: string
    username: string
    email: string
}

async function createUser(
    label: string,
    options: {
        role?: "user" | "writer" | "moderator" | "admin"
        username?: string
        password?: string
        isPrivate?: boolean
        dietaryAllergens?: string[] | null
    } = {},
): Promise<TestUser> {
    const id = randomUUID()
    const username = options.username ?? `t_${id.replace(/-/g, "").slice(0, 10)}`
    const email = `${label}-${id}@example.test`
    createdUserIds.push(id)
    await query(
        `INSERT INTO "user"
            (id, name, email, username, role, is_private, profile_completed, dietary_allergens)
         VALUES ($1, $2, $3, $4, $5, $6, false, $7)`,
        [
            id,
            label,
            email,
            username,
            options.role ?? "user",
            options.isPrivate ?? false,
            options.dietaryAllergens ?? null,
        ],
    )
    if (options.password) {
        const hash = await bcrypt.hash(options.password, 10)
        await query(
            `INSERT INTO account
                (id, account_id, provider_id, user_id, password, created_at, updated_at)
             VALUES ($1, $2, 'credential', $3, $4, now(), now())`,
            [randomUUID(), id, id, hash],
        )
    }
    return { id, username, email }
}

async function createSession(userId: string, label = "session"): Promise<{ id: string; token: string }> {
    const id = randomUUID()
    const token = `${label}-${randomUUID()}`
    await query(
        `INSERT INTO session
            (id, expires_at, token, created_at, updated_at, user_id, ip_address, user_agent)
         VALUES ($1, now() + interval '7 days', $2, now(), now(), $3, '198.51.100.9', $4)`,
        [id, token, userId, `agent/${label}`],
    )
    return { id, token }
}

function createTestApp() {
    return createApp({
        allowedOrigins: ["https://grounds.ph"],
        resolveSession: async (request) => {
            const userId = request.headers.get("x-test-user")
            if (!userId) return null
            const sessionId =
                request.headers.get("x-test-session") ?? `test-session-${userId}`
            return {
                id: sessionId,
                userId,
                createdAt: new Date(),
                expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                user: {
                    id: userId,
                    email: `${userId}@example.test`,
                    name: "Test User",
                    image: null,
                },
            }
        },
    })
}

function request(
    app: ReturnType<typeof createApp>,
    path: string,
    options: {
        method?: string
        userId?: string
        sessionId?: string
        body?: unknown
        headers?: Record<string, string>
    } = {},
) {
    const headers: Record<string, string> = { ...options.headers }
    if (options.userId) headers["x-test-user"] = options.userId
    if (options.sessionId) headers["x-test-session"] = options.sessionId
    if (options.body !== undefined) headers["content-type"] = "application/json"
    return app.handle(
        new Request(`http://localhost${path}`, {
            method: options.method ?? "GET",
            headers,
            body:
                options.body !== undefined
                    ? JSON.stringify(options.body)
                    : undefined,
        }),
    )
}


async function addOAuthAccount(userId: string, provider: string): Promise<void> {
    await query(
        `INSERT INTO account
            (id, account_id, provider_id, user_id, created_at, updated_at)
         VALUES ($1, $2, $3, $4, now(), now())`,
        [randomUUID(), `${provider}-${randomUUID()}`, provider, userId],
    )
}

async function addPasskey(userId: string): Promise<void> {
    await query(
        `INSERT INTO passkey
            (id, name, public_key, user_id, credential_id, counter,
             device_type, backed_up, aaguid, created_at)
         VALUES ($1, 'iPhone', $2, $3, $4, 0, 'singleDevice', false, $5, now())`,
        [
            randomUUID(),
            `pub-${randomUUID()}`,
            userId,
            `cred-${randomUUID()}`,
            randomUUID(),
        ],
    )
}

afterEach(async () => {
    if (!databaseUrl) return
    const userIds = createdUserIds.splice(0)
    await withClient(async (client) => {
        if (userIds.length > 0) {
            await client.query(
                `DELETE FROM verification
                  WHERE CASE WHEN identifier LIKE 'me-confirmation:%'
                             THEN value::jsonb ->> 'user_id' END = ANY($1::text[])`,
                [userIds],
            )
            await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [
                userIds,
            ])
        }
        for (const bucket of createdRateBuckets.splice(0)) {
            await client.query(
                "DELETE FROM rate_limit_buckets WHERE scope = $1 AND subject_id = $2",
                [bucket.scope, bucket.subjectId],
            )
        }
        await client.query(
            "DELETE FROM rate_limit_buckets WHERE scope = $1 AND subject_id = $2",
            ["me-username-available", "unknown"],
        )
    })
})

afterAll(() => {
    // Pools created by the API repositories are lazy and allow idle exit.
})

describe("me profile", () => {
    test("a person reads and edits their own profile, including username", async () => {
        const user = await createUser("Alice", {
            dietaryAllergens: ["milk"],
        })
        const taken = await createUser("Taken", { username: `taken_name_${run}` })
        const app = createTestApp()

        const before = await request(app, "/v1/me", { userId: user.id })
        expect(before.status).toBe(200)
        const beforeBody = (await before.json()) as {
            profile: {
                username: string
                display_name: string
                dietary_allergens: string[] | null
            }
        }
        expect(beforeBody.profile.username).toBe(user.username)
        expect(beforeBody.profile.display_name).toBe("Alice")
        expect(beforeBody.profile.dietary_allergens).toEqual(["milk"])

        const patch = await request(app, "/v1/me", {
            method: "PATCH",
            userId: user.id,
            body: {
                display_name: "Alice Updated",
                bio: "Coffee explorer",
                avatar_url: "https://cdn.grounds.ph/alice.webp",
                username: `Alice_New_${run}`,
                profile_completed: true,
                dietary_allergens: ["peanuts", "milk", "peanuts"],
            },
        })
        expect(patch.status).toBe(200)
        const patchBody = (await patch.json()) as {
            success: boolean
            profile: { username: string; display_name: string; dietary_allergens: string[] }
        }
        expect(patchBody.success).toBe(true)
        expect(patchBody.profile.username).toBe(`alice_new_${run}`)
        expect(patchBody.profile.display_name).toBe("Alice Updated")
        expect(patchBody.profile.dietary_allergens).toEqual(["milk", "peanuts"])

        const [row] = await query<{
            username: string
            name: string
            bio: string
            image: string
            profile_completed: boolean
            dietary_allergens: string[]
        }>(
            `SELECT username, name, bio, image, profile_completed, dietary_allergens
               FROM "user" WHERE id = $1`,
            [user.id],
        )
        expect(row).toMatchObject({
            username: `alice_new_${run}`,
            name: "Alice Updated",
            bio: "Coffee explorer",
            image: "https://cdn.grounds.ph/alice.webp",
            profile_completed: true,
            dietary_allergens: ["milk", "peanuts"],
        })

        const unavailable = await request(
            app,
            `/v1/me/username-available?username=${taken.username}`,
        )
        expect(unavailable.status).toBe(200)
        expect(await unavailable.json()).toEqual({ available: false })

        const available = await request(
            app,
            "/v1/me/username-available?username=fresh_name_x",
        )
        expect(available.status).toBe(200)
        expect(await available.json()).toEqual({ available: true })

        const conflict = await request(app, "/v1/me", {
            method: "PATCH",
            userId: user.id,
            body: { username: taken.username },
        })
        expect(conflict.status).toBe(422)
        const conflictBody = (await conflict.json()) as {
            error: { code: string; details: { reason?: string } }
        }
        expect(conflictBody.error.code).toBe("validation_failed")

        const publicProjection = toPublicProfile({
            id: user.id,
            username: `alice_new_${run}`,
            display_name: "Alice Updated",
            avatar_url: null,
            bio: "Coffee explorer",
            role: "user",
            is_supporter: false,
            support_since: null,
            supporter_expires_at: null,
            total_contribution: 0,
            profile_completed: true,
            is_private: false,
            moderator_regions: null,
            dietary_allergens: ["milk", "peanuts"],
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
        })
        expect("dietary_allergens" in publicProjection).toBe(false)
        expect(JSON.stringify(publicProjection)).not.toContain("dietary")
        expect(JSON.stringify(publicProjection)).not.toContain("peanuts")

        const publicFromDatabase = await loadPublicProfileByUsername(`alice_new_${run}`)
        expect(publicFromDatabase).not.toBeNull()
        expect(publicFromDatabase!.username).toBe(`alice_new_${run}`)
        expect("dietary_allergens" in publicFromDatabase!).toBe(false)
        expect(JSON.stringify(publicFromDatabase)).not.toContain("peanuts")
    })

    test("a person reads and changes their privacy setting", async () => {
        const user = await createUser("Privacy")
        const app = createTestApp()

        const before = await request(app, "/v1/me/privacy", { userId: user.id })
        expect(before.status).toBe(200)
        expect(await before.json()).toEqual({ is_private: false })

        const patch = await request(app, "/v1/me/privacy", {
            method: "PATCH",
            userId: user.id,
            body: { is_private: true },
        })
        expect(patch.status).toBe(200)
        expect(await patch.json()).toEqual({ is_private: true })

        const after = await request(app, "/v1/me/privacy", { userId: user.id })
        expect(after.status).toBe(200)
        expect(await after.json()).toEqual({ is_private: true })

        const [row] = await query<{ is_private: boolean }>(
            "SELECT is_private FROM \"user\" WHERE id = $1",
            [user.id],
        )
        expect(row?.is_private).toBe(true)
    })
    test("the username availability check is rate limited", async () => {
        const app = createTestApp()
        const address = `198.51.100.${(Math.floor(Math.random() * 200) + 1)}`
        createdRateBuckets.push({
            scope: "me-username-available",
            subjectId: address,
        })

        let limited: Response | null = null
        for (let attempt = 0; attempt < 21; attempt += 1) {
            const response = await request(
                app,
                `/v1/me/username-available?username=rate_probe_${attempt}`,
                { headers: { "cf-connecting-ip": address } },
            )
            expect(response.status).toBe(attempt < 20 ? 200 : 429)
            if (response.status === 429) limited = response
        }
        expect(limited).not.toBeNull()
        expect(limited!.headers.get("ratelimit-limit")).toBe("20")
        expect(limited!.headers.get("ratelimit-remaining")).toBe("0")
        expect(Number(limited!.headers.get("retry-after"))).toBeGreaterThan(0)
        const body = (await limited!.json()) as {
            error: { code: string; retryable: boolean }
        }
        expect(body.error.code).toBe("rate_limited")
        expect(body.error.retryable).toBe(true)
    })

    test("a person sees which authentication methods they have and TOTP is unavailable", async () => {
        const full = await createUser("FullAuth", { password: "StrongPass123!" })
        await addOAuthAccount(full.id, "google")
        await addOAuthAccount(full.id, "apple")
        await addPasskey(full.id)
        const oauthOnly = await createUser("OauthOnly")
        await addOAuthAccount(oauthOnly.id, "discord")
        const app = createTestApp()

        const response = await request(app, "/v1/me/auth-methods", {
            userId: full.id,
        })
        expect(response.status).toBe(200)
        const body = (await response.json()) as {
            has_passkey: boolean
            has_password: boolean
            has_oauth: boolean
            has_totp: boolean
            methods: string[]
            linked_accounts: Array<{ provider: string; created_at: string }>
            unavailable_methods: string[]
            totp: { available: boolean; reason: string }
        }
        expect(body.has_passkey).toBe(true)
        expect(body.has_password).toBe(true)
        expect(body.has_oauth).toBe(true)
        expect(body.has_totp).toBe(false)
        expect(body.methods).toEqual(["passkey", "password", "oauth"])
        expect(body.methods).not.toContain("totp")
        expect(body.unavailable_methods).toEqual(["totp"])
        expect(body.totp.available).toBe(false)
        expect(body.totp.reason.length).toBeGreaterThan(0)
        expect(body.linked_accounts.map((account) => account.provider).sort()).toEqual([
            "apple",
            "credential",
            "google",
        ])

        const oauthResponse = await request(app, "/v1/me/auth-methods", {
            userId: oauthOnly.id,
        })
        const oauthBody = (await oauthResponse.json()) as {
            has_password: boolean
            has_oauth: boolean
            methods: string[]
        }
        expect(oauthBody.has_password).toBe(false)
        expect(oauthBody.has_oauth).toBe(true)
        expect(oauthBody.methods).toEqual(["oauth"])
    })

    test("a person adds a password and the existing password policy still applies", async () => {
        const user = await createUser("NoPassword")
        const app = createTestApp()

        const weak = await request(app, "/v1/me/password", {
            method: "POST",
            userId: user.id,
            body: { password: "weakpass" },
        })
        expect(weak.status).toBe(422)
        const weakBody = (await weak.json()) as {
            error: { code: string; message: string }
        }
        expect(weakBody.error.code).toBe("validation_failed")
        expect(weakBody.error.message).toContain("at least 12 characters")

        const stillNone = await query(
            "SELECT id FROM account WHERE user_id = $1 AND provider_id = 'credential'",
            [user.id],
        )
        expect(stillNone).toHaveLength(0)

        const added = await request(app, "/v1/me/password", {
            method: "POST",
            userId: user.id,
            body: { password: "StrongPass123!" },
        })
        expect([200, 201]).toContain(added.status)
        const addedBody = (await added.json()) as {
            success: boolean
            has_password: boolean
        }
        expect(addedBody.success).toBe(true)
        expect(addedBody.has_password).toBe(true)

        const [accountRow] = await query<{ password: string }>(
            "SELECT password FROM account WHERE user_id = $1 AND provider_id = 'credential'",
            [user.id],
        )
        expect(accountRow.password).not.toBe("StrongPass123!")
        expect(await bcrypt.compare("StrongPass123!", accountRow.password)).toBe(true)

        const duplicate = await request(app, "/v1/me/password", {
            method: "POST",
            userId: user.id,
            body: { password: "AnotherStrong1!" },
        })
        expect(duplicate.status).toBe(422)
        const rows = await query(
            "SELECT id FROM account WHERE user_id = $1 AND provider_id = 'credential'",
            [user.id],
        )
        expect(rows).toHaveLength(1)
    })

    test("a person lists their sessions and revokes one", async () => {
        const user = await createUser("SessionUser")
        const other = await createUser("OtherSessionUser")
        const first = await createSession(user.id, "laptop")
        const second = await createSession(user.id, "phone")
        const otherSession = await createSession(other.id, "other")
        const app = createTestApp()

        const list = await request(app, "/v1/me/sessions", {
            userId: user.id,
            sessionId: first.id,
        })
        expect(list.status).toBe(200)
        const listBody = (await list.json()) as {
            sessions: Array<{
                id: string
                current: boolean
                ip_address: string | null
                user_agent: string | null
            }>
        }
        expect(listBody.sessions.map((session) => session.id).sort()).toEqual(
            [first.id, second.id].sort(),
        )
        expect(
            listBody.sessions.find((session) => session.id === first.id)?.current,
        ).toBe(true)
        expect(
            listBody.sessions.find((session) => session.id === second.id)?.current,
        ).toBe(false)
        expect(JSON.stringify(listBody)).not.toContain(first.token)
        expect(JSON.stringify(listBody)).not.toContain("token")

        const revoke = await request(app, `/v1/me/sessions/${first.id}`, {
            method: "DELETE",
            userId: user.id,
            sessionId: first.id,
        })
        expect(revoke.status).toBe(200)
        expect(await revoke.json()).toEqual({
            success: true,
            id: first.id,
            revoked: true,
        })

        const remaining = await query(
            "SELECT id FROM session WHERE user_id = $1 ORDER BY id",
            [user.id],
        )
        expect(remaining.map((row) => row.id)).toEqual([second.id])

        const foreign = await request(
            app,
            `/v1/me/sessions/${otherSession.id}`,
            {
                method: "DELETE",
                userId: user.id,
                sessionId: second.id,
            },
        )
        expect(foreign.status).toBe(404)
        const stillThere = await query(
            "SELECT id FROM session WHERE id = $1",
            [otherSession.id],
        )
        expect(stillThere).toHaveLength(1)
    })

    test("API key management is refused for non-staff and capped at three keys", async () => {
        const writer = await createUser("Writer", { role: "writer" })
        const moderator = await createUser("Moderator", { role: "moderator" })
        const otherAdmin = await createUser("OtherAdmin", { role: "admin" })
        const app = createTestApp()

        const refusedList = await request(app, "/v1/me/api-keys", {
            userId: writer.id,
        })
        expect(refusedList.status).toBe(403)
        expect(
            ((await refusedList.json()) as { error: { code: string } }).error.code,
        ).toBe("forbidden")

        const refusedCreate = await request(app, "/v1/me/api-keys", {
            method: "POST",
            userId: writer.id,
            body: { name: "not-allowed" },
        })
        expect(refusedCreate.status).toBe(403)

        const refusedDelete = await request(app, `/v1/me/api-keys/${randomUUID()}`, {
            method: "DELETE",
            userId: writer.id,
        })
        expect(refusedDelete.status).toBe(403)

        const created: Array<{ id: string; rawKey: string }> = []
        for (let index = 0; index < 3; index += 1) {
            const response = await request(app, "/v1/me/api-keys", {
                method: "POST",
                userId: moderator.id,
                body: {
                    name: `key-${index + 1}`,
                    expires_at:
                        index === 2
                            ? new Date(Date.now() + 86_400_000).toISOString()
                            : undefined,
                },
            })
            expect(response.status).toBe(201)
            const body = (await response.json()) as {
                key: string
                api_key: { id: string; name: string; start: string }
            }
            expect(typeof body.key).toBe("string")
            expect(body.key.length).toBe(64)
            expect(body.api_key.id.length).toBeGreaterThan(0)
            expect(body.api_key.name).toBe(`key-${index + 1}`)
            expect(body.api_key.start).toBe(body.key.slice(0, 6))
            created.push({ id: body.api_key.id, rawKey: body.key })
        }

        const rows = await query<{
            key: string
            start: string
            prefix: string | null
            expires_at: Date | null
        }>(
            "SELECT key, start, prefix, expires_at FROM apikey WHERE reference_id = $1 ORDER BY created_at",
            [moderator.id],
        )
        expect(rows).toHaveLength(3)
        for (let index = 0; index < 3; index += 1) {
            const expectedHash = createHash("sha256")
                .update(created[index].rawKey)
                .digest("base64url")
            expect(rows[index].key).toBe(expectedHash)
            expect(rows[index].key).not.toBe(created[index].rawKey)
            expect(rows[index].start).toBe(created[index].rawKey.slice(0, 6))
            expect(rows[index].prefix).toBeNull()
        }
        expect(rows[2].expires_at).not.toBeNull()

        const fourth = await request(app, "/v1/me/api-keys", {
            method: "POST",
            userId: moderator.id,
            body: { name: "key-4" },
        })
        expect(fourth.status).toBe(422)
        const fourthBody = (await fourth.json()) as {
            error: { code: string; details: { reason?: string } }
        }
        expect(fourthBody.error.code).toBe("validation_failed")
        expect(fourthBody.error.details.reason).toContain("3")

        const list = await request(app, "/v1/me/api-keys", {
            userId: moderator.id,
        })
        expect(list.status).toBe(200)
        const listBody = (await list.json()) as {
            api_keys: Array<Record<string, unknown>>
        }
        expect(listBody.api_keys).toHaveLength(3)
        expect(JSON.stringify(listBody)).not.toContain(created[0].rawKey)
        expect("key" in listBody.api_keys[0]).toBe(false)

        const otherKey = await request(app, "/v1/me/api-keys", {
            method: "POST",
            userId: otherAdmin.id,
            body: { name: "other-key" },
        })
        expect(otherKey.status).toBe(201)
        const otherKeyBody = (await otherKey.json()) as {
            api_key: { id: string }
        }

        const foreignDelete = await request(
            app,
            `/v1/me/api-keys/${otherKeyBody.api_key.id}`,
            {
                method: "DELETE",
                userId: moderator.id,
            },
        )
        expect(foreignDelete.status).toBe(404)
        expect(
            await query("SELECT id FROM apikey WHERE id = $1", [
                otherKeyBody.api_key.id,
            ]),
        ).toHaveLength(1)

        const deleteOwn = await request(
            app,
            `/v1/me/api-keys/${created[0].id}`,
            {
                method: "DELETE",
                userId: moderator.id,
            },
        )
        expect(deleteOwn.status).toBe(200)
        expect(await deleteOwn.json()).toEqual({
            success: true,
            id: created[0].id,
            deleted: true,
        })
        expect(
            await query("SELECT id FROM apikey WHERE id = $1", [created[0].id]),
        ).toHaveLength(0)
    })

    test("a confirmation is single-use, expires, and is refused for a different named action", async () => {
        const user = await createUser("ConfirmUser", { password: "StrongPass123!" })
        const app = createTestApp()

        const status = await request(app, "/v1/me/confirmations/status", {
            userId: user.id,
        })
        expect(status.status).toBe(200)
        const statusBody = (await status.json()) as {
            has_passkey: boolean
            has_password: boolean
            has_totp: boolean
            preferred_method: string | null
            available_methods: string[]
            unavailable_methods: string[]
            totp: { available: boolean }
        }
        expect(statusBody.has_password).toBe(true)
        expect(statusBody.has_passkey).toBe(false)
        expect(statusBody.has_totp).toBe(false)
        expect(statusBody.preferred_method).toBe("password")
        expect(statusBody.available_methods).toEqual(["password"])
        expect(statusBody.unavailable_methods).toEqual(["totp"])
        expect(statusBody.totp.available).toBe(false)

        const wrongPassword = await request(app, "/v1/me/confirmations", {
            method: "POST",
            userId: user.id,
            body: {
                action: "user:delete",
                method: "password",
                password: "WrongPass123!",
            },
        })
        expect(wrongPassword.status).toBe(422)
        expect(
            await query(
                `SELECT id FROM verification
                  WHERE CASE WHEN identifier LIKE 'me-confirmation:%'
                             THEN value::jsonb ->> 'user_id' END = $1`,
                [user.id],
            ),
        ).toHaveLength(0)

        const unavailableTotp = await request(app, "/v1/me/confirmations", {
            method: "POST",
            userId: user.id,
            body: { action: "user:delete", method: "totp", code: "123456" },
        })
        expect(unavailableTotp.status).toBe(422)
        const totpBody = (await unavailableTotp.json()) as {
            error: { details: { reason?: string } }
        }
        expect(totpBody.error.details.reason).toContain("TOTP")

        const issued = await request(app, "/v1/me/confirmations", {
            method: "POST",
            userId: user.id,
            body: {
                action: "user:delete",
                method: "password",
                password: "StrongPass123!",
            },
        })
        expect(issued.status).toBe(201)
        const issuedBody = (await issued.json()) as {
            confirmation_token: string
            token: string
            action: string
            expires_at: string
        }
        expect(issuedBody.confirmation_token.length).toBeGreaterThan(20)
        expect(issuedBody.token).toBe(issuedBody.confirmation_token)
        expect(issuedBody.action).toBe("user:delete")
        expect(Date.parse(issuedBody.expires_at)).toBeGreaterThan(Date.now())

        const storedIdentifier = `me-confirmation:${createHash("sha256")
            .update(issuedBody.confirmation_token)
            .digest("base64url")}`
        const rows = await query<{ identifier: string; expires_at: Date }>(
            "SELECT identifier, expires_at FROM verification WHERE identifier = $1",
            [storedIdentifier],
        )
        expect(rows).toHaveLength(1)
        expect(rows[0].identifier).not.toContain(issuedBody.confirmation_token)

        const wrongAction = await request(app, "/v1/me/confirmations/verify", {
            method: "POST",
            userId: user.id,
            body: {
                confirmation_token: issuedBody.confirmation_token,
                action: "cafe:delete",
            },
        })
        expect(wrongAction.status).toBe(422)
        const wrongActionBody = (await wrongAction.json()) as {
            error: { code: string; details: { reason?: string } }
        }
        expect(wrongActionBody.error.code).toBe("validation_failed")
        expect(wrongActionBody.error.details.reason).toBe("action_mismatch")

        const consumed = await request(app, "/v1/me/confirmations/verify", {
            method: "POST",
            userId: user.id,
            body: {
                confirmation_token: issuedBody.confirmation_token,
                action: "user:delete",
            },
        })
        expect(consumed.status).toBe(200)
        expect(await consumed.json()).toEqual({
            valid: true,
            consumed: true,
            action: "user:delete",
        })

        const reused = await request(app, "/v1/me/confirmations/verify", {
            method: "POST",
            userId: user.id,
            body: {
                confirmation_token: issuedBody.confirmation_token,
                action: "user:delete",
            },
        })
        expect(reused.status).toBe(422)
        const reusedBody = (await reused.json()) as {
            error: { details: { reason?: string } }
        }
        expect(reusedBody.error.details.reason).toBe("not_found")

        const second = await request(app, "/v1/me/confirmations", {
            method: "POST",
            userId: user.id,
            body: {
                action: "review:delete",
                method: "password",
                password: "StrongPass123!",
            },
        })
        expect(second.status).toBe(201)
        const secondBody = (await second.json()) as { confirmation_token: string }
        const secondIdentifier = `me-confirmation:${createHash("sha256")
            .update(secondBody.confirmation_token)
            .digest("base64url")}`
        await query(
            "UPDATE verification SET expires_at = now() - interval '1 second' WHERE identifier = $1",
            [secondIdentifier],
        )
        const expired = await request(app, "/v1/me/confirmations/verify", {
            method: "POST",
            userId: user.id,
            body: {
                confirmation_token: secondBody.confirmation_token,
                action: "review:delete",
            },
        })
        expect(expired.status).toBe(422)
        const expiredBody = (await expired.json()) as {
            error: { details: { reason?: string } }
        }
        expect(expiredBody.error.details.reason).toBe("expired")
        expect(
            await query("SELECT id FROM verification WHERE identifier = $1", [
                secondIdentifier,
            ]),
        ).toHaveLength(0)

        const passkeyUser = await createUser("PasskeyConfirm")
        await addPasskey(passkeyUser.id)
        const passkeyIssue = await request(app, "/v1/me/confirmations", {
            method: "POST",
            userId: passkeyUser.id,
            body: { action: "cafe:delete", method: "passkey" },
        })
        expect(passkeyIssue.status).toBe(422)
    })

    test("no endpoint accepts a caller-supplied user identifier", async () => {
        const attacker = await createUser("Attacker", {
            role: "admin",
            username: `attacker_handle_${run}`,
        })
        const victim = await createUser("Victim", {
            role: "admin",
            username: `victim_handle_${run}`,
            password: "VictimPass123!",
            isPrivate: false,
        })
        await addPasskey(victim.id)
        const attackerSession = await createSession(attacker.id, "attacker-session")
        const victimSession = await createSession(victim.id, "victim-session")
        const app = createTestApp()

        const victimSpoof = `user_id=${victim.id}&userId=${victim.id}&viewer_id=${victim.id}&id=${victim.id}`

        const me = await request(app, `/v1/me?${victimSpoof}`, {
            userId: attacker.id,
            sessionId: attackerSession.id,
        })
        expect(me.status).toBe(200)
        expect(((await me.json()) as { profile: { id: string } }).profile.id).toBe(
            attacker.id,
        )

        const profileSpoof = await request(app, `/v1/me?${victimSpoof}`, {
            method: "PATCH",
            userId: attacker.id,
            sessionId: attackerSession.id,
            body: {
                display_name: "Spoofed Name",
                user_id: victim.id,
                userId: victim.id,
                id: victim.id,
            },
        })
        expect([200, 422]).toContain(profileSpoof.status)
        const victimProfile = await query<{ name: string }>(
            "SELECT name FROM \"user\" WHERE id = $1",
            [victim.id],
        )
        expect(victimProfile[0].name).toBe("Victim")

        const privacySpoof = await request(app, `/v1/me/privacy?${victimSpoof}`, {
            method: "PATCH",
            userId: attacker.id,
            sessionId: attackerSession.id,
            body: {
                is_private: true,
                user_id: victim.id,
                userId: victim.id,
            },
        })
        expect([200, 422]).toContain(privacySpoof.status)
        const victimPrivacy = await query<{ is_private: boolean }>(
            "SELECT is_private FROM \"user\" WHERE id = $1",
            [victim.id],
        )
        expect(victimPrivacy[0].is_private).toBe(false)

        const authMethods = await request(
            app,
            `/v1/me/auth-methods?${victimSpoof}`,
            { userId: attacker.id, sessionId: attackerSession.id },
        )
        expect(authMethods.status).toBe(200)
        const attackerMethods = (await authMethods.json()) as {
            has_password: boolean
            has_passkey: boolean
        }
        expect(attackerMethods.has_password).toBe(false)
        expect(attackerMethods.has_passkey).toBe(false)

        const confirmStatus = await request(
            app,
            `/v1/me/confirmations/status?${victimSpoof}`,
            { userId: attacker.id, sessionId: attackerSession.id },
        )
        expect(confirmStatus.status).toBe(200)
        const attackerConfirmStatus = (await confirmStatus.json()) as {
            available_methods: string[]
        }
        expect(attackerConfirmStatus.available_methods).toEqual([])

        const victimIssue = await request(app, "/v1/me/confirmations", {
            method: "POST",
            userId: victim.id,
            sessionId: victimSession.id,
            body: {
                action: "user:delete",
                method: "password",
                password: "VictimPass123!",
            },
        })
        expect(victimIssue.status).toBe(201)
        const victimToken = (
            (await victimIssue.json()) as { confirmation_token: string }
        ).confirmation_token

        const attackerConsume = await request(
            app,
            `/v1/me/confirmations/verify?${victimSpoof}`,
            {
                method: "POST",
                userId: attacker.id,
                sessionId: attackerSession.id,
                body: {
                    confirmation_token: victimToken,
                    action: "user:delete",
                    user_id: victim.id,
                },
            },
        )
        expect(attackerConsume.status).toBe(422)

        const victimConsume = await request(app, "/v1/me/confirmations/verify", {
            method: "POST",
            userId: victim.id,
            sessionId: victimSession.id,
            body: {
                confirmation_token: victimToken,
                action: "user:delete",
            },
        })
        expect(victimConsume.status).toBe(200)

        const attackerConfirm = await request(
            app,
            `/v1/me/confirmations?${victimSpoof}`,
            {
                method: "POST",
                userId: attacker.id,
                sessionId: attackerSession.id,
                body: {
                    action: "user:delete",
                    method: "password",
                    password: "VictimPass123!",
                    user_id: victim.id,
                },
            },
        )
        expect(attackerConfirm.status).toBe(422)

        const passwordSpoof = await request(
            app,
            `/v1/me/password?${victimSpoof}`,
            {
                method: "POST",
                userId: attacker.id,
                sessionId: attackerSession.id,
                body: {
                    password: "AttackerPass123!",
                    user_id: victim.id,
                    userId: victim.id,
                },
            },
        )
        expect([200, 201, 422]).toContain(passwordSpoof.status)
        const victimCredential = await query<{ password: string }>(
            "SELECT password FROM account WHERE user_id = $1 AND provider_id = 'credential'",
            [victim.id],
        )
        expect(await bcrypt.compare("VictimPass123!", victimCredential[0].password)).toBe(
            true,
        )
        expect(
            await bcrypt.compare("AttackerPass123!", victimCredential[0].password),
        ).toBe(false)

        const attackerSessions = await request(
            app,
            `/v1/me/sessions?${victimSpoof}`,
            { userId: attacker.id, sessionId: attackerSession.id },
        )
        expect(attackerSessions.status).toBe(200)
        const attackerSessionIds = (
            (await attackerSessions.json()) as { sessions: Array<{ id: string }> }
        ).sessions.map((session) => session.id)
        expect(attackerSessionIds).toContain(attackerSession.id)
        expect(attackerSessionIds).not.toContain(victimSession.id)

        const sessionSpoof = await request(
            app,
            `/v1/me/sessions/${victimSession.id}?${victimSpoof}`,
            {
                method: "DELETE",
                userId: attacker.id,
                sessionId: attackerSession.id,
            },
        )
        expect(sessionSpoof.status).toBe(404)
        expect(
            await query("SELECT id FROM session WHERE id = $1", [victimSession.id]),
        ).toHaveLength(1)

        const victimKeyResponse = await request(app, "/v1/me/api-keys", {
            method: "POST",
            userId: victim.id,
            sessionId: victimSession.id,
            body: { name: "victim-key" },
        })
        expect(victimKeyResponse.status).toBe(201)
        const victimKey = (
            (await victimKeyResponse.json()) as { api_key: { id: string } }
        ).api_key

        const keysSpoof = await request(app, `/v1/me/api-keys?${victimSpoof}`, {
            userId: attacker.id,
            sessionId: attackerSession.id,
        })
        expect(keysSpoof.status).toBe(200)
        const attackerKeyIds = (
            (await keysSpoof.json()) as { api_keys: Array<{ id: string }> }
        ).api_keys.map((key) => key.id)
        expect(attackerKeyIds).not.toContain(victimKey.id)

        const createKeySpoof = await request(
            app,
            `/v1/me/api-keys?${victimSpoof}`,
            {
                method: "POST",
                userId: attacker.id,
                sessionId: attackerSession.id,
                body: { name: "spoof-key", user_id: victim.id },
            },
        )
        expect([201, 422]).toContain(createKeySpoof.status)
        const victimKeys = await query<{ id: string }>(
            "SELECT id FROM apikey WHERE reference_id = $1",
            [victim.id],
        )
        expect(victimKeys.map((key) => key.id)).toEqual([victimKey.id])

        const deleteKeySpoof = await request(
            app,
            `/v1/me/api-keys/${victimKey.id}?${victimSpoof}`,
            {
                method: "DELETE",
                userId: attacker.id,
                sessionId: attackerSession.id,
            },
        )
        expect(deleteKeySpoof.status).toBe(404)
        expect(
            await query("SELECT id FROM apikey WHERE id = $1", [victimKey.id]),
        ).toHaveLength(1)

        const usernameSpoof = await request(
            app,
            `/v1/me/username-available?username=${victim.username}&exclude_user_id=${victim.id}`,
        )
        expect(usernameSpoof.status).toBe(200)
        expect(await usernameSpoof.json()).toEqual({ available: false })
    })

})
