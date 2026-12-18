import { t, type TSchema } from "elysia"
import { decodeCursor, type DecodedCursor, type SortDirection } from "./cursor"
import { failValidation } from "./validation"

export type SortAccess = "public" | "admin" | "sync"

export interface SortInputDefinition {
    readonly direction: SortDirection
    readonly adminOnly?: boolean
    readonly requires?: readonly string[]
}

export interface SortDefinition {
    readonly direction: SortDirection
    readonly adminOnly: boolean
    readonly requires: readonly string[]
}

export type SortDefinitions = Readonly<Record<string, SortDefinition>>

const SORT_NAME_PATTERN = /^[a-z][a-z0-9_]*$/
const REQUIRED_FIELD_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

export function defineSorts<const T extends Record<string, SortInputDefinition>>(
    sorts: T,
): { readonly [K in keyof T]: SortDefinition } {
    const entries = Object.entries(sorts)
    if (entries.length === 0) {
        throw new Error("A list must declare at least one sort.")
    }

    const normalized: Record<string, SortDefinition> = {}
    for (const [name, definition] of entries) {
        if (!SORT_NAME_PATTERN.test(name)) {
            throw new Error(`Invalid sort name: ${name}`)
        }
        if (definition.direction !== "asc" && definition.direction !== "desc") {
            throw new Error(`Sort ${name} must declare an asc or desc direction.`)
        }
        if (name === "updated" && definition.adminOnly === false) {
            throw new Error("The updated sort is administration and synchronisation only.")
        }
        const adminOnly = name === "updated" ? true : definition.adminOnly === true
        const requires = [...(definition.requires ?? [])]
        for (const field of requires) {
            if (!REQUIRED_FIELD_PATTERN.test(field)) {
                throw new Error(`Sort ${name} declares an invalid required field: ${field}`)
            }
        }
        normalized[name] = Object.freeze({
            direction: definition.direction,
            adminOnly,
            requires: Object.freeze(requires),
        })
    }

    return Object.freeze(normalized) as { readonly [K in keyof T]: SortDefinition }
}

export function canAccessSort(sort: SortDefinition, access: SortAccess = "public"): boolean {
    return !sort.adminOnly || access === "admin" || access === "sync"
}

export function allowedSortsFor(
    sorts: SortDefinitions,
    access: SortAccess = "public",
): string[] {
    return Object.entries(sorts)
        .filter(([, definition]) => canAccessSort(definition, access))
        .map(([name]) => name)
}

export interface ListDefinition {
    readonly sorts: SortDefinitions
    readonly defaultSort: string
    readonly defaultLimit: number
    readonly maxLimit: number
}

export function defineList(options: {
    sorts: SortDefinitions
    defaultSort: string
    defaultLimit?: number
    maxLimit?: number
}): ListDefinition {
    const defaultLimit = options.defaultLimit ?? 20
    const maxLimit = options.maxLimit ?? 100
    const defaultSort = options.defaultSort
    const sort = options.sorts[defaultSort]
    if (!sort) {
        throw new Error(`Default sort ${String(defaultSort)} is not declared.`)
    }
    if (!canAccessSort(sort, "public")) {
        throw new Error("The default sort must be available to ordinary callers.")
    }
    if (!Number.isInteger(defaultLimit) || defaultLimit < 1 || defaultLimit > maxLimit) {
        throw new Error("defaultLimit must be an integer between 1 and maxLimit.")
    }
    if (!Number.isInteger(maxLimit) || maxLimit < 1 || maxLimit > 1000) {
        throw new Error("maxLimit must be an integer between 1 and 1000.")
    }
    return Object.freeze({
        sorts: options.sorts,
        defaultSort,
        defaultLimit,
        maxLimit,
    })
}

export interface ParseListQueryOptions {
    readonly access?: SortAccess
}

export interface ParsedListQuery<TSort extends string = string> {
    readonly sort: TSort
    readonly direction: SortDirection
    readonly limit: number
    readonly cursor: DecodedCursor | null
}

function isNumericField(value: unknown): boolean {
    if (typeof value === "number") return Number.isFinite(value)
    if (typeof value === "string" && value.trim().length > 0) {
        return Number.isFinite(Number(value))
    }
    return false
}

function parseLimit(value: unknown, list: ListDefinition): number {
    if (value === undefined || value === "") return list.defaultLimit
    let parsed: number
    if (typeof value === "number") {
        parsed = value
    } else if (typeof value === "string" && /^\d+$/.test(value.trim())) {
        parsed = Number(value.trim())
    } else {
        failValidation("limit", "Limit must be an integer.")
    }
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > list.maxLimit) {
        failValidation("limit", `Limit must be an integer between 1 and ${list.maxLimit}.`)
    }
    return parsed
}

export function parseListQuery(
    query: Record<string, unknown> | undefined,
    list: ListDefinition,
    options: ParseListQueryOptions = {},
): ParsedListQuery {
    const access = options.access ?? "public"
    const raw = query ?? {}
    const available = allowedSortsFor(list.sorts, access)

    let sortName = list.defaultSort
    if (raw.sort !== undefined && raw.sort !== "") {
        if (typeof raw.sort !== "string") {
            failValidation("sort", `Sort must be one of: ${available.join(", ")}.`)
        }
        sortName = raw.sort
    }

    const sort = list.sorts[sortName]
    if (!sort || !canAccessSort(sort, access)) {
        failValidation("sort", `Sort must be one of: ${available.join(", ")}.`)
    }

    for (const field of sort.requires) {
        if (!isNumericField(raw[field])) {
            failValidation(field, `${field} is required when sorting by ${sortName}.`)
        }
    }

    const limit = parseLimit(raw.limit, list)

    let cursor: DecodedCursor | null = null
    if (raw.cursor !== undefined && raw.cursor !== "") {
        if (typeof raw.cursor !== "string") {
            failValidation("cursor", "Cursor is malformed.")
        }
        cursor = decodeCursor(raw.cursor)
        if (cursor.sort !== sortName) {
            failValidation("cursor", "Cursor was issued for a different sort.")
        }
        if (cursor.direction !== sort.direction) {
            failValidation("cursor", "Cursor was issued for a different sort direction.")
        }
    }

    return {
        sort: sortName,
        direction: sort.direction,
        limit,
        cursor,
    }
}

export interface ListQuerySchemaOptions {
    readonly list: ListDefinition
    readonly access?: SortAccess
    readonly filters?: Record<string, TSchema>
}

export function listQuerySchema(options: ListQuerySchemaOptions) {
    const access = options.access ?? "public"
    const allowed = allowedSortsFor(options.list.sorts, access)
    if (allowed.length === 0) {
        throw new Error("A list schema needs at least one sort for this access level.")
    }
    return t.Object({
        ...(options.filters ?? {}),
        sort: t.Optional(
            t.UnionEnum(allowed as [string, ...string[]], {
                description: `Sort order from the endpoint's closed set: ${allowed.join(", ")}.`,
            }),
        ),
        limit: t.Optional(
            t.Numeric({
                minimum: 1,
                maximum: options.list.maxLimit,
                description: `Page size, 1-${options.list.maxLimit}. Defaults to ${options.list.defaultLimit}.`,
            }),
        ),
        cursor: t.Optional(
            t.String({
                description: "Opaque keyset cursor from the previous page's next_cursor.",
            }),
        ),
    })
}
