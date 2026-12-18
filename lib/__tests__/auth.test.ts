import { describe, expect, it, mock, beforeEach, afterEach } from "bun:test"

let requestHeaders = new Headers()
mock.module("next/headers", () => ({
    headers: async () => requestHeaders,
}))

const { auth } = await import("@/lib/auth-config")
const websiteAuth = await import("@/lib/auth")

describe("website auth module", () => {
    const originalGetSession = auth.api.getSession

    beforeEach(() => {
        requestHeaders = new Headers()
    })

    afterEach(() => {
        auth.api.getSession = originalGetSession
    })

    it("re-exports the shared auth instance", () => {
        expect(websiteAuth.auth).toBe(auth)
    })

    it("resolves the session with the website request headers", async () => {
        requestHeaders = new Headers({ cookie: "better-auth.session_token=test" })
        const receivedHeaders: Headers[] = []
        auth.api.getSession = (async (options?: { headers?: Headers }) => {
            if (options?.headers) receivedHeaders.push(options.headers)
            return {
                user: { id: "user-1", name: "Member" },
                session: { id: "session-1" },
            }
        }) as typeof auth.api.getSession

        const user = await websiteAuth.getCurrentUser()

        expect(receivedHeaders).toHaveLength(1)
        expect(receivedHeaders[0]).toBe(requestHeaders)
        expect(user).toEqual({ id: "user-1", name: "Member" })
    })

    it("returns null when there is no session", async () => {
        auth.api.getSession = (async () => null) as typeof auth.api.getSession

        expect(await websiteAuth.getCurrentUser()).toBeNull()
    })
})
