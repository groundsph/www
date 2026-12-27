import { afterAll, describe, expect, spyOn, test } from "bun:test"
import { randomBytes, randomUUID } from "node:crypto"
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
const SETTINGS = "/profile/settings?tab=connected-accounts"
const PASSWORD = "Password123!"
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

async function person() {
    const email = `linked-${randomUUID()}@example.test`
    createdEmails.push(email)
    const response = await request("/v1/auth/sign-up/email", {
        method: "POST",
        body: { email, password: PASSWORD, name: "Linked Test" },
    })
    expect(response.status).toBe(200)
    const [row] = await query('SELECT id FROM "user" WHERE email = $1', [email])
    return { id: row!.id as string, headers: { cookie: cookiesOf(response) } }
}

async function connect(userId: string, provider: string): Promise<string> {
    const [row] = await query(
        `INSERT INTO account (account_id, provider_id, user_id, updated_at)
         VALUES ($1, $2, $3, now()) RETURNING id`,
        [randomUUID(), provider, userId],
    )
    return row!.id as string
}

async function addPasskeyRow(userId: string): Promise<string> {
    const [row] = await query(
        `INSERT INTO passkey (user_id, public_key, credential_id, counter, device_type, backed_up, aaguid)
         VALUES ($1, 'key', $2, 0, 'multiDevice', true, '') RETURNING id`,
        [userId, randomUUID()],
    )
    return row!.id as string
}

const removePassword = (userId: string) =>
    query("DELETE FROM account WHERE user_id = $1 AND provider_id = 'credential'", [userId])

const ageSession = (userId: string) =>
    query("UPDATE session SET created_at = now() - interval '2 days' WHERE user_id = $1", [userId])

async function providersOf(userId: string): Promise<string[]> {
    const rows = await query(
        "SELECT provider_id FROM account WHERE user_id = $1 ORDER BY provider_id",
        [userId],
    )
    return rows.map((row) => row.provider_id as string)
}

async function refusal(response: Response): Promise<[number, string]> {
    const body = (await response.json()) as { code?: string; error?: { code: string } }
    return [response.status, body.error?.code ?? body.code!]
}

const unlink = (headers: Record<string, string>, accountId: string) =>
    request("/v1/auth/unlink-account", { method: "POST", headers, body: { accountId } })

const disconnect = (headers: Record<string, string>, provider: string, body?: unknown) =>
    request(`/v1/me/linked-accounts/${provider}`, { method: "DELETE", headers, body })

async function startConnect(headers: Record<string, string>, provider: string) {
    const response = await request("/v1/auth/link-social", {
        method: "POST",
        headers,
        body: { provider, callbackURL: SETTINGS, errorCallbackURL: SETTINGS },
    })
    expect(response.status).toBe(200)
    const url = new URL(((await response.json()) as { url: string }).url)
    return {
        url,
        state: url.searchParams.get("state")!,
        cookie: `${headers.cookie}; ${cookiesOf(response)}`,
    }
}

/** The provider's return: Apple posts a form across sites, the others redirect. */
async function providerReturns(
    provider: string,
    flow: { state: string; cookie: string },
    params: Record<string, string>,
): Promise<URL> {
    const search = new URLSearchParams({ ...params, state: flow.state })
    let response: Response
    if (provider === "apple") {
        const posted = await app.handle(
            new Request("http://localhost/v1/auth/callback/apple", {
                method: "POST",
                headers: {
                    "content-type": "application/x-www-form-urlencoded",
                    origin: "https://appleid.apple.com",
                    "cf-connecting-ip": address(),
                },
                body: search,
            }),
        )
        expect(posted.status).toBe(302)
        const next = new URL(posted.headers.get("location")!)
        response = await request(`/v1/auth/callback/apple${next.search}`, {
            headers: { cookie: flow.cookie },
        })
    } else {
        response = await request(`/v1/auth/callback/${provider}?${search}`, {
            headers: { cookie: flow.cookie },
        })
    }
    expect(response.status).toBe(302)
    return new URL(response.headers.get("location")!, ORIGIN)
}

describe.skipIf(databaseUrl === null)("provider screens", () => {
    test.each([
        ["google", "select_account"],
        ["discord", "consent"],
    ])("%s is asked to show its screen", async (provider, prompt) => {
        const { headers } = await person()

        const { url } = await startConnect(headers, provider)

        expect(url.searchParams.get("prompt")).toBe(prompt)
    })
})

describe.skipIf(databaseUrl === null)("cancelled and failed connections", () => {
    test.each([
        ["google", "access_denied"],
        ["discord", "access_denied"],
        ["apple", "user_cancelled_authorize"],
    ])("%s: cancelling returns to Settings and adds no account", async (provider, error) => {
        const user = await person()
        const flow = await startConnect(user.headers, provider)

        const landed = await providerReturns(provider, flow, { error })

        expect(landed.pathname).toBe("/profile/settings")
        expect(landed.searchParams.get("tab")).toBe("connected-accounts")
        expect(landed.searchParams.get("error")).toBe(error)
        expect(await providersOf(user.id)).toEqual(["credential"])
    })

    test.each(["google", "discord", "apple"])(
        "%s: a refused code returns to Settings and adds no account",
        async (provider) => {
            const user = await person()
            const flow = await startConnect(user.headers, provider)
            const realFetch = globalThis.fetch
            const network = spyOn(globalThis, "fetch").mockImplementation((async (
                input: string | URL | Request,
                init?: RequestInit,
            ) => {
                const url = String(input instanceof Request ? input.url : input)
                if (url.includes("/token")) {
                    return Response.json({ error: "invalid_grant" }, { status: 400 })
                }
                return realFetch(input, init)
            }) as typeof fetch)

            try {
                const landed = await providerReturns(provider, flow, { code: "bad-code" })

                expect(landed.pathname).toBe("/profile/settings")
                expect(landed.searchParams.get("error")).toBeTruthy()
                expect(await providersOf(user.id)).toEqual(["credential"])
            } finally {
                network.mockRestore()
            }
        },
    )
})

describe.skipIf(databaseUrl === null)("DELETE /v1/me/linked-accounts/{provider}", () => {
    test("disconnects the provider", async () => {
        const user = await person()
        await connect(user.id, "google")

        const response = await disconnect(user.headers, "google", { password: PASSWORD })

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
            success: true,
            provider: "google",
            disconnected: true,
        })
        expect(await providersOf(user.id)).toEqual(["credential"])
    })

    test("is refused without fresh proof", async () => {
        const user = await person()
        await connect(user.id, "apple")
        await ageSession(user.id)

        expect(await refusal(await disconnect(user.headers, "apple"))).toEqual([
            403,
            "reauthentication_required",
        ])
        expect(
            await refusal(await disconnect(user.headers, "apple", { password: "Wrong1!wrong" })),
        ).toEqual([403, "reauthentication_required"])
        expect(await providersOf(user.id)).toEqual(["apple", "credential"])
    })

    test("cannot remove the password", async () => {
        const user = await person()
        await connect(user.id, "google")

        const response = await disconnect(user.headers, "credential")

        expect(response.status).toBe(422)
        expect(await providersOf(user.id)).toEqual(["credential", "google"])
    })

    test("answers 404 for a provider that is not connected", async () => {
        const user = await person()

        expect(await refusal(await disconnect(user.headers, "discord"))).toEqual([
            404,
            "not_found",
        ])
    })

    test("is refused for the last way to sign in", async () => {
        const user = await person()
        await connect(user.id, "discord")
        await removePassword(user.id)

        expect(await refusal(await disconnect(user.headers, "discord"))).toEqual([
            409,
            "last_sign_in_method",
        ])
        expect(await providersOf(user.id)).toEqual(["discord"])
    })
})

describe.skipIf(databaseUrl === null)("the website's disconnect", () => {
    test("removes an account while a password remains", async () => {
        const user = await person()
        const accountId = await connect(user.id, "google")

        expect((await unlink(user.headers, accountId)).status).toBe(200)
        expect(await providersOf(user.id)).toEqual(["credential"])
    })

    test("removes the only account row while a passkey remains", async () => {
        const user = await person()
        const accountId = await connect(user.id, "google")
        await removePassword(user.id)
        await addPasskeyRow(user.id)

        expect((await unlink(user.headers, accountId)).status).toBe(200)
        expect(await providersOf(user.id)).toEqual([])
    })

    test("does not count a provider that cannot sign anyone in", async () => {
        const user = await person()
        const accountId = await connect(user.id, "google")
        await connect(user.id, "facebook")
        await removePassword(user.id)

        expect(await refusal(await unlink(user.headers, accountId))).toEqual([
            400,
            "LAST_SIGN_IN_METHOD",
        ])
        expect(await providersOf(user.id)).toEqual(["facebook", "google"])
    })

    test("keeps one method when two removals race", async () => {
        const user = await person()
        const google = await connect(user.id, "google")
        const discord = await connect(user.id, "discord")
        await removePassword(user.id)

        const statuses = await Promise.all(
            [google, discord].map(async (id) => (await unlink(user.headers, id)).status),
        )

        expect(statuses.sort()).toEqual([200, 400])
        expect(await providersOf(user.id)).toHaveLength(1)
    })

    test("asks for a new sign-in when the session is a day old", async () => {
        const user = await person()
        const accountId = await connect(user.id, "google")
        await ageSession(user.id)

        expect(await refusal(await unlink(user.headers, accountId))).toEqual([
            403,
            "SESSION_NOT_FRESH",
        ])
        expect(await providersOf(user.id)).toEqual(["credential", "google"])
    })

    test("cannot touch another person's account", async () => {
        const owner = await person()
        const accountId = await connect(owner.id, "google")
        const other = await person()

        expect((await unlink(other.headers, accountId)).status).toBe(404)
        expect((await unlink({ cookie: "" }, accountId)).status).toBe(401)
        expect(await providersOf(owner.id)).toEqual(["credential", "google"])
    })
})

describe.skipIf(databaseUrl === null)("removing a passkey", () => {
    const passkeysOf = async (userId: string) =>
        (await query("SELECT id FROM passkey WHERE user_id = $1", [userId])).length

    const routes = {
        website: (headers: Record<string, string>, id: string) =>
            request("/v1/auth/passkey/delete-passkey", { method: "POST", headers, body: { id } }),
        app: (headers: Record<string, string>, id: string) =>
            request(`/v1/me/passkeys/${id}`, { method: "DELETE", headers }),
    }

    test.each([
        ["website", 400, "LAST_SIGN_IN_METHOD"],
        ["app", 409, "last_sign_in_method"],
    ] as const)("%s: is refused for the last way to sign in", async (route, status, code) => {
        const user = await person()
        const id = await addPasskeyRow(user.id)
        await removePassword(user.id)

        expect(await refusal(await routes[route](user.headers, id))).toEqual([status, code])
        expect(await passkeysOf(user.id)).toBe(1)
    })

    test.each(["website", "app"] as const)("%s: removes it otherwise", async (route) => {
        const user = await person()
        const id = await addPasskeyRow(user.id)

        expect((await routes[route](user.headers, id)).status).toBe(200)
        expect(await passkeysOf(user.id)).toBe(0)
    })

    test("website: cannot remove another person's passkey", async () => {
        const owner = await person()
        const id = await addPasskeyRow(owner.id)
        const other = await person()

        expect((await routes.website(other.headers, id)).status).toBe(404)
        expect(await passkeysOf(owner.id)).toBe(1)
    })
})
