import { afterAll, describe, expect, test } from "bun:test"
import { createHash, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto"
import { Client } from "pg"
import { reachableDatabaseUrl } from "../../__tests__/support"
import { softwareAssertion, softwarePasskey } from "./software-passkey"
import { cookiesOf, returnFromDiscord } from "../../identity/__tests__/discord"

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"
process.env.DISCORD_CLIENT_ID ||= "discord-test-client"
process.env.DISCORD_CLIENT_SECRET ||= "discord-test-secret"

const databaseUrl = await reachableDatabaseUrl()
if (databaseUrl) process.env.DATABASE_URL = databaseUrl
const { createApp } = await import("../../app")
const { trustedNativeClient } = await import("@/lib/auth-config")
const { PROOF_RATE_LIMIT } = await import("../../identity/proof")

const REDIRECT_URI = "groundsph://auth/callback"
const CLIENT_ID = trustedNativeClient.clientId
const ORIGIN = "https://localhost:3000"
const PASSWORD = "Password123!"
const createdEmails: string[] = []
const createdUserIds: string[] = []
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
    // Deleted accounts are anonymised, so they are found by id.
    await query('DELETE FROM "user" WHERE email = ANY($1::text[]) OR id = ANY($2::uuid[])', [
        createdEmails,
        createdUserIds,
    ])
})

function request(
    path: string,
    init: { method?: string; headers?: Record<string, string>; body?: unknown } = {},
): Promise<Response> {
    return app.handle(
        new Request(`http://localhost${path}`, {
            method: init.method ?? "GET",
            headers: {
                "x-forwarded-for": address(),
                ...(init.body === undefined ? {} : { "content-type": "application/json" }),
                ...init.headers,
            },
            body: init.body === undefined ? undefined : JSON.stringify(init.body),
        }),
    )
}

const cookieOf = (response: Response) =>
    response.headers
        .getSetCookie()
        .map((value) => value.split(";")[0])
        .join("; ")

async function signUp() {
    const email = `account-${randomUUID()}@example.test`
    createdEmails.push(email)
    const response = await request("/v1/auth/sign-up/email", {
        method: "POST",
        headers: { origin: ORIGIN, "user-agent": "website" },
        body: { email, password: PASSWORD, name: "Account Test" },
    })
    expect(response.status).toBe(200)
    return { email, cookie: cookieOf(response) }
}

async function signIn(email: string, userAgent: string, password = PASSWORD) {
    return request("/v1/auth/sign-in/email", {
        method: "POST",
        headers: { origin: "groundsph://", "user-agent": userAgent },
        body: { email, password },
    })
}

function tokenRequest(params: Record<string, string>) {
    return app.handle(
        new Request("http://localhost/v1/auth/oauth2/token", {
            method: "POST",
            headers: {
                "content-type": "application/x-www-form-urlencoded",
                "x-forwarded-for": address(),
            },
            body: new URLSearchParams(params),
        }),
    )
}

const refresh = (token: string) =>
    tokenRequest({ grant_type: "refresh_token", refresh_token: token, client_id: CLIENT_ID })

function authorizeParams(verifier: string) {
    return {
        redirect_uri: REDIRECT_URI,
        state: randomUUID(),
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
    }
}

async function exchangeCode(code: string, verifier: string) {
    const exchanged = await tokenRequest({
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT_URI,
        client_id: CLIENT_ID,
        code_verifier: verifier,
    })
    expect(exchanged.status).toBe(200)
    const tokens = (await exchanged.json()) as { access_token: string; refresh_token: string }
    return {
        ...tokens,
        headers: { authorization: `Bearer ${tokens.access_token}` },
    }
}

/** One app sign-in: its own session, then the code exchange. */
async function appSignIn(email: string, userAgent = "GroundsPH/8 iPhone") {
    const signedIn = await signIn(email, userAgent)
    expect(signedIn.status).toBe(200)
    const verifier = randomBytes(32).toString("base64url")
    const search = new URLSearchParams({
        client_id: CLIENT_ID,
        response_type: "code",
        scope: "openid profile email offline_access",
        ...authorizeParams(verifier),
    })
    const authorized = await request(`/v1/auth/oauth2/authorize?${search}`, {
        headers: { cookie: cookieOf(signedIn), origin: ORIGIN },
    })
    const code = new URL(authorized.headers.get("location") ?? "").searchParams.get("code")
    return exchangeCode(code!, verifier)
}

/** A new account that only Discord can sign in to, as the app signs in to it. */
async function discordSignIn() {
    const verifier = randomBytes(32).toString("base64url")
    const search = new URLSearchParams({ provider: "discord", ...authorizeParams(verifier) })
    const started = await request(`/v1/native-auth/start?${search}`)
    const returned = await returnFromDiscord(app, started, { code: "discord-code" }, createdEmails)
    const next = new URL(returned.headers.get("location")!)
    const finished = await request(`${next.pathname}${next.search}`, {
        headers: { cookie: cookiesOf(returned) },
    })
    const code = new URL(finished.headers.get("location")!).searchParams.get("code")
    return exchangeCode(code!, verifier)
}

interface Device {
    id: string
    user_agent: string | null
    current: boolean
}

async function devices(headers: Record<string, string>): Promise<Device[]> {
    const response = await request("/v1/me/sessions", { headers })
    expect(response.status).toBe(200)
    return ((await response.json()) as { sessions: Device[] }).sessions
}

async function refusal(response: Response): Promise<[number, string]> {
    const body = (await response.json()) as { error: { code: string } }
    return [response.status, body.error.code]
}

interface Passkey {
    id: string
    name: string | null
}

async function passkeys(headers: Record<string, string>): Promise<Passkey[]> {
    const response = await request("/v1/me/passkeys", { headers })
    expect(response.status).toBe(200)
    return ((await response.json()) as { passkeys: Passkey[] }).passkeys
}

const webauthnOrigin = () => new URL(process.env.BETTER_AUTH_URL!).origin

interface Challenge {
    options: { challenge: string; rp: { id: string } }
    challenge_token: string
}

async function registerPasskey(
    headers: Record<string, string>,
    name: string,
    proof: Record<string, unknown> = {},
) {
    const started = await request("/v1/me/passkeys/registration-options", {
        method: "POST",
        headers,
        body: { name, ...proof },
    })
    expect(started.status).toBe(200)
    const { options, challenge_token } = (await started.json()) as Challenge
    const keys = generateKeyPairSync("ec", { namedCurve: "P-256" })
    const credential = softwarePasskey({
        challenge: options.challenge,
        rpId: options.rp.id,
        origin: webauthnOrigin(),
        keys,
    })
    const response = await request("/v1/me/passkeys", {
        method: "POST",
        headers,
        body: { name, challenge_token, response: credential, ...proof },
    })
    return { response, credentialId: credential.id, privateKey: keys.privateKey }
}

const addPasskey = async (headers: Record<string, string>, name: string) =>
    (await registerPasskey(headers, name)).response

type Authenticator = Awaited<ReturnType<typeof registerPasskey>>

/** The `passkey` request field: one fresh assertion from a registered passkey. */
async function passkeyProof(headers: Record<string, string>, authenticator: Authenticator) {
    const started = await request("/v1/me/proof/passkey-options", { method: "POST", headers })
    expect(started.status).toBe(200)
    const { options, challenge_token } = (await started.json()) as {
        options: { challenge: string; rpId: string }
        challenge_token: string
    }
    return {
        challenge_token,
        response: softwareAssertion({
            challenge: options.challenge,
            rpId: options.rpId,
            origin: webauthnOrigin(),
            credentialId: authenticator.credentialId,
            privateKey: authenticator.privateKey,
        }),
    }
}

async function accountId(headers: Record<string, string>): Promise<string> {
    const response = await request("/v1/me", { headers })
    expect(response.status).toBe(200)
    const { profile } = (await response.json()) as { profile: { id: string } }
    createdUserIds.push(profile.id)
    return profile.id
}

/** Moves every sign-in of this account into the past. */
async function ageSignIns(headers: Record<string, string>, minutes: number) {
    await query(
        "UPDATE session SET created_at = created_at - make_interval(mins => $2) WHERE user_id = $1",
        [await accountId(headers), minutes],
    )
}

const deleteAccount = (headers: Record<string, string>, proof: Record<string, unknown> = {}) =>
    request("/v1/me", { method: "DELETE", headers, body: { confirm: "DELETE", ...proof } })

describe.skipIf(databaseUrl === null)("account routes for app sign-ins", () => {
    test("every account route is refused without a token", async () => {
        const id = randomUUID()
        for (const [method, path, body] of [
            ["GET", "/v1/me/auth-methods"],
            ["POST", "/v1/me/password/change", { current_password: PASSWORD, new_password: PASSWORD }],
            ["POST", "/v1/me/proof/passkey-options"],
            ["GET", "/v1/me/passkeys"],
            ["POST", "/v1/me/passkeys/registration-options", {}],
            ["POST", "/v1/me/passkeys", { response: {}, challenge_token: "x" }],
            ["DELETE", `/v1/me/passkeys/${id}`],
            ["GET", "/v1/me/sessions"],
            ["DELETE", `/v1/me/sessions/${id}`],
            ["POST", "/v1/me/sessions/revoke-others"],
        ] as const) {
            const response = await request(path, { method, body })
            expect([path, ...(await refusal(response))]).toEqual([path, 401, "unauthenticated"])
        }
    })

    test("changes the password", async () => {
        const person = await signUp()
        const phone = await appSignIn(person.email)
        const change = (current_password: string, new_password: string) =>
            request("/v1/me/password/change", {
                method: "POST",
                headers: phone.headers,
                body: { current_password, new_password },
            })

        expect(await refusal(await change("Wrong-password-1", "Another-pass-456!"))).toEqual([
            422,
            "validation_failed",
        ])
        const weak = await change(PASSWORD, "weak")
        expect(weak.status).toBe(422)
        expect(await weak.json()).toMatchObject({
            error: { code: "validation_failed", details: { field: "new_password" } },
        })
        expect((await change(PASSWORD, "Another-pass-456!")).status).toBe(200)

        expect((await signIn(person.email, "after")).status).toBe(401)
        expect((await signIn(person.email, "after", "Another-pass-456!")).status).toBe(200)
        expect((await request("/v1/me", { headers: phone.headers })).status).toBe(200)
    }, 60_000)

    test("can end the other devices when the password changes", async () => {
        const person = await signUp()
        const phone = await appSignIn(person.email)
        const tablet = await appSignIn(person.email)

        const changed = await request("/v1/me/password/change", {
            method: "POST",
            headers: phone.headers,
            body: {
                current_password: PASSWORD,
                new_password: "Another-pass-456!",
                revoke_other_sessions: true,
            },
        })

        expect(changed.status).toBe(200)
        expect((await request("/v1/me", { headers: phone.headers })).status).toBe(200)
        expect((await request("/v1/me", { headers: tablet.headers })).status).toBe(401)
        expect((await refresh(tablet.refresh_token)).status).toBe(400)
    }, 60_000)

    test("shows connected accounts", async () => {
        const person = await signUp()
        const phone = await appSignIn(person.email)

        const response = await request("/v1/me/auth-methods", { headers: phone.headers })

        expect(response.status).toBe(200)
        expect(await response.json()).toMatchObject({
            linked_accounts: [{ provider: "credential" }],
        })
    })

    test("adds, lists and removes a passkey", async () => {
        const person = await signUp()
        const phone = await appSignIn(person.email)
        const before = await devices(phone.headers)

        const added = await addPasskey(phone.headers, "My iPhone")
        expect(added.status).toBe(201)
        const { passkey } = (await added.json()) as { passkey: Passkey }
        expect(passkey.name).toBe("My iPhone")
        expect((await passkeys(phone.headers)).map((entry) => entry.id)).toEqual([passkey.id])
        expect(await devices(phone.headers)).toEqual(before)

        const removed = await request(`/v1/me/passkeys/${passkey.id}`, {
            method: "DELETE",
            headers: phone.headers,
        })
        expect(removed.status).toBe(200)
        expect(await passkeys(phone.headers)).toEqual([])
    }, 60_000)

    test("refuses a passkey challenge that was issued to another account", async () => {
        const mine = await appSignIn((await signUp()).email)
        const theirs = await appSignIn((await signUp()).email)
        const started = await request("/v1/me/passkeys/registration-options", {
            method: "POST",
            headers: theirs.headers,
            body: {},
        })
        const { options, challenge_token } = (await started.json()) as {
            options: { challenge: string; rp: { id: string } }
            challenge_token: string
        }

        const response = await request("/v1/me/passkeys", {
            method: "POST",
            headers: mine.headers,
            body: {
                challenge_token,
                response: softwarePasskey({
                    challenge: options.challenge,
                    rpId: options.rp.id,
                    origin: new URL(process.env.BETTER_AUTH_URL!).origin,
                    keys: generateKeyPairSync("ec", { namedCurve: "P-256" }),
                }),
            },
        })

        expect(response.status).toBe(422)
        expect(await passkeys(mine.headers)).toEqual([])
        expect(await passkeys(theirs.headers)).toEqual([])
    }, 60_000)

    test("ending an app sign-in ends its access and refresh tokens and no other", async () => {
        const person = await signUp()
        const phone = await appSignIn(person.email, "the phone")
        const tablet = await appSignIn(person.email, "the tablet")

        const listed = await devices(tablet.headers)
        const entry = listed.find((device) => device.user_agent === "the phone")!
        expect(entry.current).toBe(false)
        expect(listed.find((device) => device.user_agent === "the tablet")!.current).toBe(true)

        const ended = await request(`/v1/me/sessions/${entry.id}`, {
            method: "DELETE",
            headers: tablet.headers,
        })
        expect(ended.status).toBe(200)

        expect(await refusal(await request("/v1/me", { headers: phone.headers }))).toEqual([
            401,
            "session_ended",
        ])
        expect((await refresh(phone.refresh_token)).status).toBe(400)
        // The ended phone's refresh attempt must not take the other devices with it.
        expect((await request("/v1/me", { headers: tablet.headers })).status).toBe(200)
        expect((await refresh(tablet.refresh_token)).status).toBe(200)
        expect((await devices(person)).map((device) => device.id)).not.toContain(entry.id)
    }, 60_000)

    test("an app sign-in outlives its website session and can still be ended", async () => {
        const person = await signUp()
        const phone = await appSignIn(person.email, "old phone")
        await query(
            `UPDATE session SET expires_at = now() - interval '1 minute'
              WHERE user_agent = 'old phone'
                AND user_id = (SELECT id FROM "user" WHERE email = $1)`,
            [person.email],
        )
        const refreshed = (await (await refresh(phone.refresh_token)).json()) as {
            access_token: string
            refresh_token: string
        }
        const headers = { authorization: `Bearer ${refreshed.access_token}` }
        const current = (await devices(headers)).filter((device) => device.current)
        expect(current.map((device) => device.user_agent)).toEqual(["old phone"])

        // Its session row is gone, as after the website signs that session out.
        await query(
            `DELETE FROM session WHERE user_agent = 'old phone'
                AND user_id = (SELECT id FROM "user" WHERE email = $1)`,
            [person.email],
        )
        const orphan = (await devices(headers)).find((device) => device.current)!
        expect(orphan).toBeDefined()

        const ended = await request(`/v1/me/sessions/${orphan.id}`, {
            method: "DELETE",
            headers: { cookie: person.cookie, origin: ORIGIN },
        })
        expect(ended.status).toBe(200)
        expect((await request("/v1/me", { headers })).status).toBe(401)
        expect((await refresh(refreshed.refresh_token)).status).toBe(400)
    }, 60_000)

    test("sign out all others keeps the current session", async () => {
        const person = await signUp()
        const phone = await appSignIn(person.email, "keeper")
        const tablet = await appSignIn(person.email, "other")
        await query(
            `UPDATE session SET expires_at = now() - interval '1 minute'
              WHERE user_agent = 'keeper'
                AND user_id = (SELECT id FROM "user" WHERE email = $1)`,
            [person.email],
        )
        const kept = (await (await refresh(phone.refresh_token)).json()) as {
            access_token: string
            refresh_token: string
        }
        const headers = { authorization: `Bearer ${kept.access_token}` }

        const response = await request("/v1/me/sessions/revoke-others", {
            method: "POST",
            headers,
        })

        expect(response.status).toBe(200)
        expect((await devices(headers)).map((device) => [device.user_agent, device.current])).toEqual(
            [["keeper", true]],
        )
        expect((await refresh(kept.refresh_token)).status).toBe(200)
        expect((await request("/v1/me", { headers: tablet.headers })).status).toBe(401)
        expect((await refresh(tablet.refresh_token)).status).toBe(400)
    }, 60_000)

    test("one account cannot read or end another's devices or passkeys", async () => {
        const owner = await signUp()
        const phone = await appSignIn(owner.email, "owner phone")
        const added = await addPasskey(phone.headers, "Owner key")
        const { passkey } = (await added.json()) as { passkey: Passkey }
        const intruder = await appSignIn((await signUp()).email, "intruder")
        const ownerDevices = await devices(phone.headers)

        expect(await passkeys(intruder.headers)).toEqual([])
        expect((await devices(intruder.headers)).map((device) => device.id)).not.toContain(
            ownerDevices[0]!.id,
        )
        for (const path of [
            `/v1/me/passkeys/${passkey.id}`,
            ...ownerDevices.map((device) => `/v1/me/sessions/${device.id}`),
        ]) {
            const response = await request(path, { method: "DELETE", headers: intruder.headers })
            expect(response.status).toBe(404)
        }
        await request("/v1/me/sessions/revoke-others", { method: "POST", headers: intruder.headers })

        expect((await passkeys(phone.headers)).map((entry) => entry.id)).toEqual([passkey.id])
        expect(await devices(phone.headers)).toEqual(ownerDevices)
        expect((await refresh(phone.refresh_token)).status).toBe(200)
    }, 60_000)
})

interface Operation {
    requestBody: {
        content: {
            "application/json": {
                schema: { properties: Record<string, { description?: string }> }
            }
        }
    }
    responses: Record<
        "200",
        { content: { "application/json": { schema: { properties: object } } } }
    >
}

describe.skipIf(databaseUrl === null)("app reads", () => {
    async function person() {
        const { email, cookie } = await signUp()
        const [row] = await query('SELECT id FROM "user" WHERE email = $1', [email])
        const username = `reads_${randomBytes(6).toString("hex")}`
        await query('UPDATE "user" SET username = $1 WHERE id = $2', [username, row!.id])
        return { email, cookie, username, userId: row!.id as string }
    }

    async function json(response: Response, status = 200) {
        expect(response.status).toBe(status)
        return (await response.json()) as Record<string, any>
    }

    test("the signed-in person's email is read with an app token and by nobody else", async () => {
        const mine = await person()
        const other = await person()
        const { headers } = await appSignIn(mine.email)
        const theirs = await appSignIn(other.email)

        expect((await json(await request("/v1/me", { headers }))).email).toBe(mine.email)
        expect((await json(await request("/v1/me", { headers: theirs.headers }))).email).toBe(
            other.email,
        )
        expect(await refusal(await request("/v1/me"))).toEqual([401, "unauthenticated"])

        for (const viewer of [{}, theirs.headers]) {
            const profile = await json(
                await request(`/v1/users/${mine.username}`, { headers: viewer }),
            )
            expect(JSON.stringify(profile)).not.toContain(mine.email)
        }
    }, 60_000)

    test("public crawl responses carry is_public", async () => {
        const author = await person()
        const { headers } = await appSignIn(author.email)
        for (const [title, is_public, status] of [
            ["Open", true, "published"],
            ["Hidden", false, "draft"],
        ] as const) {
            await json(
                await request("/v1/community/crawls", {
                    method: "POST",
                    headers,
                    body: { title: `${title} ${author.username}`, is_public, status },
                }),
                201,
            )
        }

        const flags = async (viewer: Record<string, string>) => {
            const page = await json(
                await request(`/v1/users/${author.username}/crawls`, { headers: viewer }),
            )
            return page.data
                .map((crawl: Record<string, unknown>) => [
                    String(crawl.title).split(" ")[0],
                    crawl.is_public,
                    crawl.isPublic,
                    crawl.status,
                ])
                .sort()
        }

        expect(await flags({})).toEqual([["Open", true, true, "published"]])
        expect(await flags(headers)).toEqual([
            ["Hidden", false, false, "draft"],
            ["Open", true, true, "published"],
        ])
    }, 60_000)

    test("a person's own review view includes the author", async () => {
        const reviewer = await person()
        const { headers } = await appSignIn(reviewer.email)
        const cafeId = randomUUID()
        const slug = `reads-cafe-${cafeId.slice(0, 8)}`
        await query(
            `INSERT INTO cafes (id, name, slug, thumbnail, address_display, city_municipality,
                                province, region, price_level, is_published, is_active)
             VALUES ($1, $2, $3, 'https://cdn.test/r.jpg', '1 Review Street', 'Makati',
                     'Metro Manila', 'NCR', 'mid', true, true)`,
            [cafeId, `Reads Cafe ${slug}`, slug],
        )
        try {
            await json(
                await request(`/v1/cafes/${slug}/reviews`, {
                    method: "POST",
                    headers,
                    body: { rating: 4, comment: "Good flat white and a quiet corner." },
                }),
                201,
            )
            const mine = await json(await request(`/v1/cafes/${slug}/reviews/mine`, { headers }))
            const author = {
                display_name: "Account Test",
                username: reviewer.username,
                avatar_url: null,
                is_supporter: false,
            }
            expect(mine.author).toEqual(author)
            expect(mine.review.author).toEqual(author)
            expect(mine.data.author).toEqual(author)
        } finally {
            await query("DELETE FROM reviews WHERE cafe_id = $1", [cafeId])
            await query("DELETE FROM cafes WHERE id = $1", [cafeId])
        }
    }, 60_000)

    test("account, privacy, notification and session fields match the published document", async () => {
        const account = await person()
        const { headers } = await appSignIn(account.email)
        const document = (await Bun.file(
            new URL("../../../openapi.json", import.meta.url),
        ).json()) as { paths: Record<string, Record<string, Operation>> }
        const operation = (method: string, path: string) => document.paths[path]![method]!
        const fields = (method: string, path: string) =>
            operation(method, path).requestBody.content["application/json"].schema.properties
        const documented = (method: string, path: string) =>
            Object.keys(
                operation(method, path).responses["200"].content["application/json"].schema
                    .properties,
            ).sort()
        const matches = async (method: string, path: string, body?: unknown) => {
            const answer = await json(
                await request(path, { method: method.toUpperCase(), headers, body }),
            )
            expect([method, path, Object.keys(answer).sort()]).toEqual([
                method,
                path,
                documented(method, path),
            ])
            return answer
        }

        await matches("get", "/v1/me")
        await matches("get", "/v1/me/privacy")
        for (const name of ["is_private", "isPrivate"]) {
            expect(Object.keys(fields("patch", "/v1/me/privacy"))).toContain(name)
            expect(fields("patch", "/v1/me/privacy")[name]!.description).toContain("one of")
            expect(await matches("patch", "/v1/me/privacy", { [name]: true })).toEqual({
                is_private: true,
            })
        }

        const path = "/v1/me/notification-preferences"
        const item = { type: "replies", channel: "push", enabled: false }
        for (const body of [{ preferences: [item] }, { notification_preferences: [item] }, item]) {
            for (const name of Object.keys(body)) {
                expect(Object.keys(fields("put", path))).toContain(name)
            }
            expect((await matches("put", path, body)).preferences).toEqual([
                { ...item, updated_at: expect.any(String) },
            ])
        }
        await matches("get", path)
        await matches("get", "/v1/me/sessions")
        await matches("post", "/v1/me/sessions/revoke-others")

        expect(fields("delete", "/v1/me").confirm!.description).toContain("Required")
        const refused = await request("/v1/me", {
            method: "DELETE",
            headers,
            body: { password: PASSWORD },
        })
        expect(await refusal(refused)).toEqual([422, "validation_failed"])
        await matches("delete", "/v1/me", { confirm: "DELETE", password: PASSWORD })
    }, 60_000)
})

const NEW_PASSWORD = "Another-pass-456!"
const REFUSED: [number, string] = [403, "reauthentication_required"]

describe.skipIf(databaseUrl === null)("fresh proof for dangerous actions", () => {
    test("a sign-in older than 5 minutes is not proof, even after a token refresh", async () => {
        const phone = await appSignIn((await signUp()).email)
        const authenticator = await registerPasskey(phone.headers, "key")
        const { passkey } = (await authenticator.response.json()) as { passkey: Passkey }
        await ageSignIns(phone.headers, 6)
        const refreshed = (await (await refresh(phone.refresh_token)).json()) as {
            access_token: string
        }
        const headers = { authorization: `Bearer ${refreshed.access_token}` }

        for (const [method, path, body] of [
            ["DELETE", "/v1/me", { confirm: "DELETE" }],
            ["POST", "/v1/me/password/change", { new_password: NEW_PASSWORD }],
            ["POST", "/v1/me/passkeys/registration-options", {}],
            ["POST", "/v1/me/passkeys", { response: {}, challenge_token: "x" }],
            ["DELETE", `/v1/me/passkeys/${passkey.id}`],
        ] as const) {
            const response = await request(path, { method, headers, body })
            expect([method, path, ...(await refusal(response))]).toEqual([method, path, 403, "reauthentication_required"])
        }
        expect((await passkeys(headers)).map((entry) => entry.id)).toEqual([passkey.id])
    }, 60_000)

    test("deletes the account with the password", async () => {
        const phone = await appSignIn((await signUp()).email)
        await ageSignIns(phone.headers, 6)

        expect(await refusal(await deleteAccount(phone.headers, { password: "Wrong-1!" }))).toEqual(
            REFUSED,
        )
        expect((await deleteAccount(phone.headers, { password: PASSWORD })).status).toBe(200)
    }, 60_000)

    test("a wrong password is refused however recent the sign-in", async () => {
        const phone = await appSignIn((await signUp()).email)
        await accountId(phone.headers)

        expect(await refusal(await deleteAccount(phone.headers, { password: "Wrong-1!" }))).toEqual(
            REFUSED,
        )
    })

    test("deletes the account with a passkey, once per assertion", async () => {
        const phone = await appSignIn((await signUp()).email)
        const authenticator = await registerPasskey(phone.headers, "key")
        await ageSignIns(phone.headers, 6)
        const before = await devices(phone.headers)
        const proof = await passkeyProof(phone.headers, authenticator)

        const removed = await request(`/v1/me/passkeys/${randomUUID()}`, {
            method: "DELETE",
            headers: phone.headers,
            body: { passkey: proof },
        })
        expect(removed.status).toBe(404)
        expect(await devices(phone.headers)).toEqual(before)
        expect(await refusal(await deleteAccount(phone.headers, { passkey: proof }))).toEqual(
            REFUSED,
        )
        const again = await passkeyProof(phone.headers, authenticator)
        expect((await deleteAccount(phone.headers, { passkey: again })).status).toBe(200)
    }, 60_000)

    test("another account's passkey is not proof", async () => {
        const mine = await appSignIn((await signUp()).email)
        const theirs = await appSignIn((await signUp()).email)
        const theirKey = await registerPasskey(theirs.headers, "theirs")
        await accountId(theirs.headers)
        await ageSignIns(mine.headers, 6)

        const proof = await passkeyProof(mine.headers, theirKey)

        expect(await refusal(await deleteAccount(mine.headers, { passkey: proof }))).toEqual(REFUSED)
        expect((await request("/v1/me", { headers: theirs.headers })).status).toBe(200)
    }, 60_000)

    test("confirms an action with a passkey only for a real assertion", async () => {
        const phone = await appSignIn((await signUp()).email)
        const authenticator = await registerPasskey(phone.headers, "first")
        await accountId(phone.headers)
        const confirm = (extra: Record<string, unknown>) =>
            request("/v1/me/confirmations", {
                method: "POST",
                headers: phone.headers,
                body: { action: "cafe:delete", ...extra },
            })

        expect(await refusal(await confirm({ method: "passkey" }))).toEqual([
            422,
            "validation_failed",
        ])
        expect(await refusal(await confirm({}))).toEqual([422, "validation_failed"])

        const passkey = await passkeyProof(phone.headers, authenticator)
        expect((await confirm({ method: "passkey", passkey })).status).toBe(201)
        expect(await refusal(await confirm({ passkey }))).toEqual([422, "validation_failed"])
    }, 60_000)

    test("limits how often a password can be tried on a confirmation", async () => {
        const phone = await appSignIn((await signUp()).email)
        await accountId(phone.headers)
        const guess = () =>
            request("/v1/me/confirmations", {
                method: "POST",
                headers: phone.headers,
                body: { action: "cafe:delete", password: "Wrong-1!" },
            })

        for (let attempt = 0; attempt < PROOF_RATE_LIMIT.limit; attempt++) {
            expect((await guess()).status).toBe(422)
        }

        expect(await refusal(await guess())).toEqual([429, "rate_limited"])
    }, 60_000)

    test("a proof challenge works only for the account that asked for it", async () => {
        const mine = await appSignIn((await signUp()).email)
        const theirs = await appSignIn((await signUp()).email)
        const myKey = await registerPasskey(mine.headers, "mine")
        await accountId(mine.headers)
        await accountId(theirs.headers)
        await ageSignIns(mine.headers, 6)

        const proof = await passkeyProof(theirs.headers, myKey)

        expect(await refusal(await deleteAccount(mine.headers, { passkey: proof }))).toEqual(REFUSED)
    }, 60_000)

    test.each([
        ["password", () => ({ current_password: PASSWORD })],
        ["passkey", null],
    ])("changes the password and passkeys with a %s", async (_method, fixed) => {
        const phone = await appSignIn((await signUp()).email)
        const authenticator = await registerPasskey(phone.headers, "first")
        await ageSignIns(phone.headers, 6)
        const proof = async () =>
            fixed ? { password: PASSWORD } : { passkey: await passkeyProof(phone.headers, authenticator) }

        const started = await request("/v1/me/passkeys/registration-options", {
            method: "POST",
            headers: phone.headers,
            body: await proof(),
        })
        expect(started.status).toBe(200)
        const { options, challenge_token } = (await started.json()) as Challenge
        const added = await request("/v1/me/passkeys", {
            method: "POST",
            headers: phone.headers,
            body: {
                challenge_token,
                response: softwarePasskey({
                    challenge: options.challenge,
                    rpId: options.rp.id,
                    origin: webauthnOrigin(),
                    keys: generateKeyPairSync("ec", { namedCurve: "P-256" }),
                }),
                ...(await proof()),
            },
        })
        expect(added.status).toBe(201)
        const { passkey } = (await added.json()) as { passkey: Passkey }
        const removed = await request(`/v1/me/passkeys/${passkey.id}`, {
            method: "DELETE",
            headers: phone.headers,
            body: await proof(),
        })
        expect(removed.status).toBe(200)
        const changed = await request("/v1/me/password/change", {
            method: "POST",
            headers: phone.headers,
            body: {
                new_password: NEW_PASSWORD,
                ...(fixed ? fixed() : await proof()),
            },
        })
        expect(changed.status).toBe(200)
    }, 60_000)

    test("deletes an account that has no password after a provider sign-in", async () => {
        const phone = await discordSignIn()
        await ageSignIns(phone.headers, 4)

        expect((await deleteAccount(phone.headers)).status).toBe(200)
    }, 60_000)

    test("refuses a provider sign-in that is 6 minutes old", async () => {
        const phone = await discordSignIn()
        await ageSignIns(phone.headers, 6)

        expect(await refusal(await deleteAccount(phone.headers))).toEqual(REFUSED)
    }, 60_000)

    test("adding a first password needs the same proof", async () => {
        const phone = await discordSignIn()
        const authenticator = await registerPasskey(phone.headers, "key")
        await ageSignIns(phone.headers, 6)
        const add = (proof: Record<string, unknown> = {}) =>
            request("/v1/me/password", {
                method: "POST",
                headers: phone.headers,
                body: { password: NEW_PASSWORD, ...proof },
            })

        expect(await refusal(await add())).toEqual(REFUSED)
        expect((await add({ passkey: await passkeyProof(phone.headers, authenticator) })).status).toBe(
            201,
        )
    }, 60_000)
})

/** Better Auth's cookie endpoints, which website Settings calls. */
describe.skipIf(databaseUrl === null)("website Settings sign out", () => {
    async function websiteWithPhone() {
        const person = await signUp()
        const phone = await appSignIn(person.email)
        const headers = { cookie: person.cookie, origin: ORIGIN }
        const listed = await request("/v1/auth/list-sessions", { headers })
        expect(listed.status).toBe(200)
        const sessions = (await listed.json()) as { token: string; userAgent: string }[]
        return { person, phone, headers, sessions }
    }
    const post = (path: string, headers: Record<string, string>, body: unknown = {}) =>
        request(path, { method: "POST", headers, body })
    const expectEnded = async (phone: Awaited<ReturnType<typeof appSignIn>>) => {
        expect(await refusal(await request("/v1/me", { headers: phone.headers }))).toEqual([
            401,
            "session_ended",
        ])
        expect((await refresh(phone.refresh_token)).status).toBe(400)
    }
    const expectSignedIn = async (phone: Awaited<ReturnType<typeof appSignIn>>) => {
        expect((await request("/v1/me", { headers: phone.headers })).status).toBe(200)
        expect((await refresh(phone.refresh_token)).status).toBe(200)
    }

    test("signing out one device ends that app sign-in and no other", async () => {
        const { person, phone, headers, sessions } = await websiteWithPhone()
        const tablet = await appSignIn(person.email, "GroundsPH/8 iPad")
        const target = sessions.find((session) => session.userAgent === "GroundsPH/8 iPhone")!

        const revoked = await post("/v1/auth/revoke-session", headers, { token: target.token })

        expect(revoked.status).toBe(200)
        await expectEnded(phone)
        await expectSignedIn(tablet)
    }, 60_000)

    test("signing out others ends app sign-ins, those without a web session too", async () => {
        const { person, phone, headers } = await websiteWithPhone()
        const tablet = await appSignIn(person.email, "GroundsPH/8 iPad")
        await query(
            "DELETE FROM session WHERE user_agent = 'GroundsPH/8 iPad' AND user_id = (SELECT id FROM \"user\" WHERE email = $1)",
            [person.email],
        )

        expect((await post("/v1/auth/revoke-other-sessions", headers)).status).toBe(200)

        await expectEnded(phone)
        await expectEnded(tablet)
        expect((await request("/v1/me", { headers })).status).toBe(200)
    }, 60_000)

    test("signing out everywhere ends app sign-ins", async () => {
        const { phone, headers } = await websiteWithPhone()

        expect((await post("/v1/auth/revoke-sessions", headers)).status).toBe(200)

        await expectEnded(phone)
    }, 60_000)

    test("another account's session token ends nothing", async () => {
        const victim = await websiteWithPhone()
        const intruder = await websiteWithPhone()

        await post("/v1/auth/revoke-session", intruder.headers, {
            token: victim.sessions[0]!.token,
        })
        await post("/v1/auth/revoke-session", intruder.headers, {
            token: victim.sessions[1]!.token,
        })

        await expectSignedIn(victim.phone)
    }, 60_000)
})
