import { describe, expect, test } from "bun:test"

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

const { createApp } = await import("../../app")
const { ApiError } = await import("../../contract/errors")

const TRUSTED_ORIGIN = "https://grounds.ph"
const UNTRUSTED_ORIGIN = "https://evil.example"

interface TestProfile {
    id: string
    username: string | null
    role: "user" | "writer" | "moderator" | "admin"
    isPrivate: boolean
    profileCompleted: boolean
    moderatorRegions: string[]
}

function makeProfile(overrides: Partial<TestProfile> & { id: string }): TestProfile {
    return {
        username: `${overrides.id}-user`,
        role: "user",
        isPrivate: false,
        profileCompleted: false,
        moderatorRegions: [],
        ...overrides,
    }
}

function makeIdentity(profiles: Map<string, TestProfile>) {
    const tokens = new Map<string, string>()
    for (const id of profiles.keys()) tokens.set(`token-${id}`, id)
    const loadCalls: string[] = []
    return {
        tokens,
        loadCalls,
        resolveSession: async (headers: Headers) => {
            const cookie = headers.get("cookie") ?? ""
            const match = cookie.match(/(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=([^;]+)/)
            if (!match) return null
            const userId = tokens.get(match[1]!)
            if (!userId) return null
            return {
                id: `session-${userId}`,
                userId,
                expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                user: {
                    id: userId,
                    email: `${userId}@example.com`,
                    name: userId,
                    image: null,
                },
            }
        },
        loadProfile: async (userId: string) => {
            loadCalls.push(userId)
            return profiles.get(userId) ?? null
        },
    }
}

function cookieFor(_identity: ReturnType<typeof makeIdentity>, userId: string): string {
    return `better-auth.session_token=token-${userId}`
}

function errorEnvelope(body: unknown): {
    code: string
    message: string
    details: Record<string, unknown>
    retryable: boolean
} {
    return (body as { error: { code: string; message: string; details: Record<string, unknown>; retryable: boolean } }).error
}

describe("auth guard boundary", () => {
    test("a route with no requirement refuses an anonymous caller and a declared session route serves a signed-in caller", async () => {
        const profiles = new Map([["user-1", makeProfile({ id: "user-1" })]])
        const identity = makeIdentity(profiles)
        const app = createApp({
            allowedOrigins: [TRUSTED_ORIGIN],
            identity: {
                resolveSession: identity.resolveSession,
                loadProfile: identity.loadProfile,
            },
        })

        app.get("/test/undeclared", () => ({ ok: true }))
        app.get("/test/session", ({ viewer }) => ({ id: viewer?.id ?? null }), {
            auth: "session",
        })
        app.get("/test/public", () => ({ ok: true }), { auth: "public" })

        const undeclaredAnonymous = await app.handle(new Request("http://localhost/test/undeclared"))
        expect(undeclaredAnonymous.status).toBe(401)
        expect(errorEnvelope(await undeclaredAnonymous.json()).code).toBe("unauthenticated")

        const undeclaredSignedIn = await app.handle(
            new Request("http://localhost/test/undeclared", {
                headers: { cookie: cookieFor(identity, "user-1") },
            }),
        )
        expect(undeclaredSignedIn.status).toBe(200)

        const sessionAnonymous = await app.handle(new Request("http://localhost/test/session"))
        expect(sessionAnonymous.status).toBe(401)
        expect(errorEnvelope(await sessionAnonymous.json()).code).toBe("unauthenticated")

        const sessionSignedIn = await app.handle(
            new Request("http://localhost/test/session", {
                headers: { cookie: cookieFor(identity, "user-1") },
            }),
        )
        expect(sessionSignedIn.status).toBe(200)
        expect(await sessionSignedIn.json()).toEqual({ id: "user-1" })

        const publicAnonymous = await app.handle(new Request("http://localhost/test/public"))
        expect(publicAnonymous.status).toBe(200)
    })

    test("a staff route is refused for a signed-in non-staff caller", async () => {
        const profiles = new Map([
            ["plain", makeProfile({ id: "plain", role: "user" })],
            ["writer", makeProfile({ id: "writer", role: "writer" })],
            ["mod", makeProfile({ id: "mod", role: "moderator" })],
            ["admin", makeProfile({ id: "admin", role: "admin" })],
        ])
        const identity = makeIdentity(profiles)
        const app = createApp({
            allowedOrigins: [TRUSTED_ORIGIN],
            identity: {
                resolveSession: identity.resolveSession,
                loadProfile: identity.loadProfile,
            },
        })

        app.get("/test/staff", ({ viewer }) => ({ role: viewer?.role ?? null }), {
            auth: { staff: true },
        })

        for (const userId of ["plain", "writer"]) {
            const response = await app.handle(
                new Request("http://localhost/test/staff", {
                    headers: { cookie: cookieFor(identity, userId) },
                }),
            )
            expect(response.status).toBe(403)
            expect(errorEnvelope(await response.json()).code).toBe("forbidden")
        }

        for (const userId of ["mod", "admin"]) {
            const response = await app.handle(
                new Request("http://localhost/test/staff", {
                    headers: { cookie: cookieFor(identity, userId) },
                }),
            )
            expect(response.status).toBe(200)
            expect(await response.json()).toEqual({ role: userId === "mod" ? "moderator" : "admin" })
        }
    })

    test("a moderator outside their assigned regions gets the same response as a missing resource", async () => {
        const profiles = new Map([
            [
                "mod",
                makeProfile({ id: "mod", role: "moderator", moderatorRegions: ["Metro Manila"] }),
            ],
            ["admin", makeProfile({ id: "admin", role: "admin", moderatorRegions: [] })],
            ["unscoped", makeProfile({ id: "unscoped", role: "moderator", moderatorRegions: [] })],
        ])
        const identity = makeIdentity(profiles)
        const app = createApp({
            allowedOrigins: [TRUSTED_ORIGIN],
            identity: {
                resolveSession: identity.resolveSession,
                loadProfile: identity.loadProfile,
            },
        })

        app.get(
            "/test/staff/region/:region",
            ({ params, viewer }) => ({ region: params.region, role: viewer?.role ?? null }),
            {
                auth: {
                    staff: true,
                    region: ({ params }) => params.region,
                },
            },
        )
        app.get(
            "/test/missing",
            () => {
                throw new ApiError("not_found")
            },
            { auth: "public" },
        )

        const missing = await app.handle(new Request("http://localhost/test/missing"))
        const missingBody = await missing.json()

        const outside = await app.handle(
            new Request("http://localhost/test/staff/region/Cebu", {
                headers: { cookie: cookieFor(identity, "mod") },
            }),
        )
        expect(outside.status).toBe(missing.status)
        const outsideBody = await outside.json()
        expect(errorEnvelope(outsideBody)).toEqual(errorEnvelope(missingBody))

        const inside = await app.handle(
            new Request("http://localhost/test/staff/region/Metro%20Manila", {
                headers: { cookie: cookieFor(identity, "mod") },
            }),
        )
        expect(inside.status).toBe(200)

        const admin = await app.handle(
            new Request("http://localhost/test/staff/region/Cebu", {
                headers: { cookie: cookieFor(identity, "admin") },
            }),
        )
        expect(admin.status).toBe(200)

        const unscoped = await app.handle(
            new Request("http://localhost/test/staff/region/Cebu", {
                headers: { cookie: cookieFor(identity, "unscoped") },
            }),
        )
        expect(unscoped.status).toBe(200)
    })

    test("role, privacy and profile completion are read again on every request rather than from the session", async () => {
        const profiles = new Map([
            ["user-1", makeProfile({ id: "user-1", role: "user", isPrivate: false, profileCompleted: false })],
        ])
        const identity = makeIdentity(profiles)
        const app = createApp({
            allowedOrigins: [TRUSTED_ORIGIN],
            identity: {
                resolveSession: identity.resolveSession,
                loadProfile: identity.loadProfile,
            },
        })

        app.get(
            "/test/profile",
            ({ viewer }) => ({
                role: viewer?.role ?? null,
                isPrivate: viewer?.isPrivate ?? null,
                profileCompleted: viewer?.profileCompleted ?? null,
            }),
            { auth: "session" },
        )
        app.get("/test/staff", () => ({ ok: true }), { auth: { staff: true } })

        const before = await app.handle(
            new Request("http://localhost/test/profile", {
                headers: { cookie: cookieFor(identity, "user-1") },
            }),
        )
        expect(before.status).toBe(200)
        expect(await before.json()).toEqual({
            role: "user",
            isPrivate: false,
            profileCompleted: false,
        })

        const staffBefore = await app.handle(
            new Request("http://localhost/test/staff", {
                headers: { cookie: cookieFor(identity, "user-1") },
            }),
        )
        expect(staffBefore.status).toBe(403)

        profiles.set(
            "user-1",
            makeProfile({
                id: "user-1",
                role: "moderator",
                isPrivate: true,
                profileCompleted: true,
            }),
        )

        const after = await app.handle(
            new Request("http://localhost/test/profile", {
                headers: { cookie: cookieFor(identity, "user-1") },
            }),
        )
        expect(after.status).toBe(200)
        expect(await after.json()).toEqual({
            role: "moderator",
            isPrivate: true,
            profileCompleted: true,
        })

        const staffAfter = await app.handle(
            new Request("http://localhost/test/staff", {
                headers: { cookie: cookieFor(identity, "user-1") },
            }),
        )
        expect(staffAfter.status).toBe(200)
        expect(identity.loadCalls.filter((id) => id === "user-1").length).toBe(4)
    })

    test("the API ignores a caller-supplied viewer identity and derives privacy from the session", async () => {
        const profiles = new Map([
            ["user-a", makeProfile({ id: "user-a", isPrivate: false })],
            ["user-b", makeProfile({ id: "user-b", isPrivate: true })],
        ])
        const identity = makeIdentity(profiles)
        const app = createApp({
            allowedOrigins: [TRUSTED_ORIGIN],
            identity: {
                resolveSession: identity.resolveSession,
                loadProfile: identity.loadProfile,
            },
        })

        app.get(
            "/test/identity",
            ({ viewer }) => ({ id: viewer?.id ?? null, isPrivate: viewer?.isPrivate ?? null }),
            { auth: "session" },
        )
        app.post(
            "/test/identity-body",
            ({ viewer, body }) => ({
                id: viewer?.id ?? null,
                isPrivate: viewer?.isPrivate ?? null,
                body,
            }),
            { auth: "session" },
        )
        app.get("/test/identity-public", ({ viewer }) => ({ viewer: viewer ?? null }), {
            auth: "public",
        })

        const spoofedHeaders = {
            cookie: cookieFor(identity, "user-a"),
            "x-viewer-id": "user-b",
            "x-user-id": "user-b",
        }
        const response = await app.handle(
            new Request(
                "http://localhost/test/identity?viewerId=user-b&viewer_id=user-b&as_user=user-b",
                { headers: spoofedHeaders },
            ),
        )
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ id: "user-a", isPrivate: false })

        const bodySpoof = await app.handle(
            new Request("http://localhost/test/identity-body?viewerId=user-b", {
                method: "POST",
                headers: {
                    ...spoofedHeaders,
                    "content-type": "application/json",
                    origin: TRUSTED_ORIGIN,
                },
                body: JSON.stringify({ viewerId: "user-b", viewer_id: "user-b", userId: "user-b" }),
            }),
        )
        expect(bodySpoof.status).toBe(200)
        const bodySpoofJson = (await bodySpoof.json()) as { id: string; isPrivate: boolean }
        expect(bodySpoofJson.id).toBe("user-a")
        expect(bodySpoofJson.isPrivate).toBe(false)

        const anonymous = await app.handle(
            new Request(
                "http://localhost/test/identity-public?viewerId=user-b&viewer_id=user-b&as_user=user-b",
                { headers: { "x-viewer-id": "user-b", "x-user-id": "user-b" } },
            ),
        )
        expect(anonymous.status).toBe(200)
        expect(await anonymous.json()).toEqual({ viewer: null })
    })

    test("a mutating route reached with a cookie session and an untrusted origin is refused", async () => {
        const profiles = new Map([["user-1", makeProfile({ id: "user-1" })]])
        const identity = makeIdentity(profiles)
        const app = createApp({
            allowedOrigins: [TRUSTED_ORIGIN],
            identity: {
                resolveSession: identity.resolveSession,
                loadProfile: identity.loadProfile,
            },
        })

        app.post("/test/mutate", () => ({ ok: true }), { auth: "session" })

        const untrusted = await app.handle(
            new Request("http://localhost/test/mutate", {
                method: "POST",
                headers: {
                    cookie: cookieFor(identity, "user-1"),
                    origin: UNTRUSTED_ORIGIN,
                },
            }),
        )
        expect(untrusted.status).toBe(403)
        expect(errorEnvelope(await untrusted.json()).code).toBe("forbidden")

        const trusted = await app.handle(
            new Request("http://localhost/test/mutate", {
                method: "POST",
                headers: {
                    cookie: cookieFor(identity, "user-1"),
                    origin: TRUSTED_ORIGIN,
                },
            }),
        )
        expect(trusted.status).toBe(200)
        expect(await trusted.json()).toEqual({ ok: true })
    })

    test("the Better Auth handler is mounted and reachable at /v1/auth/*", async () => {
        const app = createApp({ allowedOrigins: [TRUSTED_ORIGIN] })

        const ok = await app.handle(new Request("http://localhost/v1/auth/ok"))
        expect(ok.status).toBe(200)
        expect(await ok.json()).toEqual({ ok: true })

        const session = await app.handle(
            new Request("http://localhost/v1/auth/get-session", {
                headers: { origin: TRUSTED_ORIGIN },
            }),
        )
        expect(session.status).toBe(200)
        expect(await session.json()).toBeNull()
    })
})
