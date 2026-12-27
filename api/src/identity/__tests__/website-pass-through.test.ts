/**
 * Seam 4: the website's `/api/auth/*` handler against a really running API.
 * The edge in front of the API does what Cloudflare does in production: it
 * overwrites CF-Connecting-IP with the address of whoever connected, which for
 * the hop is the website's server.
 */
import { afterAll, describe, expect, spyOn, test } from "bun:test"
import { createHmac, randomBytes, randomUUID } from "node:crypto"
import { Client } from "pg"
import { reachableDatabaseUrl } from "../../__tests__/support"

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL = "https://localhost:3000"
process.env.NEXT_PUBLIC_APP_URL = "https://localhost:3000"
process.env.NEXT_PUBLIC_SITE_URL = "https://localhost:3000"
// Never a real key: a send that escapes the fake below is refused by Resend.
process.env.RESEND_API_KEY = "re_test_fake"
process.env.GOOGLE_CLIENT_ID ||= "test-google-client"
process.env.GOOGLE_CLIENT_SECRET ||= "test-google-secret"

const databaseUrl = await reachableDatabaseUrl()
if (databaseUrl) process.env.DATABASE_URL = databaseUrl
const { createApp } = await import("../../app")
const { startServer } = await import("../../server")
const { auth } = await import("@/lib/auth-config")
const website = await import("@/app/api/auth/[...all]/route")

const SITE = "https://localhost:3000"
const PASSWORD = "Password123!"
const NEW_PASSWORD = "Changed-Password456!"
const WEBSITE_SERVER_ADDRESS = "192.0.2.10"
const SESSION_COOKIE = "__Secure-better-auth.session_token"

const createdEmails: string[] = []
const createdVerifications: string[] = []
const outbox: { to: string; html: string }[] = []

const realFetch = globalThis.fetch
const network = spyOn(globalThis, "fetch").mockImplementation((async (
    input: string | URL | Request,
    init?: RequestInit,
) => {
    const url = String(input instanceof Request ? input.url : input)
    if (!url.startsWith("https://api.resend.com/")) return realFetch(input, init)
    const body = JSON.parse(String(init?.body)) as { to: string | string[]; html: string }
    outbox.push({ to: [body.to].flat()[0]!, html: body.html })
    return Response.json({ id: randomUUID() })
}) as typeof fetch)

const api = startServer(createApp(), {
    port: 0,
    hostname: "127.0.0.1",
    installSignalHandlers: false,
})

const edge = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
        const url = new URL(request.url)
        const headers = new Headers(request.headers)
        headers.set("cf-connecting-ip", WEBSITE_SERVER_ADDRESS)
        return realFetch(`http://127.0.0.1:${api.port}${url.pathname}${url.search}`, {
            method: request.method,
            headers,
            body: request.body,
            redirect: "manual",
        })
    },
})
const API_URL = `http://127.0.0.1:${edge.port}`
process.env.API_BASE_URL = API_URL

async function query<T>(sql: string, params: unknown[]): Promise<T[]> {
    const client = new Client({ connectionString: databaseUrl! })
    await client.connect()
    try {
        return (await client.query(sql, params)).rows as T[]
    } finally {
        await client.end().catch(() => {})
    }
}

afterAll(async () => {
    network.mockRestore()
    await edge.stop(true)
    await api.shutdown()
    if (!databaseUrl) return
    await query(
        `DELETE FROM verification WHERE identifier = ANY($2::text[])
            OR (identifier LIKE 'reset-password:%'
                AND value IN (SELECT id::text FROM "user" WHERE email = ANY($1::text[])))`,
        [createdEmails, createdVerifications],
    )
    await query('DELETE FROM "user" WHERE email = ANY($1::text[])', [createdEmails])
})

const randomAddress = () => `10.${[...randomBytes(3)].join(".")}`

interface Visit {
    body?: unknown
    cookie?: string
    address?: string
    headers?: Record<string, string>
}

/** A browser's request to grounds.ph, answered by the website's route handler. */
function visit(path: string, { body, cookie, address, headers }: Visit = {}): Promise<Response> {
    const method = body === undefined ? "GET" : "POST"
    const request = new Request(`${SITE}/api/auth${path}`, {
        method,
        headers: {
            "cf-connecting-ip": address ?? randomAddress(),
            ...(method === "POST" ? { origin: SITE, "content-type": "application/json" } : {}),
            ...(cookie ? { cookie } : {}),
            ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
    })
    return website[method](request)
}

function cookiesOf(response: Response): string {
    return response.headers
        .getSetCookie()
        .filter((value) => !/max-age=0/i.test(value))
        .map((value) => value.split(";")[0])
        .join("; ")
}

function newEmail(): string {
    const email = `hop-${randomUUID()}@example.test`
    createdEmails.push(email)
    return email
}

async function signUp(): Promise<{ email: string; cookie: string; response: Response }> {
    const email = newEmail()
    const response = await visit("/sign-up/email", {
        body: { email, password: PASSWORD, name: "Hop Test" },
    })
    expect(response.status).toBe(200)
    return { email, cookie: cookiesOf(response), response }
}

const signIn = (email: string, password: string, options: Visit = {}) =>
    visit("/sign-in/email", { ...options, body: { email, password } })

async function sessionEmail(cookie: string): Promise<string | null> {
    const response = await visit("/get-session", { cookie })
    expect(response.status).toBe(200)
    const session = (await response.json()) as { user?: { email: string } } | null
    return session?.user?.email ?? null
}

describe.skipIf(databaseUrl === null)("website sign-in passed to the API", () => {
    test("is answered by the API", async () => {
        const response = await visit("/get-session")

        expect(response.status).toBe(200)
        expect(response.headers.get("x-request-id")).not.toBeNull()
    })

    test("signs up, reads the session, signs out and signs in again", async () => {
        const person = await signUp()
        const sessionCookie = person.response.headers
            .getSetCookie()
            .find((value) => value.startsWith(`${SESSION_COOKIE}=`))
        expect(sessionCookie).toContain("Path=/")
        expect(sessionCookie).toContain("HttpOnly")
        expect(sessionCookie).toContain("Secure")
        expect(sessionCookie).toContain("SameSite=Lax")
        expect(sessionCookie).toContain("Max-Age=604800")
        expect(await sessionEmail(person.cookie)).toBe(person.email)

        const out = await visit("/sign-out", { body: {}, cookie: person.cookie })
        expect(out.status).toBe(200)
        expect(out.headers.getSetCookie().join("\n")).toMatch(
            new RegExp(`${SESSION_COOKIE}=;[^\\n]*Max-Age=0`),
        )
        expect(await sessionEmail(person.cookie)).toBeNull()

        expect((await signIn(person.email, "Wrong-Password123!")).status).toBe(401)
        const again = await signIn(person.email, PASSWORD)
        expect(again.status).toBe(200)
        // The session and last-login-method cookies arrive as separate headers.
        expect(again.headers.getSetCookie().length).toBeGreaterThanOrEqual(2)
        expect(await sessionEmail(cookiesOf(again))).toBe(person.email)
    })

    test("records the visitor's address and browser on the session", async () => {
        const address = randomAddress()
        const userAgent = `HopTest/${randomUUID()}`
        const response = await visit("/sign-up/email", {
            address,
            headers: { "user-agent": userAgent },
            body: { email: newEmail(), password: PASSWORD, name: "Hop Test" },
        })
        expect(response.status).toBe(200)
        const { user } = (await response.json()) as { user: { id: string } }

        const sessions = await query(
            'SELECT ip_address, user_agent FROM session WHERE user_id::text = $1',
            [user.id],
        )

        expect(sessions).toEqual([{ ip_address: address, user_agent: userAgent }])
    })

    test("resets a password, keeping the emailed link's redirect", async () => {
        const person = await signUp()

        const asked = await visit("/request-password-reset", {
            body: { email: person.email, redirectTo: `${SITE}/auth/reset-password` },
        })
        expect(asked.status).toBe(200)
        let mail: (typeof outbox)[number] | undefined
        for (let attempt = 0; attempt < 500 && !mail; attempt++) {
            mail = outbox.find((sent) => sent.to === person.email)
            if (!mail) await Bun.sleep(10)
        }
        const token = new URL(
            /href="([^"]*reset-password[^"]*)"/.exec(mail!.html)![1]!.replaceAll("&amp;", "&"),
        ).searchParams.get("token")!

        const followed = await visit(
            `/reset-password/${token}?callbackURL=${encodeURIComponent(`${SITE}/auth/reset-password`)}`,
        )
        expect(followed.status).toBe(302)
        expect(followed.headers.get("location")).toBe(`${SITE}/auth/reset-password?token=${token}`)

        const reset = await visit("/reset-password", { body: { token, newPassword: NEW_PASSWORD } })
        expect(reset.status).toBe(200)
        expect(await sessionEmail(person.cookie)).toBeNull()
        expect((await signIn(person.email, NEW_PASSWORD)).status).toBe(200)
    })

    test("keeps a session the website issued before the change", async () => {
        const email = newEmail()
        const issued = await auth.handler(
            new Request(`${SITE}/api/auth/sign-up/email`, {
                method: "POST",
                headers: {
                    "content-type": "application/json",
                    origin: SITE,
                    "cf-connecting-ip": randomAddress(),
                },
                body: JSON.stringify({ email, password: PASSWORD, name: "Hop Test" }),
            }),
        )
        expect(issued.status).toBe(200)

        expect(await sessionEmail(cookiesOf(issued))).toBe(email)
    })

    test("issues sessions the website's server can still read", async () => {
        const person = await signUp()

        const session = await auth.api.getSession({
            headers: new Headers({ cookie: person.cookie }),
        })

        expect(session?.user.email).toBe(person.email)
    })

    test("keeps the provider callback on the website, with its state cookie", async () => {
        const started = await visit("/sign-in/social", {
            body: { provider: "google", callbackURL: "/", disableRedirect: true },
        })
        expect(started.status).toBe(200)
        const { url } = (await started.json()) as { url: string }
        const authorize = new URL(url)
        createdVerifications.push(`auth-state:${authorize.searchParams.get("state")}`)

        expect(authorize.searchParams.get("redirect_uri")).toBe(`${SITE}/api/auth/callback/google`)
        expect(started.headers.getSetCookie().join("\n")).toContain("state=")

        // Apple posts its callback as a form from its own origin.
        const posted = await website.POST(
            new Request(`${SITE}/api/auth/callback/apple`, {
                method: "POST",
                headers: {
                    origin: "https://appleid.apple.com",
                    "content-type": "application/x-www-form-urlencoded",
                },
                body: new URLSearchParams({ state: "unknown", code: "none" }),
            }),
        )
        expect(posted.status).toBe(302)
        expect(posted.headers.get("location")).toContain(`${SITE}/api/auth/callback/apple?`)
        expect(posted.headers.get("location")).toContain("state=unknown")
    })

    test("offers passkeys for the website's relying party", async () => {
        const response = await visit("/passkey/generate-authenticate-options")

        expect(response.status).toBe(200)
        expect(((await response.json()) as { rpId: string }).rpId).toBe("localhost")
        const challenge = response.headers
            .getSetCookie()
            .find((value) => value.includes("passkey"))!
        const value = decodeURIComponent(challenge.split(";")[0]!.split("=")[1]!)
        createdVerifications.push(value.slice(0, value.lastIndexOf(".")))
    })

    test("limits attempts by the visitor's address, not the website's", async () => {
        const [first, second] = [randomAddress(), randomAddress()]
        const attempt = (address: string) =>
            signIn(`nobody-${randomUUID()}@example.test`, PASSWORD, { address })

        for (let i = 0; i < 3; i++) expect((await attempt(first)).status).toBe(401)
        expect((await attempt(first)).status).toBe(429)
        expect((await attempt(second)).status).toBe(401)
    })

    test("ignores a visitor address a browser makes up", async () => {
        const address = randomAddress()
        const forge = () => {
            const claimed = randomAddress()
            const signature = createHmac("sha256", "not-the-secret").update(claimed).digest("hex")
            return { "x-grounds-visitor": `${claimed}|${Date.now()}|${signature}` }
        }
        const attempt = () => ({ email: `nobody-${randomUUID()}@example.test`, password: PASSWORD })

        const throughWebsite = () =>
            visit("/sign-in/email", { address, headers: forge(), body: attempt() })
        for (let i = 0; i < 3; i++) expect((await throughWebsite()).status).toBe(401)
        expect((await throughWebsite()).status).toBe(429)

        const atTheApi = () =>
            realFetch(`${API_URL}/v1/auth/sign-in/email`, {
                method: "POST",
                headers: { "content-type": "application/json", origin: SITE, ...forge() },
                body: JSON.stringify(attempt()),
            })
        const statuses: number[] = []
        for (let i = 0; i < 4; i++) statuses.push((await atTheApi()).status)
        expect(statuses.at(-1)).toBe(429)
    })

    test("says the service is unavailable when the API cannot be reached", async () => {
        const stopped = Bun.serve({ port: 0, fetch: () => new Response() })
        process.env.API_BASE_URL = `http://127.0.0.1:${stopped.port}`
        await stopped.stop(true)
        const logged = spyOn(console, "error").mockImplementation(() => {})
        try {
            const response = await visit("/get-session")

            expect(response.status).toBe(502)
            expect(await response.json()).toMatchObject({ code: "AUTH_SERVICE_UNAVAILABLE" })
            expect(logged).toHaveBeenCalled()
        } finally {
            logged.mockRestore()
            process.env.API_BASE_URL = API_URL
        }
    })
})
