import { ERROR_CODE_DEFINITIONS } from "../contract/error-codes"

export type JsonSchema = Record<string, unknown>

export type ParameterLocation = "path" | "query" | "header" | "cookie"

export interface ParameterObject {
    name: string
    in: ParameterLocation
    required: boolean
    description?: string
    schema: JsonSchema
}

export interface RequestBodyObject {
    required?: boolean
    content: Record<string, { schema: JsonSchema }>
}

export interface DeclaredRequestBody {
    contentType: string
    required?: boolean
    schema: unknown
}

function cloneJsonValue(value: unknown): unknown {
    if (value === null) return null
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
        return value
    }
    if (Array.isArray(value)) {
        return value.map((item) => {
            const cloned = cloneJsonValue(item)
            return cloned === undefined ? null : cloned
        })
    }
    if (typeof value === "object") {
        const result: Record<string, unknown> = {}
        for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
            if (item === undefined || typeof item === "function" || typeof item === "symbol") {
                continue
            }
            const cloned = cloneJsonValue(item)
            if (cloned !== undefined) result[key] = cloned
        }
        return result
    }
    return value
}

const SCHEMA_MAP_KEYS = new Set([
    "properties",
    "patternProperties",
    "$defs",
    "definitions",
])

const SCHEMA_ARRAY_KEYS = new Set(["anyOf", "oneOf", "allOf", "prefixItems"])

/**
 * Convert an Elysia/TypeBox schema into an OpenAPI 3.1 (JSON Schema 2020-12)
 * compatible schema object. Symbols and functions carried by TypeBox are
 * dropped; nullable is expressed as a JSON Schema type union.
 */
export function convertSchema(input: unknown): JsonSchema {
    if (!input || typeof input !== "object") return {}
    if (Array.isArray(input)) return {}
    const source = input as Record<string, unknown>
    const target: JsonSchema = {}

    for (const [key, value] of Object.entries(source)) {
        if (value === undefined || typeof value === "function" || typeof value === "symbol") {
            continue
        }

        if (key === "nullable") continue
        if (SCHEMA_MAP_KEYS.has(key) && value && typeof value === "object" && !Array.isArray(value)) {
            const mapped: Record<string, unknown> = {}
            for (const [name, child] of Object.entries(value as Record<string, unknown>)) {
                mapped[name] = convertSchema(child)
            }
            target[key] = mapped
            continue
        }
        if (SCHEMA_ARRAY_KEYS.has(key) && Array.isArray(value)) {
            target[key] = value.map((child) => convertSchema(child))
            continue
        }
        if (key === "items") {
            target.items = Array.isArray(value)
                ? value.map((child) => convertSchema(child))
                : convertSchema(value)
            continue
        }
        if (key === "additionalProperties") {
            target.additionalProperties =
                typeof value === "boolean" ? value : convertSchema(value)
            continue
        }
        if (key === "not") {
            target.not = convertSchema(value)
            continue
        }

        target[key] = cloneJsonValue(value)
    }

    if (source.nullable === true && typeof target.type === "string") {
        if (!Array.isArray(target.anyOf) && !Array.isArray(target.oneOf)) {
            target.type = [target.type, "null"]
        }
    }
    if (source.nullable === false) delete target.nullable

    return target
}

export function isOptionalSchema(input: unknown): boolean {
    if (!input || typeof input !== "object") return false
    for (const symbol of Object.getOwnPropertySymbols(input)) {
        if (String(symbol).includes("TypeBox.Optional")) {
            const marker = (input as Record<symbol, unknown>)[symbol]
            if (marker === "Optional") return true
        }
    }
    return false
}

export function schemaProperties(input: unknown): Record<string, JsonSchema> {
    const schema = convertSchema(input)
    const properties = schema.properties
    if (!properties || typeof properties !== "object") return {}
    return properties as Record<string, JsonSchema>
}

function canonicalHeaderName(name: string): string {
    return name
        .split("-")
        .map((part) =>
            part.length > 0 ? part[0]!.toUpperCase() + part.slice(1) : part,
        )
        .join("-")
}

export function toParameters(
    raw: unknown,
    location: ParameterLocation,
): ParameterObject[] {
    if (!raw || typeof raw !== "object") return []
    const schema = convertSchema(raw)
    const properties = schemaProperties(raw)
    const requiredNames = new Set(
        Array.isArray(schema.required)
            ? schema.required.filter((name): name is string => typeof name === "string")
            : [],
    )

    return Object.entries(properties).map(([name, property]) => {
        const parameterName =
            location === "header" ? canonicalHeaderName(name) : name
        const paramSchema: JsonSchema = { ...property }
        const description =
            typeof paramSchema.description === "string"
                ? paramSchema.description
                : undefined
        const hasDefault = paramSchema.default !== undefined
        const required =
            location === "path"
                ? true
                : location === "query" && hasDefault
                  ? false
                  : requiredNames.has(name)
        const parameter: ParameterObject = {
            name: parameterName,
            in: location,
            required,
            schema: paramSchema,
        }
        if (description !== undefined) parameter.description = description
        return parameter
    })
}

export function toRequestBodyFromSchema(raw: unknown): RequestBodyObject {
    return {
        required: !isOptionalSchema(raw),
        content: {
            "application/json": {
                schema: convertSchema(raw),
            },
        },
    }
}

export function toDeclaredRequestBody(raw: unknown): RequestBodyObject | undefined {
    if (!raw || typeof raw !== "object") return undefined
    const declared = raw as Partial<DeclaredRequestBody>
    if (declared.schema === undefined) return undefined
    const contentType =
        typeof declared.contentType === "string" && declared.contentType.length > 0
            ? declared.contentType
            : "application/json"
    const requestBody: RequestBodyObject = {
        content: {
            [contentType]: {
                schema: convertSchema(declared.schema),
            },
        },
    }
    if (typeof declared.required === "boolean") {
        requestBody.required = declared.required
    }
    return requestBody
}

const STATUS_KEY_PATTERN = /^(default|[1-5]\d\d|[1-5]XX)$/i

export function convertResponseSchemas(raw: unknown): Record<string, JsonSchema> {
    if (raw === undefined || raw === null) return {}
    if (typeof raw !== "object" || Array.isArray(raw)) return {}
    const record = raw as Record<string, unknown>
    const keys = Object.keys(record)
    if (keys.length === 0) return {}
    const isStatusMap = keys.every((key) => STATUS_KEY_PATTERN.test(key))
    if (isStatusMap) {
        const result: Record<string, JsonSchema> = {}
        for (const key of keys) {
            result[key === "default" ? "default" : key.toUpperCase()] = convertSchema(
                record[key],
            )
        }
        return result
    }
    return { "200": convertSchema(raw) }
}

const ERROR_CODES = Object.keys(ERROR_CODE_DEFINITIONS)

export function errorEnvelopeSchema(): JsonSchema {
    return {
        type: "object",
        additionalProperties: false,
        required: ["error", "request_id", "server_time"],
        properties: {
            error: {
                type: "object",
                additionalProperties: false,
                required: ["code", "message", "details", "retryable"],
                properties: {
                    code: {
                        type: "string",
                        enum: ERROR_CODES,
                        description: "Machine-readable error code from the published list.",
                    },
                    message: {
                        type: "string",
                        description: "Human-readable explanation of the error.",
                    },
                    details: {
                        type: "object",
                        additionalProperties: true,
                        description: "Structured error details or validation issues.",
                    },
                    retryable: {
                        type: "boolean",
                        description: "Whether the client may retry the same request.",
                    },
                },
            },
            request_id: {
                type: "string",
                description: "Identifier for this request, also returned as X-Request-Id.",
            },
            server_time: {
                type: "string",
                format: "date-time",
                description: "Server time when the response was produced.",
            },
        },
    }
}
