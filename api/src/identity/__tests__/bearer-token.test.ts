import { afterAll, describe, expect, test } from "bun:test"
import { createHash, randomBytes, randomUUID } from "node:crypto"
import { Client } from "pg"
import { reachableDatabaseUrl } from "../../__tests__/support"

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

const databaseUrl = await reachableDatabaseUrl()
if (databaseUrl) process.env.DATABASE_URL = databaseUrl
const { createApp } = await import("../../app")
const { auth, trustedNativeClient } = await import("@/lib/auth-config")

const REDIRECT_URI = "groundsph://auth/callback"
const CLIENT_ID = trustedNativeClient.clientId
const OTHER_CLIENT_ID = `bearer-test-${randomUUID()}`
const ORIGIN = "https://localhost:3000"
const createdEmails: string[] = []
const app = createApp({ allowedOrigins: [ORIGIN] })

async function query(sql: string, params: unknown[]): Promise<void> {
    const client = new Client({ connectionString: databaseUrl! })
    await client.connect()
    try {
        await client.query(sql, params)
    } finally {
        await client.end().catch(() => {})
    }
}

afterAll(async () => {
    if (!databaseUrl) return
    await query('DELETE FROM "user" WHERE email = ANY($1::text[])', [createdEmails])
    await query("DELETE FROM oauth_provider_client WHERE client_id = $1", [OTHER_CLIENT_ID])
})

interface Person {
    email: string
    cookie: string
}

async function signUp(): Promise<Person> {
    const email = `bearer-${randomUUID()}@example.test`
    createdEmails.push(email)
    const response = await app.handle(
        new Request("http://localhost/v1/auth/sign-up/email", {
            method: "POST",
            headers: {
                "content-type": "application/json",
                origin: ORIGIN,
                "x-forwarded-for": `10.1.0.${createdEmails.length}`,
            },
            body: JSON.stringify({ email, password: "Password123!", name: "Bearer Test" }),
        }),
    )
    expect(response.status).toBe(200)
    const cookie = response.headers
        .getSetCookie()
        .map((value) => value.split(";")[0])
        .join("; ")
    return { email, cookie }
}

function tokenRequest(params: Record<string, string>): Promise<Response> {
    return app.handle(
        new Request("http://localhost/v1/auth/oauth2/token", {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams(params),
        }),
    )
}

async function issueTokens(
    cookie: string,
    clientId = CLIENT_ID,
): Promise<{ access_token: string; refresh_token: string }> {
    const verifier = randomBytes(32).toString("base64url")
    const query = new URLSearchParams({
        client_id: clientId,
        redirect_uri: REDIRECT_URI,
        response_type: "code",
        scope: "openid profile email offline_access",
        state: randomUUID(),
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
    }).toString()
    const authorized = await app.handle(
        new Request(`http://localhost/v1/auth/oauth2/authorize?${query}`, { headers: { cookie, origin: ORIGIN } }),
    )
    const code = new URL(authorized.headers.get("location") ?? "").searchParams.get("code")
    const token = await tokenRequest({
        grant_type: "authorization_code",
        code: code!,
        redirect_uri: REDIRECT_URI,
        client_id: clientId,
        code_verifier: verifier,
    })
    expect(token.status).toBe(200)
    return (await token.json()) as { access_token: string; refresh_token: string }
}

function get(path: string, headers: Record<string, string>): Promise<Response> {
    return app.handle(new Request(`http://localhost${path}`, { headers }))
}

function deleteUpload(token: string): Promise<Response> {
    return app.handle(
        new Request(`http://localhost/v1/media/uploads/${randomUUID()}`, {
            method: "DELETE",
            headers: bearer(token),
        }),
    )
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` })

async function refusal(response: Response): Promise<[number, string]> {
    const body = (await response.json()) as { error: { code: string } }
    return [response.status, body.error.code]
}

const userIdOf = `(SELECT id FROM "user" WHERE email = $1)`

async function expireAccessTokens(email: string): Promise<void> {
    await query(
        `UPDATE oauth_provider_access_token SET expires_at = now() - interval '1 minute'
          WHERE user_id = ${userIdOf}`,
        [email],
    )
}

describe.skipIf(databaseUrl === null)("app access token", () => {
    test("is accepted by GET /v1/me", async () => {
        const person = await signUp()
        const tokens = await issueTokens(person.cookie)

        const response = await get("/v1/me", bearer(tokens.access_token))

        expect(response.status).toBe(200)
        const viaCookie = await get("/v1/me", { cookie: person.cookie, origin: ORIGIN })
        expect(await response.json()).toEqual(await viaCookie.json())
    })

    test("is accepted by the sync and media routes", async () => {
        const person = await signUp()
        const tokens = await issueTokens(person.cookie)

        const sync = await get("/v1/platform/sync/collections", bearer(tokens.access_token))
        const media = await deleteUpload(tokens.access_token)

        expect(sync.status).toBe(200)
        expect(await refusal(media)).toEqual([404, "not_found"])
    })

    test("is refused as expired once it has expired", async () => {
        const person = await signUp()
        const tokens = await issueTokens(person.cookie)
        await expireAccessTokens(person.email)

        for (const path of ["/v1/me", "/v1/platform/sync/collections"]) {
            expect(await refusal(await get(path, bearer(tokens.access_token)))).toEqual([
                401,
                "token_expired",
            ])
        }
    })

    test("is refused as an ended session after website sign out", async () => {
        const person = await signUp()
        const tokens = await issueTokens(person.cookie)
        const signedOut = await app.handle(
            new Request("http://localhost/v1/auth/sign-out", {
                method: "POST",
                headers: { cookie: person.cookie, origin: ORIGIN },
            }),
        )
        expect(signedOut.status).toBe(200)

        expect(await refusal(await get("/v1/me", bearer(tokens.access_token)))).toEqual([
            401,
            "session_ended",
        ])
    })

    test("is refused as an ended session once revoked", async () => {
        const person = await signUp()
        const tokens = await issueTokens(person.cookie)
        await query(
            `UPDATE oauth_provider_access_token SET revoked = now() WHERE user_id = ${userIdOf}`,
            [person.email],
        )

        expect(await refusal(await get("/v1/me", bearer(tokens.access_token)))).toEqual([
            401,
            "session_ended",
        ])
    })

    test("is refused after the revocation endpoint has revoked it", async () => {
        const person = await signUp()
        const tokens = await issueTokens(person.cookie)
        const revoked = await app.handle(
            new Request("http://localhost/v1/auth/oauth2/revoke", {
                method: "POST",
                headers: { "content-type": "application/x-www-form-urlencoded" },
                body: new URLSearchParams({ token: tokens.access_token, client_id: CLIENT_ID }),
            }),
        )
        expect(revoked.status).toBe(200)

        expect((await get("/v1/me", bearer(tokens.access_token))).status).toBe(401)
    })

    test("is refused when it was issued to another client", async () => {
        const context = await auth.$context
        await context.adapter.create({
            model: "oauthClient",
            data: {
                ...trustedNativeClient,
                clientId: OTHER_CLIENT_ID,
                createdAt: new Date(),
                updatedAt: new Date(),
            },
        })
        const person = await signUp()
        const tokens = await issueTokens(person.cookie, OTHER_CLIENT_ID)

        expect(await refusal(await get("/v1/me", bearer(tokens.access_token)))).toEqual([
            401,
            "unauthenticated",
        ])
    })

    test("is refused when it is unknown", async () => {
        expect(await refusal(await get("/v1/me", bearer("not-a-token")))).toEqual([
            401,
            "unauthenticated",
        ])
    })

    test("is refused when its owner is deleted", async () => {
        const person = await signUp()
        const tokens = await issueTokens(person.cookie)
        await query('UPDATE "user" SET deleted_at = now() WHERE email = $1', [person.email])

        for (const path of ["/v1/me", "/v1/platform/sync/collections"]) {
            expect(await refusal(await get(path, bearer(tokens.access_token)))).toEqual([
                401,
                "session_ended",
            ])
        }
    })

    test("is refused while its owner is banned, and accepted once the ban ends", async () => {
        const person = await signUp()
        const tokens = await issueTokens(person.cookie)
        await query('UPDATE "user" SET banned = true WHERE email = $1', [person.email])

        for (const response of [
            await get("/v1/me", bearer(tokens.access_token)),
            await deleteUpload(tokens.access_token),
        ]) {
            expect(await refusal(response)).toEqual([401, "session_ended"])
        }

        await query(
            `UPDATE "user" SET ban_expires = now() - interval '1 day' WHERE email = $1`,
            [person.email],
        )
        expect((await get("/v1/me", bearer(tokens.access_token))).status).toBe(200)
    })

    test("keeps working after a refresh once the sign-in session has expired", async () => {
        const person = await signUp()
        const tokens = await issueTokens(person.cookie)
        await query(
            `UPDATE session SET expires_at = now() - interval '1 minute' WHERE user_id = ${userIdOf}`,
            [person.email],
        )
        expect(await refusal(await get("/v1/me", bearer(tokens.access_token)))).toEqual([
            401,
            "token_expired",
        ])

        const refreshed = await tokenRequest({
            grant_type: "refresh_token",
            refresh_token: tokens.refresh_token,
            client_id: CLIENT_ID,
        })
        expect(refreshed.status).toBe(200)
        const next = (await refreshed.json()) as { access_token: string }

        expect((await get("/v1/me", bearer(next.access_token))).status).toBe(200)

        // A refreshed token is not a recent sign-in.
        const deletion = await app.handle(
            new Request("http://localhost/v1/me", {
                method: "DELETE",
                headers: { ...bearer(next.access_token), "content-type": "application/json" },
                body: JSON.stringify({ confirm: "DELETE" }),
            }),
        )
        expect(await refusal(deletion)).toEqual([403, "reauthentication_required"])
    })

    test("is refused where signing in is optional, so the app knows what to do", async () => {
        const person = await signUp()
        const tokens = await issueTokens(person.cookie)
        const username = `bearer_${randomBytes(6).toString("hex")}`
        await query('UPDATE "user" SET username = $2 WHERE email = $1', [person.email, username])
        const optional: [path: string, headers: Record<string, string>, anonymous: number][] = [
            [`/v1/users/${username}`, {}, 200],
            ["/v1/ai/chat/usage", { "x-device-id": randomUUID() }, 200],
            [`/v1/community/collections/${username}`, {}, 404],
            [`/v1/community/crawls/${randomUUID()}`, {}, 404],
            [`/v1/community/crawls/slug/${username}`, {}, 404],
        ]
        const expectRefused = async (code: string) => {
            for (const [path, headers] of optional) {
                const response = await get(path, { ...headers, ...bearer(tokens.access_token) })
                expect([path, ...(await refusal(response))]).toEqual([path, 401, code])
            }
        }

        await expireAccessTokens(person.email)
        await expectRefused("token_expired")
        await query(
            `UPDATE oauth_provider_access_token SET revoked = now() WHERE user_id = ${userIdOf}`,
            [person.email],
        )
        await expectRefused("session_ended")

        const stale = { cookie: "better-auth.session_token=stale.cookie", origin: ORIGIN }
        for (const [path, headers, anonymous] of optional) {
            for (const credential of [{}, stale, bearer("gph_not-an-app-token")]) {
                const response = await get(path, { ...headers, ...credential })
                expect([path, response.status]).toEqual([path, anonymous])
            }
        }
    }, 60_000)

    test("leaves website cookie sessions as they were", async () => {
        const person = await signUp()

        expect((await get("/v1/me", { cookie: person.cookie, origin: ORIGIN })).status).toBe(200)
        expect(await refusal(await get("/v1/me", {}))).toEqual([401, "unauthenticated"])
    })
})
