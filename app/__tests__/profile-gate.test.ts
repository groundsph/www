import { beforeEach, describe, expect, it, mock } from "bun:test"
import { NextRequest } from "next/server"
import { profiles } from "@/db/schema"

let authenticatedUser: { id: string } | null = null
let completedProfile: boolean | null = false

function sessionRows() {
    if (!authenticatedUser) return []
    return [
        {
            user: authenticatedUser,
            session: { expiresAt: new Date(Date.now() + 60_000).toISOString() },
        },
    ]
}

mock.module("@/db", () => ({
    db: {
        select: () => ({
            from: (table: unknown) => {
                if (table === profiles) {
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
                        where: () => ({
                            limit: async () => sessionRows(),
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
})

describe("profile gate", () => {
    it("still sends a signed-in visitor with an incomplete profile to profile setup", async () => {
        const response = await proxy(
            requestFor("/profile", "better-auth.session_token=token.signature")
        )

        expect(response.status).toBe(307)
        const location = new URL(response.headers.get("location")!)
        expect(location.pathname).toBe("/auth")
        expect(location.searchParams.get("setup")).toBe("username")
    })

    it("still lets a signed-in visitor with a completed profile open the profile page", async () => {
        completedProfile = true

        const response = await proxy(
            requestFor("/profile", "better-auth.session_token=token.signature")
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
})
