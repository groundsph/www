import { describe, expect, it } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
    CAFE_LIST_RESPONSE_FIELDS,
    REVERSE_GEOCODE_RESPONSE_FIELDS,
} from "@/utils/api-client"

interface ParameterLike {
    name: string
    in?: string
}

interface SchemaLike {
    type?: string
    required?: string[]
    properties?: Record<string, SchemaLike>
    items?: SchemaLike
}

interface OpenApiLike {
    paths: Record<
        string,
        Record<
            string,
            {
                parameters?: ParameterLike[]
                responses?: Record<
                    string,
                    {
                        content?: Record<
                            string,
                            { schema?: SchemaLike }
                        >
                    }
                >
            }
        >
    >
}

function loadOpenApi(): OpenApiLike {
    return JSON.parse(
        readFileSync(join(process.cwd(), "api/openapi.json"), "utf8"),
    ) as OpenApiLike
}

function responseSchema(document: OpenApiLike, routePath: string): SchemaLike {
    const schema =
        document.paths[routePath]?.get?.responses?.["200"]?.content?.[
            "application/json"
        ]?.schema
    if (!schema) throw new Error(`No 200 JSON schema for ${routePath}`)
    return schema
}

function missingFields(schema: SchemaLike, fields: readonly string[]): string[] {
    const properties = schema.properties ?? {}
    const required = new Set(schema.required ?? [])
    return fields.filter(
        (field) =>
            !(field in properties) ||
            (required.size > 0 && !required.has(field)),
    )
}

function presenceOnlyMissing(
    schema: SchemaLike,
    fields: readonly string[],
): string[] {
    const properties = schema.properties ?? {}
    return fields.filter((field) => !(field in properties))
}

describe("browser API client contract against api/openapi.json", () => {
    it("reads only fields present in GET /v1/cafes", () => {
        const schema = responseSchema(loadOpenApi(), "/v1/cafes")
        const dataSchema = schema.properties?.data?.items

        expect(
            presenceOnlyMissing(schema, CAFE_LIST_RESPONSE_FIELDS.root),
        ).toEqual([])
        expect(
            missingFields(schema.properties?.page ?? {}, CAFE_LIST_RESPONSE_FIELDS.page),
        ).toEqual([])
        expect(dataSchema).toBeTruthy()
        expect(
            missingFields(
                dataSchema ?? {},
                CAFE_LIST_RESPONSE_FIELDS.cafe,
            ),
        ).toEqual([])
    })

    it("reads only fields present in GET /v1/explore/locations/reverse", () => {
        const schema = responseSchema(
            loadOpenApi(),
            "/v1/explore/locations/reverse",
        )
        expect(
            presenceOnlyMissing(schema, REVERSE_GEOCODE_RESPONSE_FIELDS.root),
        ).toEqual([])
        expect(
            missingFields(
                schema.properties?.data ?? {},
                REVERSE_GEOCODE_RESPONSE_FIELDS.data,
            ),
        ).toEqual([])
    })

    it("fails when any field the catalogue client reads is removed from the contract", () => {
        const schema = responseSchema(loadOpenApi(), "/v1/cafes")
        const dataSchema = schema.properties?.data?.items

        for (const field of CAFE_LIST_RESPONSE_FIELDS.page) {
            const doc = loadOpenApi()
            const page =
                responseSchema(doc, "/v1/cafes").properties?.page ?? {}
            delete page.properties?.[field]
            page.required = (page.required ?? []).filter((name) => name !== field)
            expect(missingFields(page, [field])).toEqual([field])
        }

        for (const field of CAFE_LIST_RESPONSE_FIELDS.cafe) {
            const doc = loadOpenApi()
            const item =
                responseSchema(doc, "/v1/cafes").properties?.data?.items ?? {}
            delete item.properties?.[field]
            item.required = (item.required ?? []).filter((name) => name !== field)
            expect(
                missingFields(item, [field]),
            ).toEqual([field])
        }

        for (const field of CAFE_LIST_RESPONSE_FIELDS.root) {
            const doc = loadOpenApi()
            const root = responseSchema(doc, "/v1/cafes")
            delete root.properties?.[field]
            expect(
                presenceOnlyMissing(root, [field]),
            ).toEqual([field])
        }

        expect(dataSchema).toBeTruthy()
    })

    it("fails when any reverse-geocoding field the client reads is removed from the contract", () => {
        for (const field of REVERSE_GEOCODE_RESPONSE_FIELDS.root) {
            const doc = loadOpenApi()
            const root = responseSchema(doc, "/v1/explore/locations/reverse")
            delete root.properties?.[field]
            expect(
                presenceOnlyMissing(root, [field]),
            ).toEqual([field])
        }

        for (const field of REVERSE_GEOCODE_RESPONSE_FIELDS.data) {
            const doc = loadOpenApi()
            const data =
                responseSchema(doc, "/v1/explore/locations/reverse").properties
                    ?.data ?? {}
            delete data.properties?.[field]
            data.required = (data.required ?? []).filter((name) => name !== field)
            expect(missingFields(data, [field])).toEqual([field])
        }
    })

    it("declares every catalogue query parameter the client builds", () => {
        const document = loadOpenApi()
        const parameters = new Set(
            (document.paths["/v1/cafes"]?.get?.parameters ?? [])
                .filter((parameter) => parameter.in === "query")
                .map((parameter) => parameter.name),
        )
        const queryParameters = [
            "search",
            "has_wifi",
            "has_smoking",
            "has_sockets",
            "has_parking",
            "has_aircon",
            "is_pet_friendly",
            "has_outdoor_seating",
            "has_indoor_seating",
            "has_restroom",
            "has_bidet",
            "has_non_dairy",
            "has_decaf",
            "is_work_friendly",
            "is_24_7",
            "open_now",
            "is_halal_certified",
            "price_level",
            "coffee_style",
            "region",
            "near_me_city",
            "near_me_province",
            "near_me_region",
            "tags",
            "payment_methods",
            "include_chains",
            "exclude_hidden_gems",
            "sort",
            "limit",
            "cursor",
            "as_of",
        ]
        for (const name of queryParameters) {
            expect(parameters.has(name)).toBe(true)
        }

        const reverseParameters = new Set(
            (
                document.paths["/v1/explore/locations/reverse"]?.get
                    ?.parameters ?? []
            )
                .filter((parameter) => parameter.in === "query")
                .map((parameter) => parameter.name),
        )
        expect(reverseParameters.has("lat")).toBe(true)
        expect(reverseParameters.has("lng")).toBe(true)
    })
})
