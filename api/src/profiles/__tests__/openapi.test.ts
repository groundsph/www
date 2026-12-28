import { describe, expect, test } from "bun:test"

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

const { createApp } = await import("../../app")
const { buildOpenApiDocument } = await import("../../openapi")

describe("public profile OpenAPI contract", () => {
    test("the users routes are documented as public_session with response schemas", () => {
        const document = buildOpenApiDocument(createApp())
        const paths = [
            "/v1/users/{username}",
            "/v1/users/{username}/reviews",
            "/v1/users/{username}/collections",
            "/v1/users/{username}/crawls",
            "/v1/users/{username}/visits",
            "/v1/users/{username}/badges",
            "/v1/users/{username}/contributions",
            "/v1/users/{username}/followers",
            "/v1/users/{username}/following",
            "/v1/users/{username}/follow-counts",
            "/v1/users/{username}/profile-data",
        ]
        for (const pathKey of paths) {
            const operation = document.paths[pathKey]?.get as
                | Record<string, unknown>
                | undefined
            expect(operation, pathKey).toBeDefined()
            expect(operation?.["x-auth-requirement"], pathKey).toBe("public_session")
            expect(operation?.security, pathKey).toEqual([])
            const responses = operation?.responses as Record<string, unknown>
            expect(responses?.["200"], pathKey).toBeDefined()
            expect(responses?.["401"], pathKey).toBeUndefined()
            expect(responses?.["403"], pathKey).toBeUndefined()
        }
    })
})
