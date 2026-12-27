import { afterAll, describe, expect, spyOn, test } from "bun:test"
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto"
import { Client } from "pg"
import { reachableDatabaseUrl } from "../../__tests__/support"
import { cookiesOf } from "./discord"

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"
process.env.GOOGLE_CLIENT_ID ||= "google-test-client"
process.env.GOOGLE_CLIENT_SECRET ||= "google-test-secret"
process.env.DISCORD_CLIENT_ID ||= "discord-test-client"
process.env.DISCORD_CLIENT_SECRET ||= "discord-test-secret"
process.env.APPLE_CLIENT_ID ||= "apple-test-client"
process.env.APPLE_CLIENT_SECRET ||= "apple-test-secret"

const databaseUrl = await reachableDatabaseUrl()
if (databaseUrl) process.env.DATABASE_URL = databaseUrl
const { createApp } = await import("../../app")

const ORIGIN = "https://localhost:3000"
const AUTH_PAGE = "/auth?redirect=%2Fprofile"
const APP_CALLBACK = "groundsph://auth/callback"
const createdEmails: string[] = []
const app = createApp({ apiBase: "https://api.example.test", allowedOrigins: [ORIGIN] })
const address = () => `10.${randomBytes(3).join(".")}`

async function query(sql: string, params: unknown[]): Promise<Record<string, unknown>[]> {
    const client = new Client({ connectionString: databaseUrl! })
    await client.connect()
    try {
        return (await client.query(sql, params)).rows
    } finally {
        await client.end().catch(() => {})
    }
}

afterAll(async () => {
    if (!databaseUrl) return
    await query('DELETE FROM "user" WHERE email = ANY($1::text[])', [createdEmails])
})

function request(
    path: string,
    init: { method?: string; headers?: Record<string, string>; body?: unknown } = {},
): Promise<Response> {
    return app.handle(
        new Request(`http://localhost${path}`, {
            method: init.method ?? "GET",
            headers: {
                "cf-connecting-ip": address(),
                origin: ORIGIN,
                ...(init.body === undefined ? {} : { "content-type": "application/json" }),
                ...init.headers,
            },
            body: init.body === undefined ? undefined : JSON.stringify(init.body),
        }),
    )
}

function newEmail() {
    const email = `implicit-${randomUUID()}@example.test`
    createdEmails.push(email)
    return email
}

async function localAccount(verified: boolean) {
    const email = newEmail()
    const response = await request("/v1/auth/sign-up/email", {
        method: "POST",
        body: { email, password: "Password123!", name: "Local Account" },
    })
    expect(response.status).toBe(200)
    const [row] = await query(
        'UPDATE "user" SET email_verified = $2 WHERE email = $1 RETURNING id',
        [email, verified],
    )
    return { id: row!.id as string, email, headers: { cookie: cookiesOf(response) } }
}

async function providersOf(userId: string): Promise<string[]> {
    const rows = await query(
        "SELECT provider_id FROM account WHERE user_id = $1 ORDER BY provider_id",
        [userId],
    )
    return rows.map((row) => row.provider_id as string)
}

const sessionsOf = async (userId: string) =>
    (await query("SELECT id FROM session WHERE user_id = $1", [userId])).length

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
const JWK = { ...publicKey.export({ format: "jwk" }), kid: "test-key", alg: "RS256", use: "sig" }
const ISSUERS = {
    google: ["https://accounts.google.com", process.env.GOOGLE_CLIENT_ID!],
    apple: [
        "https://appleid.apple.com",
        process.env.APPLE_APP_BUNDLE_IDENTIFIER || process.env.APPLE_CLIENT_ID!,
    ],
} as const

interface Person {
    sub: string
    email: string
}

const person = (email: string): Person => ({
    sub: String(BigInt(`0x${randomBytes(8).toString("hex")}`)),
    email,
})

function idToken(provider: "google" | "apple", { sub, email }: Person): string {
    const [iss, aud] = ISSUERS[provider]
    const now = Math.floor(Date.now() / 1000)
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url")
    const signed = `${part({ alg: "RS256", kid: JWK.kid })}.${part({
        iss,
        aud,
        sub,
        email,
        email_verified: true,
        name: "Provider Person",
        iat: now,
        exp: now + 600,
    })}`
    return `${signed}.${sign("RSA-SHA256", Buffer.from(signed), privateKey).toString("base64url")}`
}

/** Plays the provider's part: the only thing replaced is its network. */
async function asProvider<T>(
    provider: string,
    who: Person,
    run: () => Promise<T>,
): Promise<T> {
    const realFetch = globalThis.fetch
    const network = spyOn(globalThis, "fetch").mockImplementation((async (
        input: string | URL | Request,
        init?: RequestInit,
    ) => {
        const url = String(input instanceof Request ? input.url : input)
        if (url.includes("/certs") || url.includes("appleid.apple.com/auth/keys")) {
            return Response.json({ keys: [JWK] })
        }
        if (url.includes("/token")) {
            return Response.json({
                access_token: "provider-access",
                token_type: "Bearer",
                ...(provider === "discord"
                    ? {}
                    : { id_token: idToken(provider as "google" | "apple", who) }),
            })
        }
        if (url.startsWith("https://discord.com/api/users/")) {
            return Response.json({
                id: who.sub,
                username: "provider-person",
                discriminator: "0",
                global_name: "Provider Person",
                avatar: null,
                email: who.email,
                verified: true,
            })
        }
        return realFetch(input, init)
    }) as typeof fetch)
    try {
        return await run()
    } finally {
        network.mockRestore()
    }
}

/** Returns from the provider to the callback and says where the browser is sent. */
async function providerReturns(
    provider: string,
    started: Response,
    who: Person,
    cookie = cookiesOf(started),
) {
    const url =
        started.headers.get("location") ?? ((await started.json()) as { url: string }).url
    const state = new URL(url).searchParams.get("state")!
    const response = await asProvider(provider, who, () =>
        request(`/v1/auth/callback/${provider}?${new URLSearchParams({ code: "code", state })}`, {
            headers: { cookie },
        }),
    )
    expect(response.status).toBe(302)
    return response
}

const landing = (response: Response) => new URL(response.headers.get("location")!, ORIGIN)

async function webSignIn(provider: string, who: Person) {
    const started = await request("/v1/auth/sign-in/social", {
        method: "POST",
        body: { provider, callbackURL: "/profile", errorCallbackURL: AUTH_PAGE },
    })
    expect(started.status).toBe(200)
    return providerReturns(provider, started, who)
}

const idTokenSignIn = (provider: "google" | "apple", who: Person) =>
    asProvider(provider, who, () =>
        request("/v1/auth/sign-in/social", {
            method: "POST",
            body: { provider, idToken: { token: idToken(provider, who) } },
        }),
    )

async function appSignIn(provider: string, who: Person) {
    const search = new URLSearchParams({
        provider,
        redirect_uri: APP_CALLBACK,
        state: "app-state",
        code_challenge: createHash("sha256").update("verifier").digest("base64url"),
        code_challenge_method: "S256",
    })
    const started = await request(`/v1/native-auth/start?${search}`)
    return providerReturns(provider, started, who)
}

async function connect(
    provider: string,
    user: { headers: { cookie: string } },
    who: Person,
) {
    const response = await request("/v1/auth/link-social", {
        method: "POST",
        headers: user.headers,
        body: { provider, callbackURL: "/profile/settings", errorCallbackURL: "/failed" },
    })
    expect(response.status).toBe(200)
    const cookie = `${user.headers.cookie}; ${cookiesOf(response)}`
    return providerReturns(provider, response, who, cookie)
}

const PROVIDERS = ["google", "discord", "apple"] as const
const LOCAL = [
    ["verified", true],
    ["unverified", false],
] as const

describe.skipIf(databaseUrl === null)("signing in never joins an account by email", () => {
    for (const provider of PROVIDERS) {
        test.each(LOCAL)(`${provider} web, %s local email`, async (_, verified) => {
            const local = await localAccount(verified)
            const sessions = await sessionsOf(local.id)

            const response = await webSignIn(provider, person(local.email))

            const landed = landing(response)
            expect(landed.pathname).toBe("/auth")
            expect(landed.searchParams.get("redirect")).toBe("/profile")
            expect(landed.searchParams.get("error")).toBe("account_not_linked")
            expect(response.headers.getSetCookie().join()).not.toContain("session_token=")
            expect(await providersOf(local.id)).toEqual(["credential"])
            expect(await sessionsOf(local.id)).toBe(sessions)
        })
    }

    for (const provider of ["google", "apple"] as const) {
        test.each(LOCAL)(`${provider} id token, %s local email`, async (_, verified) => {
            const local = await localAccount(verified)

            const response = await idTokenSignIn(provider, person(local.email))

            expect(response.status).toBe(401)
            expect(await response.json()).toEqual({
                code: "OAUTH_LINK_ERROR",
                message:
                    "An account with this email already exists. Sign in to it, then connect this provider in Settings.",
            })
            expect(await providersOf(local.id)).toEqual(["credential"])
        })
    }

    for (const provider of ["google", "discord"] as const) {
        test.each(LOCAL)(`${provider} app sheet, %s local email`, async (_, verified) => {
            const local = await localAccount(verified)

            const response = await appSignIn(provider, person(local.email))

            const location = response.headers.get("location")!
            expect(location).toStartWith(`${APP_CALLBACK}?`)
            expect(new URL(location).searchParams.get("error")).toBe("account_not_linked")
            expect(new URL(location).searchParams.get("state")).toBe("app-state")
            expect(await providersOf(local.id)).toEqual(["credential"])
        })
    }
})

describe.skipIf(databaseUrl === null)("connecting while signed in", () => {
    test.each(PROVIDERS)(
        "%s: connects, with a different email, and signs in afterwards",
        async (provider) => {
            const local = await localAccount(false)
            const who = person(newEmail())

            const connected = await connect(provider, local, who)
            expect(landing(connected).pathname).toBe("/profile/settings")
            expect(await providersOf(local.id)).toEqual(["credential", provider].sort())

            const sessions = await sessionsOf(local.id)
            const signedIn = await webSignIn(provider, who)
            expect(landing(signedIn).pathname).toBe("/profile")
            expect(await sessionsOf(local.id)).toBe(sessions + 1)
        },
    )

    test.each(["google", "apple"] as const)(
        "%s: a connected account signs in with an id token",
        async (provider) => {
            const local = await localAccount(false)
            const who = person(local.email)
            await connect(provider, local, who)

            const response = await idTokenSignIn(provider, who)

            expect(response.status).toBe(200)
            expect(((await response.json()) as { user: { id: string } }).user.id).toBe(local.id)
        },
    )

    test.each(PROVIDERS)("%s: an email with no account still signs up", async (provider) => {
        const who = person(newEmail())

        const response = await webSignIn(provider, who)

        expect(landing(response).pathname).toBe("/profile")
        expect(await query('SELECT id FROM "user" WHERE email = $1', [who.email])).toHaveLength(1)
    })
})
