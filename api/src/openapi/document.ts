import { ERROR_CODE_DEFINITIONS } from "../contract/error-codes"
import { API_VERSION } from "../platform/version"
import {
    convertResponseSchemas,
    errorEnvelopeSchema,
    toDeclaredRequestBody,
    toParameters,
    toRequestBodyFromSchema,
    type JsonSchema,
    type ParameterLocation,
    type ParameterObject,
    type RequestBodyObject,
} from "./schema"

export const OPENAPI_VERSION = "3.1.0"
export const AUTH_REQUIREMENT_EXTENSION = "x-auth-requirement"
export const REQUEST_BODY_EXTENSION = "x-request-body"
export const API_TITLE = "GroundsPH API"
export const DEFAULT_SERVER_URL = "https://api.grounds.ph"

const ERROR_ENVELOPE_REF = "#/components/schemas/ErrorEnvelope"

const HTTP_METHODS = new Set([
    "get",
    "post",
    "put",
    "patch",
    "delete",
    "options",
    "head",
    "trace",
])

const STATUS_DESCRIPTIONS: Record<string, string> = {
    "200": "OK",
    "201": "Created",
    "202": "Accepted",
    "204": "No Content",
    "206": "Partial Content",
    "301": "Moved Permanently",
    "302": "Found",
    "304": "Not Modified",
}

interface RouteHooks {
    body?: unknown
    query?: unknown
    params?: unknown
    headers?: unknown
    response?: unknown
    detail?: Record<string, unknown>
}

export interface OpenApiRouteRecord {
    method: string
    path: string
    hooks?: RouteHooks
}

export interface OpenApiSource {
    routes: readonly OpenApiRouteRecord[]
}

export interface OpenApiDocument {
    openapi: string
    info: {
        title: string
        version: string
        description?: string
        [key: string]: unknown
    }
    servers?: Array<{ url: string; description?: string }>
    tags?: Array<{ name: string; description?: string }>
    paths: Record<string, Record<string, any>>
    components?: Record<string, any>
    [key: string]: unknown
}

export interface BuildOpenApiOptions {
    apiBase?: string
}

function toOpenApiPath(routePath: string): string {
    return routePath
        .split("/")
        .map((segment) => {
            if (segment.startsWith(":") && segment.length > 1) {
                return `{${segment.slice(1)}}`
            }
            if (segment === "*") return "{wildcard}"
            return segment
        })
        .join("/")
}

function pathParameterNames(routePath: string): string[] {
    return routePath
        .split("/")
        .filter((segment) => segment.startsWith(":") && segment.length > 1)
        .map((segment) => segment.slice(1))
}

function defaultTag(routePath: string): string {
    const segments = routePath.split("/").filter(Boolean)
    if (routePath === "/healthz" || routePath === "/readyz") return "platform"
    if (segments[0] === API_VERSION) return segments[1] ?? "platform"
    return segments[0] ?? "platform"
}

function capitalize(value: string): string {
    if (!value) return value
    return value[0]!.toUpperCase() + value.slice(1)
}

function operationIdFor(
    method: string,
    routePath: string,
    detail: Record<string, unknown>,
): string {
    if (typeof detail.operationId === "string" && detail.operationId.length > 0) {
        return detail.operationId
    }
    const parts = routePath
        .split("/")
        .filter(Boolean)
        .map((segment) => {
            if (segment.startsWith(":") && segment.length > 1) {
                return `by_${segment.slice(1)}`
            }
            return segment.replace(/[^A-Za-z0-9]+/g, "_")
        })
        .filter(Boolean)
        .map(capitalize)
    return `${method.toLowerCase()}${parts.join("") || "Root"}`
}

function normalizedAuthRequirement(detail: Record<string, unknown>): string {
    const declared = detail[AUTH_REQUIREMENT_EXTENSION]
    if (typeof declared === "string" && declared.length > 0) return declared
    return "session"
}

function isPublicAuthRequirement(requirement: string): boolean {
    return requirement === "public" || requirement === "public_session"
}

function errorResponse(description: string) {
    return {
        description,
        content: {
            "application/json": {
                schema: { $ref: ERROR_ENVELOPE_REF },
            },
        },
    }
}

function errorDescription(code: keyof typeof ERROR_CODE_DEFINITIONS): string {
    const definition = ERROR_CODE_DEFINITIONS[code]
    return `${code} — ${definition.message}`
}

function declaredResponse(
    status: string,
    schema: JsonSchema,
): Record<string, unknown> {
    const description =
        STATUS_DESCRIPTIONS[status] ??
        (status === "default" ? "Error" : `Response ${status}`)
    const response: Record<string, unknown> = { description }
    if (schema !== undefined) {
        response.content = {
            "application/json": { schema },
        }
    }
    return response
}

function buildResponses(
    route: OpenApiRouteRecord,
    detail: Record<string, unknown>,
    authRequirement: string,
    requestBody: RequestBodyObject | undefined,
    parameters: ParameterObject[],
): Record<string, unknown> {
    const declared = convertResponseSchemas(route.hooks?.response)
    const declaredStatuses = Object.keys(declared)
    if (declaredStatuses.length === 0) {
        throw new Error(
            `Route ${route.method} ${route.path} is missing a response schema.`,
        )
    }

    const responses: Record<string, unknown> = {}
    for (const [status, schema] of Object.entries(declared)) {
        responses[status] = declaredResponse(status, schema)
    }

    const hasPathParameters = parameters.some((parameter) => parameter.in === "path")
    const hasRequestSchema = parameters.length > 0 || requestBody !== undefined
    const isVersioned = route.path.startsWith(`/${API_VERSION}/`)

    const add = (status: string, description: string) => {
        if (responses[status] === undefined) {
            responses[status] = errorResponse(description)
        }
    }

    if (requestBody !== undefined) {
        add("400", errorDescription("malformed_request"))
        add("413", errorDescription("payload_too_large"))
    }
    if (!isPublicAuthRequirement(authRequirement)) {
        add("401", errorDescription("unauthenticated"))
        add("403", errorDescription("forbidden"))
    }
    if (hasPathParameters) {
        add("404", errorDescription("not_found"))
    }
    if (hasRequestSchema) {
        add("422", errorDescription("validation_failed"))
    }
    if (isVersioned) {
        add("426", errorDescription("app_version_unsupported"))
        add(
            "429",
            `${errorDescription("rate_limited")} / ${errorDescription("quota_exhausted")}`,
        )
    }
    add(
        "500",
        `${errorDescription("internal_error")} / ${errorDescription("response_schema_violation")}`,
    )
    add("default", "Uniform error envelope for framework-generated or unexpected errors.")

    const sorted: Record<string, unknown> = {}
    for (const key of Object.keys(responses).sort()) {
        sorted[key] = responses[key]
    }
    return sorted
}

function applyDetailMetadata(
    detail: Record<string, unknown>,
    operation: Record<string, unknown>,
): void {
    if (typeof detail.summary === "string") operation.summary = detail.summary
    if (typeof detail.description === "string") {
        operation.description = detail.description
    }
    if (detail.deprecated === true) operation.deprecated = true

    const deprecation = detail["x-grounds-deprecated"]
    if (deprecation && typeof deprecation === "object") {
        operation.deprecated = true
        operation["x-grounds-deprecated"] = deprecation
        if (operation.description === undefined) {
            const record = deprecation as Record<string, unknown>
            const replacement =
                typeof record.replacement === "string"
                    ? ` Use ${record.replacement} instead.`
                    : ""
            const sunset =
                typeof record.sunset_at === "string"
                    ? ` Sunset: ${record.sunset_at}.`
                    : ""
            operation.description = `Deprecated.${replacement}${sunset}`.trim()
        }
    }
}

function buildOperation(
    route: OpenApiRouteRecord,
    apiBase: string,
): Record<string, unknown> {
    const detail = route.hooks?.detail ?? {}
    const hooks = route.hooks ?? {}
    const authRequirement = normalizedAuthRequirement(detail)

    const parameters: ParameterObject[] = [
        ...toParameters(hooks.params, "path"),
        ...toParameters(hooks.query, "query"),
        ...toParameters(hooks.headers, "header"),
    ]

    const pathParameterSet = new Set(
        parameters
            .filter((parameter) => parameter.in === "path")
            .map((parameter) => parameter.name),
    )
    for (const name of pathParameterNames(route.path)) {
        if (pathParameterSet.has(name)) continue
        pathParameterSet.add(name)
        parameters.push({
            name,
            in: "path",
            required: true,
            schema: { type: "string" },
        })
    }

    let requestBody: RequestBodyObject | undefined
    if (hooks.body !== undefined) {
        requestBody = toRequestBodyFromSchema(hooks.body)
    } else if (detail[REQUEST_BODY_EXTENSION] !== undefined) {
        requestBody = toDeclaredRequestBody(detail[REQUEST_BODY_EXTENSION])
    }

    const operation: Record<string, unknown> = {
        operationId: operationIdFor(route.method, route.path, detail),
        tags:
            Array.isArray(detail.tags) && detail.tags.length > 0
                ? [...detail.tags]
                : [defaultTag(route.path)],
    }

    applyDetailMetadata(detail, operation)
    operation[AUTH_REQUIREMENT_EXTENSION] = authRequirement

    if (!isPublicAuthRequirement(authRequirement)) {
        operation.security = [{ cookieAuth: [] }, { bearerAuth: [] }]
    } else {
        operation.security = []
    }

    if (parameters.length > 0) operation.parameters = parameters
    if (requestBody !== undefined) operation.requestBody = requestBody
    operation.responses = buildResponses(
        route,
        detail,
        authRequirement,
        requestBody,
        parameters,
    )

    // apiBase is kept in the signature so callers can build path-level server
    // overrides later without changing the document shape.
    void apiBase
    return operation
}

export function buildOpenApiDocument(
    source: OpenApiSource,
    options: BuildOpenApiOptions = {},
): OpenApiDocument {
    const apiBase = options.apiBase ?? DEFAULT_SERVER_URL
    const pathItems: Record<string, Record<string, unknown>> = {}
    const usedTags = new Set<string>()

    for (const route of source.routes) {
        const detail = route.hooks?.detail ?? {}
        if (detail.hide === true) continue

        const method = route.method.toLowerCase()
        if (!HTTP_METHODS.has(method)) {
            throw new Error(
                `Route ${route.method} ${route.path} uses an unsupported HTTP method for OpenAPI.`,
            )
        }

        const openApiPath = toOpenApiPath(route.path)
        const operation = buildOperation(route, apiBase)
        for (const tag of operation.tags as string[]) usedTags.add(tag)

        const pathItem = pathItems[openApiPath] ?? {}
        if (pathItem[method] !== undefined) {
            throw new Error(
                `Duplicate OpenAPI operation for ${route.method} ${openApiPath}.`,
            )
        }
        pathItem[method] = operation
        pathItems[openApiPath] = pathItem
    }

    const sortedPaths: Record<string, Record<string, unknown>> = {}
    for (const pathKey of Object.keys(pathItems).sort()) {
        const item = pathItems[pathKey]!
        const sortedItem: Record<string, unknown> = {}
        for (const method of Object.keys(item).sort()) {
            sortedItem[method] = item[method]
        }
        sortedPaths[pathKey] = sortedItem
    }

    return {
        openapi: OPENAPI_VERSION,
        info: {
            title: API_TITLE,
            version: API_VERSION,
            description:
                "The GroundsPH API contract. The surface is additive within /v1; a removed or retyped field requires a new major version.",
        },
        servers: [
            {
                url: apiBase,
                description: "GroundsPH API",
            },
        ],
        tags: [...usedTags].sort().map((name) => ({ name })),
        paths: sortedPaths,
        components: {
            schemas: {
                ErrorEnvelope: errorEnvelopeSchema(),
            },
            securitySchemes: {
                cookieAuth: {
                    type: "apiKey",
                    in: "cookie",
                    name: "better-auth.session_token",
                    description:
                        "Session cookie issued by Better Auth. Used by browser clients.",
                },
                bearerAuth: {
                    type: "http",
                    scheme: "bearer",
                    description:
                        "OAuth access token issued to native clients through Better Auth's provider.",
                },
            },
        },
    }
}

export function serializeOpenApiDocument(document: OpenApiDocument): string {
    return `${JSON.stringify(document, null, 2)}\n`
}
