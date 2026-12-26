import { describe, expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { t } from "elysia"
import { createApp } from "../../app"
import {
    OPENAPI_VERSION,
    buildOpenApiDocument,
    serializeOpenApiDocument,
    type OpenApiDocument,
} from "../index"

interface RouteLike {
    method: string
    path: string
    hooks?: {
        body?: unknown
        query?: unknown
        params?: unknown
        headers?: unknown
        response?: unknown
        detail?: Record<string, unknown>
    }
}

interface ParameterLike {
    name: string
    in: string
    required?: boolean
    schema?: Record<string, unknown>
}

interface OperationLike {
    operationId?: string
    tags?: string[]
    parameters?: ParameterLike[]
    requestBody?: {
        required?: boolean
        content?: Record<string, { schema?: Record<string, unknown> }>
    }
    responses: Record<
        string,
        {
            description?: string
            content?: Record<string, { schema?: Record<string, unknown> }>
        }
    >
    [key: string]: unknown
}

interface DocumentLike extends OpenApiDocument {
    paths: Record<string, Record<string, OperationLike>>
    components?: {
        schemas?: Record<string, Record<string, unknown>>
        securitySchemes?: Record<string, unknown>
    }
}

function operationFor(
    document: DocumentLike,
    method: string,
    routePath: string,
): OperationLike | undefined {
    const openApiPath = routePath.replace(/:([A-Za-z0-9_]+)/g, "{$1}")
    return document.paths[openApiPath]?.[method.toLowerCase()]
}

function schemaProperties(schema: unknown): Record<string, unknown> {
    if (!schema || typeof schema !== "object") return {}
    const properties = (schema as { properties?: unknown }).properties
    if (!properties || typeof properties !== "object") return {}
    return properties as Record<string, unknown>
}

function makeProfile(role: "user" | "moderator" | "admin", id: string) {
    return {
        id,
        username: `${id}-user`,
        role,
        isPrivate: false,
        profileCompleted: true,
        moderatorRegions: [],
    }
}

function makeIdentity() {
    const users = new Map([
        ["plain", makeProfile("user", "plain")],
        ["mod", makeProfile("moderator", "mod")],
        ["admin", makeProfile("admin", "admin")],
    ])
    return {
        resolveSession: async (request: Request) => {
            const cookie = request.headers.get("cookie") ?? ""
            const match = cookie.match(
                /(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=([^;]+)/,
            )
            if (!match) return null
            const userId = match[1]
            if (!userId || !users.has(userId)) return null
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
        loadProfile: async (userId: string) => users.get(userId) ?? null,
    }
}

function cookieFor(userId: string): string {
    return `better-auth.session_token=${userId}`
}

describe("OpenAPI document", () => {
    test("is emitted as OpenAPI 3.1", () => {
        const document = buildOpenApiDocument(createApp()) as DocumentLike
        expect(OPENAPI_VERSION).toBe("3.1.0")
        expect(document.openapi).toBe("3.1.0")
        expect(document.info.title).toBe("GroundsPH API")
        expect(document.info.version).toBe("v1")
        expect(Array.isArray(document.servers)).toBe(true)
    })

    test("every registered route appears with its request, response and error schemas", () => {
        const app = createApp()
        const document = buildOpenApiDocument(app) as DocumentLike
        const routes = (app.routes as unknown as RouteLike[]).filter(
            (route) => route.hooks?.detail?.hide !== true,
        )
        expect(routes.length).toBeGreaterThan(0)

        for (const route of routes) {
            const operation = operationFor(document, route.method, route.path)
            expect(operation, `${route.method} ${route.path}`).toBeDefined()
            if (!operation) continue

            expect(operation.operationId, `${route.method} ${route.path}`).toBeTruthy()
            expect(Array.isArray(operation.tags)).toBe(true)

            const successStatuses = Object.keys(operation.responses).filter(
                (status) => /^[23]\d\d$/.test(status),
            )
            expect(
                successStatuses.length,
                `${route.method} ${route.path} success response`,
            ).toBeGreaterThan(0)
            for (const status of successStatuses) {
                expect(
                    operation.responses[status]?.content?.["application/json"]?.schema,
                    `${route.method} ${route.path} ${status} schema`,
                ).toBeDefined()
            }

            const defaultResponse = operation.responses.default
            expect(
                defaultResponse?.content?.["application/json"]?.schema,
                `${route.method} ${route.path} default error schema`,
            ).toEqual({ $ref: "#/components/schemas/ErrorEnvelope" })
            for (const status of [
                "400",
                "401",
                "403",
                "404",
                "413",
                "422",
                "426",
                "429",
                "500",
            ]) {
                const response = operation.responses[status]
                if (response === undefined) continue
                expect(
                    response.content?.["application/json"]?.schema,
                    `${route.method} ${route.path} ${status} error schema`,
                ).toEqual({ $ref: "#/components/schemas/ErrorEnvelope" })
            }

            const params = route.hooks?.params
            for (const name of Object.keys(schemaProperties(params))) {
                expect(
                    operation.parameters,
                    `${route.method} ${route.path} path parameter ${name}`,
                ).toContainEqual(
                    expect.objectContaining({ name, in: "path", required: true }),
                )
            }

            const query = route.hooks?.query
            for (const name of Object.keys(schemaProperties(query))) {
                expect(
                    operation.parameters,
                    `${route.method} ${route.path} query parameter ${name}`,
                ).toContainEqual(
                    expect.objectContaining({ name, in: "query" }),
                )
            }

            if (route.hooks?.body !== undefined) {
                expect(
                    operation.requestBody?.content?.["application/json"]?.schema,
                    `${route.method} ${route.path} JSON request body`,
                ).toBeDefined()
            } else {
                const declared = route.hooks?.detail?.["x-request-body"] as
                    | { contentType?: string }
                    | undefined
                if (declared?.contentType) {
                    expect(
                        operation.requestBody?.content?.[declared.contentType]?.schema,
                        `${route.method} ${route.path} ${declared.contentType} request body`,
                    ).toBeDefined()
                }
            }
        }

        expect(document.components?.schemas?.ErrorEnvelope).toBeDefined()
        expect(document.components?.schemas?.ErrorEnvelope?.required).toEqual(
            expect.arrayContaining(["error", "request_id", "server_time"]),
        )
        expect(Object.keys(document.paths).some((route) => route.startsWith("/v1/auth"))).toBe(
            false,
        )
    })

    test("cafe list and count document open_now and as_of", () => {
        const document = buildOpenApiDocument(createApp()) as DocumentLike
        for (const routePath of ["/v1/cafes", "/v1/cafes/count"]) {
            const operation = operationFor(document, "GET", routePath)
            expect(operation, routePath).toBeDefined()
            const queryNames = (operation?.parameters ?? [])
                .filter((parameter) => parameter.in === "query")
                .map((parameter) => parameter.name)
            expect(queryNames, routePath).toContain("open_now")
            expect(queryNames, routePath).toContain("as_of")
            const responseSchema =
                operation?.responses["200"]?.content?.["application/json"]
                    ?.schema
            expect(
                schemaProperties(responseSchema),
                `${routePath} response`,
            ).toHaveProperty("as_of")
        }
    })

    test("the direct multipart upload declares its request body", () => {
        const document = buildOpenApiDocument(createApp()) as DocumentLike
        const operation = document.paths["/v1/media/uploads/direct"]?.post
        expect(operation).toBeDefined()
        const schema =
            operation?.requestBody?.content?.["multipart/form-data"]?.schema as
                | { properties?: Record<string, unknown>; required?: string[] }
                | undefined
        expect(schema?.properties?.file).toBeDefined()
        expect(schema?.required).toContain("file")
    })

    test("a query parameter with a default is emitted as optional", () => {
        const app = createApp()
        app.get(
            "/v1/openapi-test/query",
            () => ({ items: [] as string[] }),
            {
                query: t.Object({
                    limit: t.Numeric({ default: 20 }),
                    sort: t.Optional(t.String({ default: "newest" })),
                    q: t.String(),
                }),
                response: {
                    200: t.Object({ items: t.Array(t.String()) }),
                },
                auth: "public",
                detail: {
                    tags: ["test"],
                    summary: "Query defaults test",
                },
            },
        )

        const document = buildOpenApiDocument(app) as DocumentLike
        const parameters = document.paths["/v1/openapi-test/query"]?.get?.parameters ?? []
        const limit = parameters.find((parameter) => parameter.name === "limit")
        const sort = parameters.find((parameter) => parameter.name === "sort")
        const q = parameters.find((parameter) => parameter.name === "q")

        expect(limit?.in).toBe("query")
        expect(limit?.required).toBe(false)
        expect(limit?.schema?.default).toBe(20)
        expect(sort?.required).toBe(false)
        expect(q?.required).toBe(true)
    })

    test("a route without a declared response schema fails generation", () => {
        const app = createApp()
        app.get("/v1/openapi-test/undeclared", () => ({ ok: true }), {
            auth: "public",
        })

        expect(() => buildOpenApiDocument(app)).toThrow(/response schema/i)
    })

    test("the documentation endpoint is not publicly reachable", async () => {
        const app = createApp({ identity: makeIdentity() })
        const url = "http://localhost/v1/platform/openapi.json"

        const anonymous = await app.handle(new Request(url))
        expect(anonymous.status).toBe(401)
        expect(
            ((await anonymous.json()) as { error: { code: string } }).error.code,
        ).toBe("unauthenticated")

        const plain = await app.handle(
            new Request(url, {
                headers: { cookie: cookieFor("plain") },
            }),
        )
        expect(plain.status).toBe(403)
        expect(
            ((await plain.json()) as { error: { code: string } }).error.code,
        ).toBe("forbidden")

        const moderator = await app.handle(
            new Request(url, {
                headers: { cookie: cookieFor("mod") },
            }),
        )
        expect(moderator.status).toBe(403)

        const admin = await app.handle(
            new Request(url, {
                headers: { cookie: cookieFor("admin") },
            }),
        )
        expect(admin.status).toBe(200)
        expect(admin.headers.get("content-type")).toContain("application/json")
        expect(admin.headers.get("cache-control")).toContain("private")
        expect(admin.headers.get("cache-control")).toContain("no-store")

        const document = (await admin.json()) as DocumentLike
        expect(document.openapi).toBe("3.1.0")
        expect(document.paths["/v1/platform/openapi.json"]?.get).toBeDefined()
        expect(
            document.paths["/v1/platform/openapi.json"]?.get?.["x-auth-requirement"],
        ).toBe("role:admin")
    })

    test("the committed document matches the generated output", async () => {
        const committedPath = path.resolve(import.meta.dir, "../../../openapi.json")
        const committed = await readFile(committedPath, "utf8")
        const generated = serializeOpenApiDocument(buildOpenApiDocument(createApp()))
        expect(committed).toBe(generated)
    })
})
