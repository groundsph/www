import { afterAll, describe, expect, spyOn, test } from "bun:test"
import { createHash, randomBytes, randomUUID } from "node:crypto"
import { Client } from "pg"
import { reachableDatabaseUrl } from "../../__tests__/support"

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"
// Never a real key: a send that escapes the fake below is refused by Resend.
process.env.RESEND_API_KEY = "re_test_fake"
process.env.NEXT_PUBLIC_SITE_URL = "https://site.example.test"

const databaseUrl = await reachableDatabaseUrl()
if (databaseUrl) process.env.DATABASE_URL = databaseUrl
const { createApp } = await import("../../app")
const { trustedNativeClient } = await import("@/lib/auth-config")

const ORIGIN = "https://localhost:3000"
const REDIRECT_URI = "groundsph://auth/callback"
const PASSWORD = "Password123!"
const NEW_PASSWORD = "Changed-Password456!"
const app = createApp({ allowedOrigins: [ORIGIN] })
const createdEmails: string[] = []

interface SentEmail {
    to: string
    html: string
}
const outbox: SentEmail[] = []
let mailIsDown = false

const realFetch = globalThis.fetch
const network = spyOn(globalThis, "fetch").mockImplementation((async (
    input: string | URL | Request,
    init?: RequestInit,
) => {
    const url = String(input instanceof Request ? input.url : input)
    if (!url.startsWith("https://api.resend.com/")) return realFetch(input, init)
    if (mailIsDown) return Response.json({ name: "application_error", message: "down" }, { status: 500 })
    const body = JSON.parse(String(init?.body)) as { to: string | string[]; html: string }
    outbox.push({ to: [body.to].flat()[0]!, html: body.html })
    return Response.json({ id: randomUUID() })
}) as typeof fetch)

async function query<T>(sql: string, params: unknown[]): Promise<T[]> {
    const client = new Client({ connectionString: databaseUrl! })
    await client.connect()
    try {
        return (await client.query(sql, params)).rows as T[]
    } finally {
        await client.end().catch(() => {})
    }
}

const userIdOf = `(SELECT id FROM "user" WHERE email = $1)`

afterAll(async () => {
    network.mockRestore()
    if (!databaseUrl) return
    await query(
        `DELETE FROM verification WHERE identifier LIKE 'reset-password:%'
            AND value IN (SELECT id::text FROM "user" WHERE email = ANY($1::text[]))`,
        [createdEmails],
    )
    await query('DELETE FROM "user" WHERE email = ANY($1::text[])', [createdEmails])
})

const randomAddress = () => `10.${[...randomBytes(3)].join(".")}`

function post(path: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
    return app.handle(
        new Request(`http://localhost/v1/auth${path}`, {
            method: "POST",
            headers: {
                "content-type": "application/json",
                origin: ORIGIN,
                "cf-connecting-ip": randomAddress(),
                ...headers,
            },
            body: JSON.stringify(body),
        }),
    )
}

function cookiesOf(response: Response): string {
    return response.headers
        .getSetCookie()
        .map((value) => value.split(";")[0])
        .join("; ")
}

async function signUp(): Promise<{ email: string; cookie: string }> {
    const email = `reset-${randomUUID()}@example.test`
    createdEmails.push(email)
    const response = await post("/sign-up/email", { email, password: PASSWORD, name: "Reset Test" })
    expect(response.status).toBe(200)
    return { email, cookie: cookiesOf(response) }
}

async function signIn(email: string, password: string): Promise<Response> {
    return post("/sign-in/email", { email, password })
}

const requestReset = (email: string) => post("/request-password-reset", { email })

/** The send is not awaited by the request, so the mail arrives shortly after. */
async function mailFor(email: string, count = 1): Promise<SentEmail[]> {
    for (let attempt = 0; attempt < 200; attempt++) {
        const sent = outbox.filter((mail) => mail.to === email)
        if (sent.length >= count) return sent
        await Bun.sleep(10)
    }
    throw new Error("no reset email was sent")
}

function linkIn(mail: SentEmail): URL {
    const href = /href="([^"]*reset-password[^"]*)"/.exec(mail.html)?.[1]
    if (!href) throw new Error("the email carries no reset link")
    return new URL(href.replaceAll("&amp;", "&"))
}

async function resetToken(email: string): Promise<string> {
    expect((await requestReset(email)).status).toBe(200)
    const [mail] = await mailFor(email)
    return linkIn(mail!).searchParams.get("token")!
}

const reset = (token: string, newPassword = NEW_PASSWORD) =>
    post("/reset-password", { token, newPassword })

function tokenRequest(params: Record<string, string>): Promise<Response> {
    return app.handle(
        new Request("http://localhost/v1/auth/oauth2/token", {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ client_id: trustedNativeClient.clientId, ...params }),
        }),
    )
}

async function appTokens(cookie: string): Promise<{ access_token: string; refresh_token: string }> {
    const verifier = randomBytes(32).toString("base64url")
    const params = new URLSearchParams({
        client_id: trustedNativeClient.clientId,
        redirect_uri: REDIRECT_URI,
        response_type: "code",
        scope: trustedNativeClient.scopes.join(" "),
        state: randomUUID(),
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
    })
    const authorized = await app.handle(
        new Request(`http://localhost/v1/auth/oauth2/authorize?${params}`, {
            headers: { cookie, origin: ORIGIN },
        }),
    )
    const code = new URL(authorized.headers.get("location")!).searchParams.get("code")!
    const response = await tokenRequest({
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT_URI,
        code_verifier: verifier,
    })
    expect(response.status).toBe(200)
    return (await response.json()) as { access_token: string; refresh_token: string }
}

function me(headers: Record<string, string>): Promise<Response> {
    return app.handle(new Request("http://localhost/v1/me", { headers: { origin: ORIGIN, ...headers } }))
}

describe.skipIf(databaseUrl === null)("password reset by email", () => {
    test("replies the same for a known and an unknown email", async () => {
        const person = await signUp()
        const unknown = `reset-nobody-${randomUUID()}@example.test`

        const forUnknown = await requestReset(unknown)
        const forKnown = await requestReset(person.email)

        expect(forKnown.status).toBe(200)
        expect(forUnknown.status).toBe(200)
        expect(await forKnown.json()).toEqual(await forUnknown.json())
        await mailFor(person.email)
        expect(outbox.filter((mail) => mail.to === unknown)).toEqual([])
    })

    test("replies the same when the mail service fails", async () => {
        const person = await signUp()
        mailIsDown = true
        try {
            const failed = await requestReset(person.email)
            const unknown = await requestReset(`reset-nobody-${randomUUID()}@example.test`)

            expect(failed.status).toBe(200)
            expect(await failed.json()).toEqual(await unknown.json())
            await Bun.sleep(100)
        } finally {
            mailIsDown = false
        }
    })

    test("links to the website reset page whatever address the caller asks for", async () => {
        const person = await signUp()

        await post("/request-password-reset", { email: person.email, redirectTo: `${ORIGIN}/elsewhere` })
        const link = linkIn((await mailFor(person.email))[0]!)

        expect(link.origin + link.pathname).toBe("https://site.example.test/auth/reset-password")
        expect(link.searchParams.get("token")).toBeTruthy()
    })

    test("sets the new password, and the link works only once", async () => {
        const person = await signUp()
        const token = await resetToken(person.email)

        expect((await reset(token)).status).toBe(200)
        const again = await reset(token, "Another-Password789!")

        expect(again.status).toBe(400)
        expect(((await again.json()) as { code: string }).code).toBe("INVALID_TOKEN")
        expect((await signIn(person.email, PASSWORD)).status).toBe(401)
        expect((await signIn(person.email, NEW_PASSWORD)).status).toBe(200)
    })

    test("gives the link 1 hour and refuses it afterwards", async () => {
        const person = await signUp()
        const token = await resetToken(person.email)
        const identifier = `reset-password:${token}`
        const [row] = await query<{ seconds: string }>(
            "SELECT extract(epoch FROM expires_at - created_at) AS seconds FROM verification WHERE identifier = $1",
            [identifier],
        )
        expect(Math.round(Number(row!.seconds) / 60)).toBe(60)

        await query("UPDATE verification SET expires_at = now() - interval '1 second' WHERE identifier = $1", [
            identifier,
        ])

        expect((await reset(token)).status).toBe(400)
        expect((await signIn(person.email, PASSWORD)).status).toBe(200)
    })

    test("says which rule a weak new password breaks, and keeps the link usable", async () => {
        const person = await signUp()
        const token = await resetToken(person.email)

        const weak = await reset(token, "alllowercase-password")

        expect(weak.status).toBe(400)
        expect(((await weak.json()) as { message: string }).message).toContain("one uppercase letter")
        expect((await reset(token)).status).toBe(200)
    })

    test("ends every website session and app sign-in at once", async () => {
        const person = await signUp()
        const second = cookiesOf(await signIn(person.email, PASSWORD))
        const tokens = await appTokens(person.cookie)
        for (const cookie of [person.cookie, second]) expect((await me({ cookie })).status).toBe(200)
        const token = await resetToken(person.email)

        expect((await reset(token)).status).toBe(200)

        for (const cookie of [person.cookie, second]) expect((await me({ cookie })).status).toBe(401)
        const bearer = await me({ authorization: `Bearer ${tokens.access_token}` })
        expect(bearer.status).toBe(401)
        expect(((await bearer.json()) as { error: { code: string } }).error.code).toBe("session_ended")
        const refreshed = await tokenRequest({ grant_type: "refresh_token", refresh_token: tokens.refresh_token })
        expect(refreshed.status).toBeGreaterThanOrEqual(400)
        expect(refreshed.status).toBeLessThan(500)
    })

    test("a stale app sign-in cannot end the one made after the reset", async () => {
        const person = await signUp()
        const stale = await appTokens(person.cookie)
        expect((await reset(await resetToken(person.email))).status).toBe(200)
        const fresh = await appTokens(cookiesOf(await signIn(person.email, NEW_PASSWORD)))
        const refresh = (token: string) =>
            tokenRequest({ grant_type: "refresh_token", refresh_token: token })

        expect((await refresh(stale.refresh_token)).status).toBe(400)

        expect((await me({ authorization: `Bearer ${fresh.access_token}` })).status).toBe(200)
        expect((await refresh(fresh.refresh_token)).status).toBe(200)
    })

    test.each([
        ["/request-password-reset", { email: "reset-limit@example.test" }],
        ["/sign-in/email", { email: "reset-limit@example.test", password: PASSWORD }],
    ])("limits %s by the address Cloudflare reports", async (path, body) => {
        const address = randomAddress()
        const attempt = (client: string) =>
            post(path, body, { "cf-connecting-ip": client, "x-forwarded-for": randomAddress() })

        const statuses: number[] = []
        for (let index = 0; index < 4; index++) statuses.push((await attempt(address)).status)

        expect(statuses.slice(0, 3)).not.toContain(429)
        expect(statuses[3]).toBe(429)
        expect((await attempt(randomAddress())).status).not.toBe(429)
    })
})
