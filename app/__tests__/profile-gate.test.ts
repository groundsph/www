import { beforeEach, describe, expect, it, mock } from "bun:test"
import { NextRequest } from "next/server"
import { user } from "@/db/schema"

const LIVE_TOKEN = "liveToken0123456789ABCDEFGHIJKL"

let authenticatedUser: { id: string } | null = null
let completedProfile: boolean | null = false
let validTokens = new Set<string>([LIVE_TOKEN])

function sessionRows() {
    if (!authenticatedUser) return []
    return [
        {
            user: authenticatedUser,
            session: { expiresAt: new Date(Date.now() + 60_000).toISOString() },
        },
    ]
}

function collectParams(value: unknown, out: unknown[] = []): unknown[] {
    if (!value) return out
    const candidate = value as {
        constructor?: { name?: string }
        value?: unknown
        queryChunks?: unknown[]
    }
    if (candidate.constructor?.name === "Param") {
        out.push(candidate.value)
        return out
    }
    if (Array.isArray(value)) {
        for (const item of value) collectParams(item, out)
        return out
    }
    if (Array.isArray(candidate.queryChunks)) {
        for (const chunk of candidate.queryChunks) collectParams(chunk, out)
    }
    return out
}

mock.module("@/db", () => ({
    db: {
        select: () => ({
            from: (table: unknown) => {
                if (table === user) {
                    return {
                        where: () => ({
                            limit: async () =>
                                completedProfile === null
                                    ? []
                                    : [{ profileCompleted: completedProfile }],
                        }),
                    }
                }
                return {
                    innerJoin: () => ({
                        where: (condition: unknown) => ({
                            limit: async () => {
                                const token = collectParams(condition).find(
                                    (param): param is string =>
                                        typeof param === "string"
                                )
                                if (!token || !validTokens.has(token)) return []
                                return sessionRows()
                            },
                        }),
                    }),
                }
            },
        }),
    },
}))

import { proxy } from "@/proxy"

function requestFor(pathname: string, cookie?: string): NextRequest {
    return new NextRequest(`https://localhost:3000${pathname}`, {
        headers: cookie ? { cookie } : undefined,
    })
}

beforeEach(() => {
    authenticatedUser = { id: "user-1" }
    completedProfile = false
    validTokens = new Set([LIVE_TOKEN])
})

describe("profile gate", () => {
    it("still sends a signed-in visitor with an incomplete profile to profile setup", async () => {
        const response = await proxy(
            requestFor(
                "/profile",
                `better-auth.session_token=${LIVE_TOKEN}.signature`
            )
        )

        expect(response.status).toBe(307)
        const location = new URL(response.headers.get("location")!)
        expect(location.pathname).toBe("/auth")
        expect(location.searchParams.get("setup")).toBe("username")
    })

    it("still lets a signed-in visitor with a completed profile open the profile page", async () => {
        completedProfile = true

        const response = await proxy(
            requestFor(
                "/profile",
                `better-auth.session_token=${LIVE_TOKEN}.signature`
            )
        )

        expect(response.status).toBe(200)
        expect(response.headers.get("location")).toBeNull()
    })

    it("still sends an unauthenticated visitor on a protected route to sign in", async () => {
        authenticatedUser = null

        const response = await proxy(requestFor("/profile"))

        expect(response.status).toBe(307)
        const location = new URL(response.headers.get("location")!)
        expect(location.pathname).toBe("/auth")
        expect(location.searchParams.get("redirect")).toBe("/profile")
    })

    it("opens the profile when a stale host-only cookie precedes the live session cookie", async () => {
        completedProfile = true

        const response = await proxy(
            requestFor(
                "/profile",
                `__Secure-better-auth.session_token=staleToken.signature; __Secure-better-auth.session_token=${LIVE_TOKEN}.signature`
            )
        )

        expect(response.status).toBe(200)
        expect(response.headers.get("location")).toBeNull()
    })

    it("opens the profile when the live session cookie precedes a stale one", async () => {
        completedProfile = true

        const response = await proxy(
            requestFor(
                "/profile",
                `__Secure-better-auth.session_token=${LIVE_TOKEN}.signature; __Secure-better-auth.session_token=staleToken.signature`
            )
        )

        expect(response.status).toBe(200)
        expect(response.headers.get("location")).toBeNull()
    })

    it("does not let a stale unprefixed cookie shadow the live secure cookie", async () => {
        completedProfile = true

        const response = await proxy(
            requestFor(
                "/profile",
                `better-auth.session_token=staleToken.signature; __Secure-better-auth.session_token=${LIVE_TOKEN}.signature`
            )
        )

        expect(response.status).toBe(200)
        expect(response.headers.get("location")).toBeNull()
    })

    it("decodes an URL-encoded signed cookie value", async () => {
        completedProfile = true

        const response = await proxy(
            requestFor(
                "/profile",
                `__Secure-better-auth.session_token=${LIVE_TOKEN}.sig%3D%3D`
            )
        )

        expect(response.status).toBe(200)
        expect(response.headers.get("location")).toBeNull()
    })

    it("sends a visitor with only stale session cookies to sign in", async () => {
        completedProfile = true

        const response = await proxy(
            requestFor(
                "/profile",
                "__Secure-better-auth.session_token=staleToken.signature; better-auth.session_token=otherStale.signature"
            )
        )

        expect(response.status).toBe(307)
        const location = new URL(response.headers.get("location")!)
        expect(location.pathname).toBe("/auth")
        expect(location.searchParams.get("redirect")).toBe("/profile")
    })
})

describe("password reset page", () => {
    const sessionCookie = `better-auth.session_token=${LIVE_TOKEN}.signature`

    it("opens for a signed-in visitor", async () => {
        completedProfile = true

        const response = await proxy(
            requestFor("/auth/reset-password?token=abc", sessionCookie)
        )

        expect(response.status).toBe(200)
        expect(response.headers.get("location")).toBeNull()
    })

    it("leaves every other auth page redirecting a signed-in visitor", async () => {
        completedProfile = true

        for (const path of ["/auth", "/auth/reset-password-other"]) {
            const response = await proxy(requestFor(path, sessionCookie))

            expect(response.status).toBe(307)
            expect(new URL(response.headers.get("location")!).pathname).toBe("/")
        }
    })
})
