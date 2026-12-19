import { describe, expect, test } from "bun:test"
import { t } from "elysia"
import { createApp } from "../app"
import { ApiError } from "../contract/errors"

type ErrorEnvelope = {
    error: {
        code: string
        message: string
        details: Record<string, unknown>
        retryable: boolean
    }
    request_id: string
    server_time: string
}

function expectEnvelope(
    response: Response,
    body: unknown,
    expectedStatus: number,
    expectedCode: string,
): ErrorEnvelope {
    expect(response.status).toBe(expectedStatus)

    const envelope = body as ErrorEnvelope
    expect(Object.keys(envelope).sort()).toEqual(["error", "request_id", "server_time"])
    expect(Object.keys(envelope.error).sort()).toEqual(["code", "details", "message", "retryable"])

    expect(envelope.error.code).toBe(expectedCode)
    expect(typeof envelope.error.message).toBe("string")
    expect(envelope.error.message.length).toBeGreaterThan(0)
    expect(envelope.error.details).toBeTypeOf("object")
    expect(envelope.error.details).not.toBeNull()
    expect(Array.isArray(envelope.error.details)).toBe(false)
    expect(typeof envelope.error.retryable).toBe("boolean")

    expect(typeof envelope.request_id).toBe("string")
    expect(envelope.request_id.length).toBeGreaterThan(0)
    expect(Number.isNaN(Date.parse(envelope.server_time))).toBe(false)

    expect(response.headers.get("content-type")).toContain("application/json")
    expect(response.headers.get("x-request-id")).toBe(envelope.request_id)
    expect(response.headers.get("x-server-time")).toBe(envelope.server_time)

    // The status class follows the code: client errors are 4xx, server faults 5xx.
    expect(Math.floor(response.status / 100)).toBe(Math.floor(expectedStatus / 100))

    return envelope
}

function buildErrorApp() {
    const app = createApp({ maxBodyBytes: 64 })

    app.post("/test/validation", ({ body }) => ({ body }), {
        body: t.Object({ name: t.String() }),
        auth: "public",
    })
    app.get("/test/not-found", () => {
        throw new ApiError("not_found")
    }, { auth: "public" })
    app.get("/test/forbidden", () => {
        throw new ApiError("forbidden")
    }, { auth: "public" })
    app.get("/test/unauthenticated", () => {
        throw new ApiError("unauthenticated")
    }, { auth: "public" })
    app.get("/test/rate-limited", () => {
        throw new ApiError("rate_limited", { retryAfterSeconds: 30 })
    }, { auth: "public" })
    app.post("/test/echo", ({ body }) => ({ body }), { auth: "public" })
    app.get("/test/unhandled", () => {
        throw new Error("INTERNAL_SECRET_SHOULD_NOT_LEAK")
    }, { auth: "public" })
    return app
}

describe("request and response contract", () => {
    test("validation error carries the uniform envelope", async () => {
        const app = buildErrorApp()
        const response = await app.handle(
            new Request("http://localhost/test/validation", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ name: 42 }),
            }),
        )
        const body = await response.json()
        const envelope = expectEnvelope(response, body, 422, "validation_failed")
        expect(envelope.error.retryable).toBe(false)
        expect(Array.isArray(envelope.error.details.issues)).toBe(true)
    })

    test("malformed JSON carries a client error envelope", async () => {
        const app = buildErrorApp()
        app.post("/test/json", ({ body }) => ({ body }), {
            body: t.Object({ value: t.String() }),
            auth: "public",
        })
        const response = await app.handle(
            new Request("http://localhost/test/json", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: "{not-json",
            }),
        )
        const body = await response.json()
        expectEnvelope(response, body, 400, "malformed_request")
    })

    test("framework-generated not-found carries the envelope", async () => {
        const app = buildErrorApp()
        const response = await app.handle(new Request("http://localhost/no-such-route"))
        const body = await response.json()
        expectEnvelope(response, body, 404, "not_found")
    })

    test("explicit not-found carries the envelope", async () => {
        const app = buildErrorApp()
        const response = await app.handle(new Request("http://localhost/test/not-found"))
        const body = await response.json()
        expectEnvelope(response, body, 404, "not_found")
    })

    test("forbidden carries the envelope", async () => {
        const app = buildErrorApp()
        const response = await app.handle(new Request("http://localhost/test/forbidden"))
        const body = await response.json()
        expectEnvelope(response, body, 403, "forbidden")
    })

    test("unauthenticated carries the envelope", async () => {
        const app = buildErrorApp()
        const response = await app.handle(new Request("http://localhost/test/unauthenticated"))
        const body = await response.json()
        expectEnvelope(response, body, 401, "unauthenticated")
    })

    test("rate-limited carries the envelope and Retry-After", async () => {
        const app = buildErrorApp()
        const response = await app.handle(new Request("http://localhost/test/rate-limited"))
        const body = await response.json()
        const envelope = expectEnvelope(response, body, 429, "rate_limited")
        expect(envelope.error.retryable).toBe(true)
        expect(response.headers.get("retry-after")).toBe("30")
    })

    test("payload-too-large carries the envelope", async () => {
        const app = buildErrorApp()
        const response = await app.handle(
            new Request("http://localhost/test/echo", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ value: "x".repeat(200) }),
            }),
        )
        const body = await response.json()
        expectEnvelope(response, body, 413, "payload_too_large")
    })

    test("unhandled error carries the envelope", async () => {
        const app = buildErrorApp()
        const response = await app.handle(new Request("http://localhost/test/unhandled"))
        const body = await response.json()
        expectEnvelope(response, body, 500, "internal_error")
    })

    test("an unhandled error in production leaks no internal message or stack", async () => {
        const previousNodeEnv = process.env.NODE_ENV
        process.env.NODE_ENV = "production"
        try {
            const app = createApp()
            app.get("/test/secret-boom", () => {
                const error = new Error("DB_PASSWORD_IS_HUNTER2")
                error.stack = "Error: DB_PASSWORD_IS_HUNTER2\n at secret-file.ts:42:7"
                throw error
            }, { auth: "public" })

            const response = await app.handle(new Request("http://localhost/test/secret-boom"))
            const raw = await response.text()
            const envelope = expectEnvelope(response, JSON.parse(raw), 500, "internal_error")

            expect(raw).not.toContain("DB_PASSWORD_IS_HUNTER2")
            expect(raw).not.toContain("secret-file.ts")
            expect(raw).not.toContain("Error:")
            expect(raw).not.toContain("stack")
            expect(envelope.error.message).not.toContain("DB_PASSWORD_IS_HUNTER2")
        } finally {
            if (previousNodeEnv === undefined) delete process.env.NODE_ENV
            else process.env.NODE_ENV = previousNodeEnv
        }
    })

    test("a response that violates its declared schema is a server fault, not a client error", async () => {
        const app = createApp()
        app.get("/test/bad-response", () => ({ count: "definitely-not-a-number" as unknown as number }), {
            response: t.Object({ count: t.Number() }),
            auth: "public",
        })

        const response = await app.handle(new Request("http://localhost/test/bad-response"))
        const body = await response.json()
        const envelope = expectEnvelope(response, body, 500, "response_schema_violation")
        expect(response.status).not.toBe(422)
        expect(envelope.error.retryable).toBe(false)
    })

    test("the published code list is served and contains every emitted code", async () => {
        const app = buildErrorApp()
        const listResponse = await app.handle(new Request("http://localhost/v1/errors"))
        expect(listResponse.status).toBe(200)
        expect(listResponse.headers.get("x-request-id")).toBeTruthy()
        expect(listResponse.headers.get("x-server-time")).toBeTruthy()

        const listBody = (await listResponse.json()) as {
            errors: Array<{ code: string; status: number; retryable: boolean; message: string }>
        }
        expect(Array.isArray(listBody.errors)).toBe(true)
        const codes = listBody.errors.map((entry) => entry.code)
        expect(new Set(codes).size).toBe(codes.length)
        for (const entry of listBody.errors) {
            expect(typeof entry.status).toBe("number")
            expect(typeof entry.retryable).toBe("boolean")
            expect(typeof entry.message).toBe("string")
            expect(entry.message.length).toBeGreaterThan(0)
        }

        const emitted: Array<[Request, number, string]> = [
            [
                new Request("http://localhost/test/validation", {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({ name: 42 }),
                }),
                422,
                "validation_failed",
            ],
            [new Request("http://localhost/missing"), 404, "not_found"],
            [new Request("http://localhost/test/not-found"), 404, "not_found"],
            [new Request("http://localhost/test/forbidden"), 403, "forbidden"],
            [new Request("http://localhost/test/unauthenticated"), 401, "unauthenticated"],
            [new Request("http://localhost/test/rate-limited"), 429, "rate_limited"],
            [
                new Request("http://localhost/test/echo", {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({ value: "x".repeat(200) }),
                }),
                413,
                "payload_too_large",
            ],
            [new Request("http://localhost/test/unhandled"), 500, "internal_error"],
        ]

        for (const [request, status, code] of emitted) {
            const response = await app.handle(request)
            const body = await response.json()
            expectEnvelope(response, body, status, code)
            expect(codes).toContain(code)
        }

        const schemaViolationApp = createApp()
        schemaViolationApp.get("/test/bad-response", () => ({ count: "nope" as unknown as number }), {
            response: t.Object({ count: t.Number() }),
            auth: "public",
        })
        const schemaResponse = await schemaViolationApp.handle(
            new Request("http://localhost/test/bad-response"),
        )
        const schemaBody = await schemaResponse.json()
        expectEnvelope(schemaResponse, schemaBody, 500, "response_schema_violation")
        expect(codes).toContain("response_schema_violation")
    })

    test("successful responses also carry the request id and server time headers", async () => {
        const app = createApp()
        const response = await app.handle(new Request("http://localhost/healthz"))
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ status: "ok" })
        expect(response.headers.get("x-request-id")).toBeTruthy()
        expect(Number.isNaN(Date.parse(response.headers.get("x-server-time") ?? ""))).toBe(false)
    })

    test("a numeric path parameter is routed without a server error", async () => {
        const app = createApp()
        app.get("/v1/smoke/:id", ({ params }) => ({ id: params.id }), { auth: "public" })
        app.get("/v1/numeric/:id", ({ params }) => ({ id: params.id, kind: typeof params.id }), {
            params: t.Object({ id: t.Numeric() }),
            auth: "public",
        })

        const smoke = await app.handle(new Request("http://localhost/v1/smoke/12345"))
        expect(smoke.status).toBe(200)
        expect(await smoke.json()).toEqual({ id: "12345" })

        const numeric = await app.handle(new Request("http://localhost/v1/numeric/42"))
        expect(numeric.status).toBe(200)
        expect(await numeric.json()).toEqual({ id: 42, kind: "number" })
    })
})
