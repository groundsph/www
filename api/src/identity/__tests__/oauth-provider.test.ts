import { afterAll, describe, expect, test } from "bun:test"
import { createHash, randomBytes, randomUUID } from "node:crypto"
import { Client } from "pg"
import { reachableDatabaseUrl } from "../../__tests__/support"

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

const databaseUrl = await reachableDatabaseUrl()
if (databaseUrl) process.env.DATABASE_URL = databaseUrl
const { createApp } = await import("../../app")

const REDIRECT_URI = "groundsph://auth/callback"
const CLIENT_ID = process.env.NATIVE_OAUTH_CLIENT_ID?.trim() || "groundsph-ios"
const ORIGIN = "https://localhost:3000"
const createdEmails: string[] = []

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

afterAll(async () => {
    if (!databaseUrl || createdEmails.length === 0) return
    await withClient((client) =>
        client.query("DELETE FROM \"user\" WHERE email = ANY($1::text[])", [
            createdEmails,
        ]),
    )
})

function pkcePair(): { verifier: string; challenge: string } {
    const verifier = randomBytes(32).toString("base64url")
    const challenge = createHash("sha256").update(verifier).digest("base64url")
    return { verifier, challenge }
}

async function signUp(app: ReturnType<typeof createApp>): Promise<string> {
    const email = `oauth-${randomUUID()}@example.test`
    createdEmails.push(email)
    const response = await app.handle(
        new Request("http://localhost/v1/auth/sign-up/email", {
            method: "POST",
            headers: { "content-type": "application/json", origin: ORIGIN },
            body: JSON.stringify({
                email,
                password: "Password123!",
                name: "OAuth Test",
            }),
        }),
    )
    expect(response.status).toBe(200)
    const cookies = response.headers.getSetCookie?.() ?? []
    return cookies.map((cookie) => cookie.split(";")[0]).join("; ")
}

async function authorize(
    app: ReturnType<typeof createApp>,
    cookie: string,
    options: { challenge?: string; method?: string; omitPkce?: boolean } = {},
): Promise<Response> {
    const url = new URL("http://localhost/v1/auth/oauth2/authorize")
    const params: Record<string, string> = {
        client_id: CLIENT_ID,
        redirect_uri: REDIRECT_URI,
        response_type: "code",
        scope: "openid profile email offline_access",
        state: `state-${randomUUID()}`,
    }
    if (!options.omitPkce) {
        params.code_challenge = options.challenge ?? pkcePair().challenge
        params.code_challenge_method = options.method ?? "S256"
    }
    for (const [key, value] of Object.entries(params)) {
        url.searchParams.set(key, value)
    }
    return app.handle(
        new Request(url.toString(), { headers: { cookie, origin: ORIGIN } }),
    )
}

async function tokenRequest(
    app: ReturnType<typeof createApp>,
    params: Record<string, string>,
): Promise<Response> {
    return app.handle(
        new Request("http://localhost/v1/auth/oauth2/token", {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams(params),
        }),
    )
}

async function issueTokens(
    app: ReturnType<typeof createApp>,
    cookie: string,
): Promise<Record<string, string>> {
    const { verifier, challenge } = pkcePair()
    const authorized = await authorize(app, cookie, { challenge })
    expect(authorized.status).toBe(302)
    const code = new URL(authorized.headers.get("location") ?? "").searchParams.get(
        "code",
    )
    expect(code).toBeTruthy()
    const token = await tokenRequest(app, {
        grant_type: "authorization_code",
        code: code!,
        redirect_uri: REDIRECT_URI,
        client_id: CLIENT_ID,
        code_verifier: verifier,
    })
    expect(token.status).toBe(200)
    return (await token.json()) as Record<string, string>
}

describe.skipIf(databaseUrl === null)("native OAuth provider", () => {
    test("registers the trusted native client and enforces PKCE S256", async () => {
        const app = createApp({ allowedOrigins: ["https://grounds.ph"] })
        const cookie = await signUp(app)

        // The request path seeds the durable client row from the shared config.
        const authorized = await authorize(app, cookie)
        expect(authorized.status).toBe(302)
        expect(authorized.headers.get("location")).toContain("code=")

        const rows = await withClient(
            (client) =>
                client.query<{
                    client_id: string
                    token_endpoint_auth_method: string | null
                    application_type: string | null
                    require_pkce: boolean | null
                    skip_consent: boolean | null
                    redirect_uris: string[]
                }>(
                    `SELECT client_id, token_endpoint_auth_method, application_type,
                            require_pkce, skip_consent, redirect_uris
                       FROM oauth_provider_client WHERE client_id = $1`,
                    [CLIENT_ID],
                ).then((result) => result.rows),
        )
        expect(rows).toHaveLength(1)
        expect(rows[0]).toMatchObject({
            client_id: CLIENT_ID,
            token_endpoint_auth_method: "none",
            application_type: "native",
            require_pkce: true,
            skip_consent: true,
        })
        expect(rows[0].redirect_uris).toEqual([REDIRECT_URI])

        const noPkce = await authorize(app, cookie, { omitPkce: true })
        expect(noPkce.status).toBe(302)
        const noPkceLocation = new URL(noPkce.headers.get("location") ?? "")
        expect(noPkceLocation.searchParams.get("error")).toBe("invalid_request")
        expect(noPkceLocation.searchParams.get("code")).toBeNull()

        const plain = await authorize(app, cookie, { method: "plain" })
        expect(plain.status).toBe(302)
        const plainLocation = new URL(plain.headers.get("location") ?? "")
        expect(plainLocation.searchParams.get("error")).toBe("invalid_request")
        expect(plainLocation.searchParams.get("code")).toBeNull()
    }, 30_000)

    test("refreshing rotates the refresh token and rejects the previous one", async () => {
        const app = createApp({ allowedOrigins: ["https://grounds.ph"] })
        const cookie = await signUp(app)
        const first = await issueTokens(app, cookie)
        expect(typeof first.refresh_token).toBe("string")

        const rotated = await tokenRequest(app, {
            grant_type: "refresh_token",
            refresh_token: first.refresh_token,
            client_id: CLIENT_ID,
        })
        expect(rotated.status).toBe(200)
        const second = (await rotated.json()) as Record<string, string>
        expect(second.refresh_token).toBeTruthy()
        expect(second.refresh_token).not.toBe(first.refresh_token)
        expect(second.access_token).not.toBe(first.access_token)

        const replay = await tokenRequest(app, {
            grant_type: "refresh_token",
            refresh_token: first.refresh_token,
            client_id: CLIENT_ID,
        })
        expect(replay.status).toBe(400)
        const replayBody = (await replay.json()) as { error: string }
        expect(replayBody.error).toBe("invalid_grant")
    }, 30_000)

    test("revocation endpoint invalidates refresh and access tokens", async () => {
        const app = createApp({ allowedOrigins: ["https://grounds.ph"] })
        const cookie = await signUp(app)

        const refreshFlow = await issueTokens(app, cookie)
        const revokeRefresh = await app.handle(
            new Request("http://localhost/v1/auth/oauth2/revoke", {
                method: "POST",
                headers: { "content-type": "application/x-www-form-urlencoded" },
                body: new URLSearchParams({
                    token: refreshFlow.refresh_token,
                    client_id: CLIENT_ID,
                }),
            }),
        )
        expect(revokeRefresh.status).toBe(200)
        const afterRevoke = await tokenRequest(app, {
            grant_type: "refresh_token",
            refresh_token: refreshFlow.refresh_token,
            client_id: CLIENT_ID,
        })
        expect(afterRevoke.status).toBe(400)
        expect(((await afterRevoke.json()) as { error: string }).error).toBe(
            "invalid_grant",
        )

        const accessFlow = await issueTokens(app, cookie)
        const userinfoBefore = await app.handle(
            new Request("http://localhost/v1/auth/oauth2/userinfo", {
                headers: { authorization: `Bearer ${accessFlow.access_token}` },
            }),
        )
        expect(userinfoBefore.status).toBe(200)
        const revokeAccess = await app.handle(
            new Request("http://localhost/v1/auth/oauth2/revoke", {
                method: "POST",
                headers: { "content-type": "application/x-www-form-urlencoded" },
                body: new URLSearchParams({
                    token: accessFlow.access_token,
                    client_id: CLIENT_ID,
                }),
            }),
        )
        expect(revokeAccess.status).toBe(200)
        const userinfoAfter = await app.handle(
            new Request("http://localhost/v1/auth/oauth2/userinfo", {
                headers: { authorization: `Bearer ${accessFlow.access_token}` },
            }),
        )
        expect(userinfoAfter.status).toBe(401)
    }, 30_000)
})
