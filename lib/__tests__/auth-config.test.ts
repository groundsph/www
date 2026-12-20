import { describe, expect, it } from "bun:test"
import { betterAuth, type BetterAuthOptions } from "better-auth"
import { memoryAdapter, type MemoryDB } from "better-auth/adapters/memory"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"

process.env.BETTER_AUTH_SECRET = "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL = "https://localhost:3000"
process.env.NEXT_PUBLIC_APP_URL = "https://localhost:3000"

const { authConfig } = await import("../auth-config")

const DEAD_USER_FIELDS = [
    "userMetadata",
    "appMetadata",
    "invitedAt",
    "lastSignInAt",
]

function freshMemoryDb(): MemoryDB {
    return {
        user: [],
        session: [],
        account: [],
        verification: [],
        passkey: [],
        apikey: [],
        jwks: [],
        oauthClient: [],
        oauthResource: [],
        oauthClientResource: [],
        oauthRefreshToken: [],
        oauthAccessToken: [],
        oauthConsent: [],
        oauthClientAssertion: [],
    }
}

function consumerFor(memoryDb: MemoryDB) {
    const options: BetterAuthOptions = {
        ...authConfig,
        database: memoryAdapter(memoryDb),
    }
    options.advanced = {
        ...options.advanced,
        database: {
            ...options.advanced?.database,
            // The Postgres schema supplies uuid defaults; the in-memory adapter has none.
            generateId: true,
        },
    }
    return betterAuth(options)
}

function sessionCookieFrom(response: Response): string {
    const setCookie = response.headers.get("set-cookie")
    if (!setCookie) throw new Error("expected a Set-Cookie header")
    return setCookie.split(";")[0]
}

describe("shared auth configuration", () => {
    it("declares no custom user fields", () => {
        const user = (authConfig as { user?: { additionalFields?: Record<string, unknown> } }).user
        const fields = user?.additionalFields ?? {}

        expect(Object.keys(fields)).toEqual([])
        for (const field of DEAD_USER_FIELDS) {
            expect(field in fields).toBe(false)
        }
    })

    it("configures Apple sign-in, the four admin-plugin roles and the native OAuth provider", () => {
        const config = authConfig as {
            socialProviders?: { apple?: { clientId?: string; clientSecret?: string } }
            plugins?: Array<{ id?: string }>
            trustedOrigins?: string[]
        }
        expect(config.socialProviders?.apple).toBeDefined()
        expect(config.socialProviders?.apple?.clientId).toBe("")
        expect(config.socialProviders?.apple?.clientSecret).toBe("")
        const pluginIds = (config.plugins ?? []).map((plugin) => plugin.id)
        expect(pluginIds).toContain("admin")
        expect(pluginIds).toContain("oauth-provider")
        expect(pluginIds).toContain("groundsph-native-oauth-client")
        const source = readFileSync(resolve(import.meta.dir, "../auth-config.ts"), "utf8")
        expect(source).toContain("defaultRole: \"user\"")
        expect(source).toContain("adminRoles: [\"admin\", \"moderator\"]")
        expect(source).toContain("requirePKCE: true")
        expect(source).toContain("tokenEndpointAuthMethod: \"none\"")
        expect(source).toContain("applicationType: \"native\"")
        expect(source).toContain("crossSubDomainCookies")
        expect(source).toContain("\"grounds.ph\"")
        expect(config.trustedOrigins).toContain("https://appleid.apple.com")
    })

    it("imports no framework-specific module", () => {
        const source = readFileSync(resolve(import.meta.dir, "../auth-config.ts"), "utf8")
        const imports = [...source.matchAll(/from\s+["']([^"']+)["']/g)].map((match) => match[1])
        const frameworkImports = imports.filter((specifier) =>
            /^(next|react|react-dom|server-only|expo)(\/|$)/.test(specifier)
        )

        expect(imports).toContain("better-auth")
        expect(frameworkImports).toEqual([])
    })

    it("accepts a session minted by a second consumer of the same configuration", async () => {
        const sharedDb = freshMemoryDb()
        const first = consumerFor(sharedDb)
        const second = consumerFor(sharedDb)

        const signUp = await first.api.signUpEmail({
            body: {
                email: "shared@example.com",
                password: "Password123!",
                name: "Shared User",
            },
            asResponse: true,
        })
        expect(signUp.status).toBe(200)

        const cookie = sessionCookieFrom(signUp)
        const resolved = await second.api.getSession({
            headers: new Headers({ cookie }),
        })

        expect(resolved?.user.email).toBe("shared@example.com")
    })

    it("signs in, signs out and resolves sessions as before", async () => {
        const auth = consumerFor(freshMemoryDb())

        const signUp = await auth.api.signUpEmail({
            body: {
                email: "member@example.com",
                password: "Password123!",
                name: "Member",
            },
            asResponse: true,
        })
        expect(signUp.status).toBe(200)
        const signUpCookie = sessionCookieFrom(signUp)

        const afterSignUp = await auth.api.getSession({
            headers: new Headers({ cookie: signUpCookie }),
        })
        expect(afterSignUp?.user.email).toBe("member@example.com")

        const signOut = await auth.api.signOut({
            headers: new Headers({ cookie: signUpCookie }),
            asResponse: true,
        })
        expect(signOut.status).toBe(200)

        const afterSignOut = await auth.api.getSession({
            headers: new Headers({ cookie: signUpCookie }),
        })
        expect(afterSignOut).toBeNull()

        const wrongPassword = await auth.api.signInEmail({
            body: {
                email: "member@example.com",
                password: "WrongPassword123!",
            },
            asResponse: true,
        })
        expect(wrongPassword.status).toBe(401)

        const signIn = await auth.api.signInEmail({
            body: {
                email: "member@example.com",
                password: "Password123!",
            },
            asResponse: true,
        })
        expect(signIn.status).toBe(200)

        const resolved = await auth.api.getSession({
            headers: new Headers({ cookie: sessionCookieFrom(signIn) }),
        })
        expect(resolved?.user.email).toBe("member@example.com")
    })

    it("still blocks signups with a @grounds.ph email address", async () => {
        const auth = consumerFor(freshMemoryDb())

        const signUp = await auth.api.signUpEmail({
            body: {
                email: "staff@grounds.ph",
                password: "Password123!",
                name: "Staff",
            },
            asResponse: true,
        })

        expect(signUp.status).toBeGreaterThanOrEqual(400)
    })
})
