import { describe, expect, test } from "bun:test"
import {
    diffOpenApiDocuments,
    hasBreakingChanges,
    type OpenApiDocument,
} from "../index"

function documentWithSchema(schema: Record<string, unknown>): OpenApiDocument {
    return {
        openapi: "3.1.0",
        info: { title: "GroundsPH API", version: "v1" },
        paths: {
            "/v1/items": {
                get: {
                    operationId: "getItems",
                    responses: {
                        "200": {
                            description: "OK",
                            content: {
                                "application/json": { schema },
                            },
                        },
                    },
                },
            },
        },
    }
}

describe("OpenAPI document diff", () => {
    test("removing a response field fails the diff", () => {
        const before = documentWithSchema({
            type: "object",
            required: ["id", "name"],
            properties: {
                id: { type: "string" },
                name: { type: "string" },
            },
        })
        const after = documentWithSchema({
            type: "object",
            required: ["id"],
            properties: {
                id: { type: "string" },
            },
        })

        const changes = diffOpenApiDocuments(before, after)
        expect(hasBreakingChanges(before, after)).toBe(true)
        expect(changes.length).toBeGreaterThan(0)
        expect(changes.some((change) => change.message.includes("name"))).toBe(true)
        expect(changes[0]?.path).toContain("/v1/items")
    })

    test("narrowing a type fails the diff", () => {
        const before = documentWithSchema({
            type: "object",
            required: ["value"],
            properties: {
                value: { type: ["string", "null"] },
            },
        })
        const after = documentWithSchema({
            type: "object",
            required: ["value"],
            properties: {
                value: { type: "string" },
            },
        })

        const changes = diffOpenApiDocuments(before, after)
        expect(hasBreakingChanges(before, after)).toBe(true)
        expect(changes.some((change) => change.path.includes("value"))).toBe(true)
    })

    test("narrowing an unconstrained field or removing an enum value fails the diff", () => {
        const unconstrained = documentWithSchema({
            type: "object",
            required: ["value"],
            properties: { value: {} },
        })
        const constrained = documentWithSchema({
            type: "object",
            required: ["value"],
            properties: { value: { type: "string" } },
        })
        expect(hasBreakingChanges(unconstrained, constrained)).toBe(true)

        const widerEnum = documentWithSchema({
            type: "object",
            required: ["status"],
            properties: { status: { type: "string", enum: ["open", "closed"] } },
        })
        const narrowerEnum = documentWithSchema({
            type: "object",
            required: ["status"],
            properties: { status: { type: "string", enum: ["open"] } },
        })
        expect(hasBreakingChanges(widerEnum, narrowerEnum)).toBe(true)
    })

    test("adding an optional field is not a breaking change", () => {
        const before = documentWithSchema({
            type: "object",
            required: ["id"],
            properties: { id: { type: "string" } },
        })
        const after = documentWithSchema({
            type: "object",
            required: ["id"],
            properties: {
                id: { type: "string" },
                nickname: { type: "string" },
            },
        })

        expect(diffOpenApiDocuments(before, after)).toEqual([])
        expect(hasBreakingChanges(before, after)).toBe(false)
    })

    test("adding an optional property inside a nullable union variant is not breaking", () => {
        const before = documentWithSchema({
            type: "object",
            required: ["author"],
            properties: {
                author: {
                    anyOf: [
                        {
                            type: "object",
                            required: ["id", "display_name"],
                            properties: {
                                id: { type: "string" },
                                display_name: { type: "string" },
                            },
                        },
                        { type: "null" },
                    ],
                },
            },
        })
        const after = documentWithSchema({
            type: "object",
            required: ["author"],
            properties: {
                author: {
                    anyOf: [
                        {
                            type: "object",
                            required: ["id", "display_name"],
                            properties: {
                                id: { type: "string" },
                                display_name: { type: "string" },
                                is_supporter: { type: "boolean" },
                            },
                        },
                        { type: "null" },
                    ],
                },
            },
        })

        expect(diffOpenApiDocuments(before, after)).toEqual([])
        expect(hasBreakingChanges(before, after)).toBe(false)
    })

    test("removing or narrowing a union variant is still breaking", () => {
        const withUnion = (variants: Array<Record<string, unknown>>) =>
            documentWithSchema({
                type: "object",
                required: ["author"],
                properties: { author: { anyOf: variants } },
            })
        const objectVariant = {
            type: "object",
            required: ["id", "display_name"],
            properties: {
                id: { type: "string" },
                display_name: { type: "string" },
            },
        }
        const before = withUnion([objectVariant, { type: "null" }])

        const removedVariant = withUnion([{ type: "null" }])
        const removedChanges = diffOpenApiDocuments(before, removedVariant)
        expect(hasBreakingChanges(before, removedVariant)).toBe(true)
        expect(
            removedChanges.some((change) => change.kind === "union_variant_removed"),
        ).toBe(true)

        const narrowedVariant = withUnion([
            {
                type: "object",
                required: ["id", "display_name"],
                properties: {
                    id: { type: "string", minLength: 1 },
                    display_name: { type: "string" },
                },
            },
            { type: "null" },
        ])
        expect(hasBreakingChanges(before, narrowedVariant)).toBe(true)
    })

    test("removing an operation or response status fails the diff", () => {
        const before = documentWithSchema({
            type: "object",
            properties: { id: { type: "string" } },
        })
        const after: OpenApiDocument = {
            openapi: "3.1.0",
            info: { title: "GroundsPH API", version: "v1" },
            paths: {},
        }
        expect(hasBreakingChanges(before, after)).toBe(true)

        const missingStatus: OpenApiDocument = {
            ...before,
            paths: {
                "/v1/items": {
                    get: {
                        operationId: "getItems",
                        responses: {},
                    },
                },
            },
        }
        expect(hasBreakingChanges(before, missingStatus)).toBe(true)
    })
})
