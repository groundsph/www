import { describe, expect, test } from "bun:test"
import { createApp } from "../app"

function sessionApp() {
    return createApp({
        identity: {
            resolveSession: async (request) => {
                const id = request.headers.get("x-test-user")
                if (!id) return null
                return {
                    id: `session-${id}`,
                    userId: id,
                    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                    user: { id, email: `${id}@example.test`, name: "Test" },
                }
            },
            loadProfile: async (id) =>
                id
                    ? {
                          id,
                          username: "tester",
                          role: "user",
                          isPrivate: false,
                          profileCompleted: true,
                          moderatorRegions: [],
                      }
                    : null,
        },
    })
}

describe("authenticated response cache headers", () => {
    test("session routes default to private, no-store with Vary: Authorization", async () => {
        const app = sessionApp()
        const response = await app.handle(
            new Request("http://localhost/v1/platform/links", {
                method: "POST",
                headers: {
                    "content-type": "application/json",
                    authorization: "Bearer test-token",
                    "x-test-user": "cache-user",
                },
                body: JSON.stringify({
                    url: "https://grounds.ph/cafes/kapihan-ni-kuya",
                }),
            }),
        )
        expect(response.status).toBe(200)
        expect(response.headers.get("cache-control")).toBe("private, no-store")
        expect(response.headers.get("vary")).toContain("Authorization")
    })

    test("explicitly public routes keep their public cache header even with auth credentials", async () => {
        const app = sessionApp()
        const response = await app.handle(
            new Request(
                "http://localhost/v1/platform/links/resolve?url=https%3A%2F%2Fgrounds.ph%2Fcafes%2Fkapihan-ni-kuya",
                {
                    headers: {
                        authorization: "Bearer test-token",
                        cookie: "better-auth.session_token=test",
                    },
                },
            ),
        )
        expect(response.status).toBe(200)
        expect(response.headers.get("cache-control")).toBe("public, max-age=300")

        const meta = await app.handle(
            new Request("http://localhost/v1/platform/meta", {
                headers: { authorization: "Bearer test-token" },
            }),
        )
        expect(meta.status).toBe(200)
        expect(meta.headers.get("cache-control")).toBe(
            "public, max-age=0, must-revalidate",
        )
    })
})
