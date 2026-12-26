import { afterAll, describe, expect, test } from "bun:test"
import { createHash, randomBytes, randomUUID } from "node:crypto"
import { Client } from "pg"
import { reachableDatabaseUrl } from "../../__tests__/support"
import { cookiesOf, returnFromDiscord } from "./discord"

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"
process.env.GOOGLE_CLIENT_ID ||= "google-test-client"
process.env.GOOGLE_CLIENT_SECRET ||= "google-test-secret"
process.env.DISCORD_CLIENT_ID ||= "discord-test-client"
process.env.DISCORD_CLIENT_SECRET ||= "discord-test-secret"

const databaseUrl = await reachableDatabaseUrl()
if (databaseUrl) process.env.DATABASE_URL = databaseUrl
const { createApp } = await import("../../app")
const { trustedNativeClient } = await import("@/lib/auth-config")

const API_BASE = "https://api.example.test"
const REDIRECT_URI = "groundsph://auth/callback"
const STATE_MARKER = `provider-sign-in-${randomUUID()}`
const createdEmails: string[] = []
const app = createApp({ apiBase: API_BASE, allowedOrigins: ["https://localhost:3000"] })

afterAll(async () => {
    if (!databaseUrl) return
    const client = new Client({ connectionString: databaseUrl })
    await client.connect()
    try {
        await client.query('DELETE FROM "user" WHERE email = ANY($1::text[])', [createdEmails])
        await client.query("DELETE FROM verification WHERE value LIKE $1", [`%${STATE_MARKER}%`])
    } finally {
        await client.end().catch(() => {})
    }
})

function pkcePair() {
    const verifier = randomBytes(32).toString("base64url")
    return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") }
}

const randomAddress = () => `10.${[...randomBytes(3)].join(".")}`

function startParams(overrides: Record<string, string | null> = {}): URLSearchParams {
    const params = new URLSearchParams({
        provider: "discord",
        redirect_uri: REDIRECT_URI,
        state: `${STATE_MARKER}-${randomUUID()}`,
        code_challenge: pkcePair().challenge,
        code_challenge_method: "S256",
    })
    for (const [key, value] of Object.entries(overrides)) {
        if (value === null) params.delete(key)
        else params.set(key, value)
    }
    return params
}

function start(params: URLSearchParams): Promise<Response> {
    return app.handle(
        new Request(`http://localhost/v1/native-auth/start?${params}`, {
            headers: { "cf-connecting-ip": randomAddress() },
        }),
    )
}

/** Follows a URL on the API the way the web sheet would. */
function visit(url: string, cookie: string): Promise<Response> {
    const { pathname, search } = new URL(url)
    return app.handle(
        new Request(`http://localhost${pathname}${search}`, { headers: { cookie } }),
    )
}

async function signInThroughDiscord(challenge: string, state: string): Promise<URL> {
    const started = await start(startParams({ code_challenge: challenge, state }))
    const returned = await returnFromDiscord(app, started, { code: "discord-code" }, createdEmails)
    expect(returned.status).toBe(302)
    const finished = await visit(returned.headers.get("location")!, cookiesOf(returned))
    expect(finished.status).toBe(302)
    expect(finished.headers.getSetCookie().join()).not.toContain("session_token")
    return new URL(finished.headers.get("location")!)
}

function exchange(code: string, verifier: string): Promise<Response> {
    return app.handle(
        new Request("http://localhost/v1/auth/oauth2/token", {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                grant_type: "authorization_code",
                code,
                redirect_uri: REDIRECT_URI,
                client_id: trustedNativeClient.clientId,
                code_verifier: verifier,
            }),
        }),
    )
}

describe.skipIf(databaseUrl === null)("app provider sign-in", () => {
    test.each([
        ["google", "accounts.google.com"],
        ["discord", "discord.com"],
    ])("redirects to %s keeping the app's challenge and state", async (provider, host) => {
        const params = startParams({ provider })

        const response = await start(params)

        expect(response.status).toBe(302)
        const location = new URL(response.headers.get("location")!)
        expect(location.host).toBe(host)
        expect(location.searchParams.get("redirect_uri")).toEndWith(`/api/auth/callback/${provider}`)
        expect(cookiesOf(response)).toContain("better-auth.state=")

        const client = new Client({ connectionString: databaseUrl! })
        await client.connect()
        const { rows } = await client.query<{ value: string }>(
            "SELECT value FROM verification WHERE value LIKE $1",
            [`%${params.get("state")}%`],
        )
        await client.end()
        const afterProvider = new URL(JSON.parse(rows[0]!.value).callbackURL)
        expect(afterProvider.origin).toBe(API_BASE)
        expect(afterProvider.searchParams.get("code_challenge")).toBe(params.get("code_challenge"))
        expect(afterProvider.searchParams.get("state")).toBe(params.get("state"))
    })

    test("ends at the app callback with a code and the same state", async () => {
        const state = `${STATE_MARKER}-${randomUUID()}`

        const callback = await signInThroughDiscord(pkcePair().challenge, state)

        expect(`${callback.protocol}//${callback.host}${callback.pathname}`).toBe(REDIRECT_URI)
        expect(callback.searchParams.get("state")).toBe(state)
        expect(callback.searchParams.get("code")).toBeTruthy()
        expect([...callback.searchParams.keys()].sort()).toEqual(["code", "iss", "state"])
        expect(callback.hash).toBe("")
    })

    test("ends at the app callback with the error when the person cancels", async () => {
        const params = startParams()
        const started = await start(params)

        const returned = await returnFromDiscord(app, started, { error: "access_denied" }, createdEmails)

        const callback = new URL(returned.headers.get("location")!)
        expect(`${callback.protocol}//${callback.host}${callback.pathname}`).toBe(REDIRECT_URI)
        expect(callback.searchParams.get("error")).toBe("access_denied")
        expect(callback.searchParams.get("state")).toBe(params.get("state"))
    })

    test("gives a code that exchanges once", async () => {
        const { verifier, challenge } = pkcePair()
        const callback = await signInThroughDiscord(challenge, `${STATE_MARKER}-${randomUUID()}`)
        const code = callback.searchParams.get("code")!

        const first = await exchange(code, verifier)
        const second = await exchange(code, verifier)

        expect(first.status).toBe(200)
        expect(await first.json()).toMatchObject({
            access_token: expect.any(String),
            refresh_token: expect.any(String),
        })
        expect(second.ok).toBe(false)
    })

    test("gives a code that needs the matching verifier", async () => {
        const callback = await signInThroughDiscord(
            pkcePair().challenge,
            `${STATE_MARKER}-${randomUUID()}`,
        )

        const response = await exchange(callback.searchParams.get("code")!, pkcePair().verifier)

        expect(response.ok).toBe(false)
        expect(await response.json()).not.toHaveProperty("access_token")
    })

    test.each([
        ["a missing challenge", { code_challenge: null }],
        ["a missing challenge method", { code_challenge_method: null }],
        ["a plain challenge method", { code_challenge_method: "plain" }],
        ["a missing state", { state: null }],
        ["an unknown provider", { provider: "github" }],
        ["a foreign redirect address", { redirect_uri: "https://evil.example/callback" }],
    ])("refuses %s", async (_name, overrides) => {
        const response = await start(startParams(overrides))

        expect(response.status).toBe(422)
        expect(response.headers.get("location")).toBeNull()
        expect(response.headers.getSetCookie()).toEqual([])
    })
})
