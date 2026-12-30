import type { OpenApiDocument } from "./document"

export interface SpecDiffChange {
    path: string
    kind: string
    message: string
}

type JsonObject = Record<string, unknown>

function isRecord(value: unknown): value is JsonObject {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function stableStringify(value: unknown): string {
    if (value === null || typeof value !== "object") return JSON.stringify(value)
    if (Array.isArray(value)) {
        return `[${value.map(stableStringify).join(",")}]`
    }
    const record = value as JsonObject
    return `{${Object.keys(record)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
        .join(",")}}`
}

function typeNames(value: unknown): Set<string> | null {
    if (typeof value === "string") return new Set([value])
    if (Array.isArray(value)) {
        const names = value.filter((entry): entry is string => typeof entry === "string")
        return names.length > 0 ? new Set(names) : null
    }
    return null
}

function isSubset(subset: Set<string>, superset: Set<string>): boolean {
    for (const value of subset) {
        if (!superset.has(value)) return false
    }
    return true
}

function sortedNames(values: Set<string>): string {
    return [...values].sort().join(" | ")
}

function add(
    changes: SpecDiffChange[],
    path: string,
    kind: string,
    message: string,
): void {
    changes.push({ path, kind, message })
}

function compareLimit(
    before: JsonObject,
    after: JsonObject,
    key: string,
    isTightened: (beforeValue: number, afterValue: number) => boolean,
    changes: SpecDiffChange[],
    path: string,
): void {
    const beforeValue = before[key]
    const afterValue = after[key]
    if (typeof afterValue !== "number") return
    if (typeof beforeValue !== "number") {
        add(
            changes,
            path,
            "constraint_added",
            `Constraint ${key}=${afterValue} was added, narrowing the schema.`,
        )
        return
    }
    if (isTightened(beforeValue, afterValue)) {
        add(
            changes,
            path,
            "constraint_tightened",
            `Constraint ${key} was tightened from ${beforeValue} to ${afterValue}.`,
        )
    }
}

function compareSchemas(
    before: unknown,
    after: unknown,
    path: string,
    changes: SpecDiffChange[],
): void {
    if (!isRecord(before) || !isRecord(after)) {
        if (stableStringify(before) !== stableStringify(after)) {
            add(changes, path, "schema_changed", "Schema changed incompatibly.")
        }
        return
    }

    if (typeof before.$ref === "string" || typeof after.$ref === "string") {
        if (before.$ref !== after.$ref) {
            add(
                changes,
                path,
                "ref_changed",
                `Schema reference changed from ${String(before.$ref)} to ${String(after.$ref)}.`,
            )
        }
        return
    }

    const beforeTypes = typeNames(before.type)
    const afterTypes = typeNames(after.type)
    if (beforeTypes || afterTypes) {
        if (!beforeTypes && afterTypes) {
            add(
                changes,
                path,
                "type_narrowed",
                `Type was constrained from unconstrained to ${sortedNames(afterTypes)}.`,
            )
        } else if (beforeTypes && !afterTypes) {
            add(
                changes,
                path,
                "type_changed",
                `Type changed from ${sortedNames(beforeTypes)} to unconstrained.`,
            )
        } else if (
            beforeTypes &&
            afterTypes &&
            stableStringify([...beforeTypes].sort()) !==
                stableStringify([...afterTypes].sort())
        ) {
            if (isSubset(afterTypes, beforeTypes)) {
                add(
                    changes,
                    path,
                    "type_narrowed",
                    `Type narrowed from ${sortedNames(beforeTypes)} to ${sortedNames(afterTypes)}.`,
                )
            } else {
                add(
                    changes,
                    path,
                    "type_changed",
                    `Type changed from ${sortedNames(beforeTypes)} to ${sortedNames(afterTypes)}.`,
                )
            }
        }
    }

    const beforeEnum = Array.isArray(before.enum) ? before.enum : undefined
    const afterEnum = Array.isArray(after.enum) ? after.enum : undefined
    if (beforeEnum) {
        if (afterEnum) {
            const afterValues = new Set(afterEnum.map(stableStringify))
            for (const value of beforeEnum) {
                if (!afterValues.has(stableStringify(value))) {
                    add(
                        changes,
                        path,
                        "enum_value_removed",
                        `Enum value ${JSON.stringify(value)} was removed, narrowing the schema.`,
                    )
                }
            }
        }
    } else if (afterEnum) {
        add(
            changes,
            path,
            "enum_added",
            "Schema was narrowed to a closed enum.",
        )
    }

    if (before.const !== undefined) {
        if (stableStringify(before.const) !== stableStringify(after.const)) {
            add(
                changes,
                path,
                "const_changed",
                `Constant value changed from ${JSON.stringify(before.const)} to ${JSON.stringify(after.const)}.`,
            )
        }
    } else if (after.const !== undefined) {
        add(
            changes,
            path,
            "const_added",
            `Schema was narrowed to constant ${JSON.stringify(after.const)}.`,
        )
    }

    const beforeProperties = isRecord(before.properties) ? before.properties : undefined
    const afterProperties = isRecord(after.properties) ? after.properties : {}
    if (beforeProperties) {
        for (const name of Object.keys(beforeProperties)) {
            if (!(name in afterProperties)) {
                add(
                    changes,
                    `${path}.properties.${name}`,
                    "property_removed",
                    `Property "${name}" was removed.`,
                )
            } else {
                compareSchemas(
                    beforeProperties[name],
                    afterProperties[name],
                    `${path}.properties.${name}`,
                    changes,
                )
            }
        }
    }

    const beforeRequired = new Set(
        Array.isArray(before.required)
            ? before.required.filter((entry): entry is string => typeof entry === "string")
            : [],
    )
    const afterRequired = new Set(
        Array.isArray(after.required)
            ? after.required.filter((entry): entry is string => typeof entry === "string")
            : [],
    )
    for (const name of afterRequired) {
        if (!beforeRequired.has(name)) {
            add(
                changes,
                `${path}.required`,
                "required_added",
                `Property "${name}" became required.`,
            )
        }
    }

    if (before.items !== undefined && after.items !== undefined) {
        compareSchemas(before.items, after.items, `${path}.items`, changes)
    }

    for (const combiner of ["anyOf", "oneOf"] as const) {
        const beforeVariants = Array.isArray(before[combiner]) ? before[combiner] : undefined
        const afterVariants = Array.isArray(after[combiner]) ? after[combiner] : undefined
        if (beforeVariants) {
            if (!afterVariants) {
                add(
                    changes,
                    `${path}.${combiner}`,
                    "union_removed",
                    `${combiner} union was removed or replaced, narrowing the schema.`,
                )
            } else {
                const afterKeys = new Set(afterVariants.map(stableStringify))
                for (const variant of beforeVariants) {
                    if (afterKeys.has(stableStringify(variant))) continue
                    const hasCompatibleExtension = afterVariants.some((afterVariant) => {
                        const variantChanges: SpecDiffChange[] = []
                        compareSchemas(
                            variant,
                            afterVariant,
                            `${path}.${combiner}`,
                            variantChanges,
                        )
                        return variantChanges.length === 0
                    })
                    if (!hasCompatibleExtension) {
                        add(
                            changes,
                            `${path}.${combiner}`,
                            "union_variant_removed",
                            `${combiner} variant was removed: ${stableStringify(variant)}.`,
                        )
                    }
                }
            }
        } else if (afterVariants && before.type === undefined && before.properties === undefined) {
            add(
                changes,
                `${path}.${combiner}`,
                "union_added",
                `Schema was narrowed to a ${combiner} union.`,
            )
        }
    }

    if (before.additionalProperties !== false && after.additionalProperties === false) {
        add(
            changes,
            path,
            "additional_properties_closed",
            "Object schema was closed to additional properties.",
        )
    } else if (
        isRecord(before.additionalProperties) &&
        isRecord(after.additionalProperties)
    ) {
        compareSchemas(
            before.additionalProperties,
            after.additionalProperties,
            `${path}.additionalProperties`,
            changes,
        )
    }

    compareLimit(before, after, "minimum", (b, a) => a > b, changes, path)
    compareLimit(before, after, "exclusiveMinimum", (b, a) => a > b, changes, path)
    compareLimit(before, after, "minLength", (b, a) => a > b, changes, path)
    compareLimit(before, after, "minItems", (b, a) => a > b, changes, path)
    compareLimit(before, after, "minProperties", (b, a) => a > b, changes, path)
    compareLimit(before, after, "maximum", (b, a) => a < b, changes, path)
    compareLimit(before, after, "exclusiveMaximum", (b, a) => a < b, changes, path)
    compareLimit(before, after, "maxLength", (b, a) => a < b, changes, path)
    compareLimit(before, after, "maxItems", (b, a) => a < b, changes, path)
    compareLimit(before, after, "maxProperties", (b, a) => a < b, changes, path)

    if (typeof before.format === "string" && before.format !== after.format) {
        add(
            changes,
            path,
            "format_changed",
            `Format changed from ${before.format} to ${String(after.format)}.`,
        )
    }
    if (typeof before.pattern === "string" && before.pattern !== after.pattern) {
        add(
            changes,
            path,
            "pattern_changed",
            `Pattern changed from ${before.pattern} to ${String(after.pattern)}.`,
        )
    }
}

function parameterKey(parameter: unknown): string {
    if (!isRecord(parameter)) return ""
    return `${String(parameter.in ?? "")}:${String(parameter.name ?? "")}`
}

function compareContent(
    before: unknown,
    after: unknown,
    path: string,
    changes: SpecDiffChange[],
): void {
    if (!isRecord(before)) return
    const afterRecord = isRecord(after) ? after : {}
    for (const mediaType of Object.keys(before)) {
        const beforeMedia = before[mediaType]
        const afterMedia = afterRecord[mediaType]
        if (!isRecord(afterMedia)) {
            add(
                changes,
                `${path}.${mediaType}`,
                "media_type_removed",
                `Media type ${mediaType} was removed.`,
            )
            continue
        }
        const beforeSchema = isRecord(beforeMedia) ? beforeMedia.schema : undefined
        const afterSchema = isRecord(afterMedia) ? afterMedia.schema : undefined
        if (beforeSchema !== undefined) {
            if (afterSchema === undefined) {
                add(
                    changes,
                    `${path}.${mediaType}.schema`,
                    "schema_removed",
                    "Response or request schema was removed.",
                )
            } else {
                compareSchemas(
                    beforeSchema,
                    afterSchema,
                    `${path}.${mediaType}.schema`,
                    changes,
                )
            }
        }
    }
}

function compareOperation(
    before: unknown,
    after: unknown,
    path: string,
    changes: SpecDiffChange[],
): void {
    const beforeOperation = isRecord(before) ? before : {}
    const afterOperation = isRecord(after) ? after : {}

    const beforeParameters = Array.isArray(beforeOperation.parameters)
        ? beforeOperation.parameters
        : []
    const afterParameters = Array.isArray(afterOperation.parameters)
        ? afterOperation.parameters
        : []
    const afterParameterMap = new Map(
        afterParameters.map((parameter) => [parameterKey(parameter), parameter]),
    )
    for (const beforeParameter of beforeParameters) {
        const key = parameterKey(beforeParameter)
        const afterParameter = afterParameterMap.get(key)
        if (!afterParameter) {
            add(
                changes,
                `${path}.parameters.${key}`,
                "parameter_removed",
                `Parameter ${key} was removed.`,
            )
            continue
        }
        if (!isRecord(beforeParameter) || !isRecord(afterParameter)) continue
        if (beforeParameter.required !== true && afterParameter.required === true) {
            add(
                changes,
                `${path}.parameters.${key}`,
                "parameter_required_added",
                `Parameter ${key} became required.`,
            )
        }
        if (beforeParameter.schema !== undefined) {
            compareSchemas(
                beforeParameter.schema,
                afterParameter.schema,
                `${path}.parameters.${key}.schema`,
                changes,
            )
        }
    }

    if (beforeOperation.requestBody !== undefined) {
        if (afterOperation.requestBody === undefined) {
            add(
                changes,
                `${path}.requestBody`,
                "request_body_removed",
                "Request body was removed.",
            )
        } else {
            const beforeBody = beforeOperation.requestBody
            const afterBody = afterOperation.requestBody
            if (isRecord(beforeBody) && isRecord(afterBody)) {
                if (beforeBody.required !== true && afterBody.required === true) {
                    add(
                        changes,
                        `${path}.requestBody`,
                        "request_body_required_added",
                        "Request body became required.",
                    )
                }
                compareContent(
                    beforeBody.content,
                    afterBody.content,
                    `${path}.requestBody.content`,
                    changes,
                )
            }
        }
    }

    const beforeResponses = isRecord(beforeOperation.responses)
        ? beforeOperation.responses
        : {}
    const afterResponses = isRecord(afterOperation.responses)
        ? afterOperation.responses
        : {}
    for (const status of Object.keys(beforeResponses)) {
        const beforeResponse = beforeResponses[status]
        const afterResponse = afterResponses[status]
        if (afterResponse === undefined) {
            add(
                changes,
                `${path}.responses.${status}`,
                "response_removed",
                `Response status ${status} was removed.`,
            )
            continue
        }
        if (isRecord(beforeResponse) && isRecord(afterResponse)) {
            compareContent(
                beforeResponse.content,
                afterResponse.content,
                `${path}.responses.${status}.content`,
                changes,
            )
        }
    }
}

export function diffOpenApiDocuments(
    before: OpenApiDocument,
    after: OpenApiDocument,
): SpecDiffChange[] {
    const changes: SpecDiffChange[] = []
    const beforePaths = isRecord(before.paths) ? before.paths : {}
    const afterPaths = isRecord(after.paths) ? after.paths : {}

    for (const path of Object.keys(beforePaths)) {
        const beforeItem = beforePaths[path]
        const afterItem = afterPaths[path]
        if (!isRecord(afterItem)) {
            add(changes, path, "path_removed", `Path ${path} was removed.`)
            continue
        }
        if (!isRecord(beforeItem)) continue
        for (const key of Object.keys(beforeItem)) {
            const method = key.toLowerCase()
            if (method === "parameters" || method === "summary" || method === "description") {
                continue
            }
            const beforeOperation = beforeItem[key]
            const afterOperation = afterItem[key]
            if (afterOperation === undefined) {
                add(
                    changes,
                    `${key.toUpperCase()} ${path}`,
                    "operation_removed",
                    `Operation ${key.toUpperCase()} ${path} was removed.`,
                )
                continue
            }
            compareOperation(
                beforeOperation,
                afterOperation,
                `${key.toUpperCase()} ${path}`,
                changes,
            )
        }
    }

    return changes
}

export function hasBreakingChanges(
    before: OpenApiDocument,
    after: OpenApiDocument,
): boolean {
    return diffOpenApiDocuments(before, after).length > 0
}

export function formatSpecDiffChanges(changes: readonly SpecDiffChange[]): string {
    return changes
        .map((change) => `- [${change.kind}] ${change.path}: ${change.message}`)
        .join("\n")
}
