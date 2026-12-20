import type { Client } from "pg"
import type { MigrationMeta } from "drizzle-orm/migrator"

/**
 * The repository's Drizzle journal is broken: it tracks 23 of 30 files, has
 * duplicated numbers and was baselined long after the schema was created with
 * `drizzle-kit push`. Several databases therefore have schema objects that no
 * `drizzle.__drizzle_migrations` row records:
 *
 * - a database built with `bun db:push` has the current schema and an empty
 *   migration history;
 * - production (and its rehearsal copy) records history through 0025 while the
 *   additive 0026/0027 columns were applied out of band by diffing the schema.
 *
 * Replaying those files fails on the first already-existing type or column.
 * This module turns a migration file into the schema objects it creates,
 * alters or drops so the runner can recognise what is already present and
 * only execute what is genuinely missing. It never executes SQL itself.
 */

export interface ColumnMetadata {
    udtName: string
    notNull: boolean
    defaultValue: string | null
}

export interface SchemaMetadata {
    relations: Set<string>
    indexes: Set<string>
    columns: Map<string, ColumnMetadata>
    enums: Map<string, Set<string>>
    constraints: Set<string>
    functions: Set<string>
    extensions: Set<string>
}

export type StatementEffect =
    | { kind: "create-type"; schema: string; name: string; labels: string[] }
    | { kind: "add-enum-value"; schema: string; name: string; label: string }
    | { kind: "create-table"; schema: string; name: string }
    | { kind: "create-index"; schema: string; name: string; table: QualifiedName }
    | { kind: "create-extension"; name: string }
    | { kind: "create-function"; schema: string; name: string }
    | { kind: "add-column"; schema: string; table: string; column: string }
    | { kind: "add-constraint"; schema: string; table: string; name: string }
    | {
          kind: "column-type"
          schema: string
          table: string
          column: string
          expectedUdt: string
      }
    | {
          kind: "column-default"
          schema: string
          table: string
          column: string
          expectedDefault: string
      }
    | {
          kind: "column-nullable"
          schema: string
          table: string
          column: string
          nullable: boolean
      }
    | { kind: "drop-table"; schema: string; name: string }
    | { kind: "drop-column"; schema: string; table: string; column: string }
    | { kind: "drop-constraint"; schema: string; table: string; name: string }
    | { kind: "drop-type"; schema: string; name: string }
    | { kind: "drop-index"; schema: string; name: string }
    | { kind: "drop-function"; schema: string; name: string }
    | { kind: "opaque" }

export interface QualifiedName {
    schema: string
    name: string
}

export interface ParsedStatement {
    raw: string
    effect: StatementEffect
}

export interface ParsedMigration {
    statements: ParsedStatement[]
    additiveOnly: boolean
}

export type SchemaRequirement =
    | {
          kind: "type"
          schema: string
          name: string
          labels: string[]
      }
    | { kind: "table"; schema: string; name: string }
    | { kind: "index"; schema: string; name: string }
    | { kind: "column"; schema: string; table: string; column: string }
    | { kind: "constraint"; schema: string; table: string; name: string }
    | { kind: "function"; schema: string; name: string }
    | { kind: "extension"; name: string }
    | {
          kind: "column-type"
          schema: string
          table: string
          column: string
          expectedUdt: string
      }
    | {
          kind: "column-default"
          schema: string
          table: string
          column: string
          expectedDefault: string
      }
    | {
          kind: "column-nullable"
          schema: string
          table: string
          column: string
          nullable: boolean
      }

/**
 * The net schema state produced by a migration (or a sequence of migration
 * statements). `present` objects must exist; `absent` objects (dropped and
 * not re-created later) must not exist.
 */
export interface NetSchemaState {
    present: Map<string, SchemaRequirement>
    absent: Map<string, SchemaRequirement>
    indexTables: Map<string, string>
}

const IDENT_SOURCE = String.raw`(?:"(?:[^"]|"")*"|[A-Za-z_][A-Za-z0-9_$]*)`
const QUALIFIED_SOURCE = String.raw`(?:${IDENT_SOURCE}\s*\.\s*)?${IDENT_SOURCE}`

const RE_CREATE_TYPE = new RegExp(
    `^CREATE\\s+TYPE\\s+(${QUALIFIED_SOURCE})\\s+AS\\s+ENUM\\s*\\(([\\s\\S]*)\\)\\s*$`,
    "i"
)
const RE_ADD_ENUM_VALUE = new RegExp(
    `^ALTER\\s+TYPE\\s+(${QUALIFIED_SOURCE})\\s+ADD\\s+VALUE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?'((?:[^']|'')*)'`,
    "i"
)
const RE_CREATE_TABLE = new RegExp(
    `^CREATE\\s+(?:UNLOGGED\\s+)?TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(${QUALIFIED_SOURCE})\\s*\\(`,
    "i"
)
const RE_CREATE_INDEX = new RegExp(
    `^CREATE\\s+(?:UNIQUE\\s+)?INDEX\\s+(?:CONCURRENTLY\\s+)?(?:IF\\s+NOT\\s+EXISTS\\s+)?(${QUALIFIED_SOURCE})\\s+ON\\s+(${QUALIFIED_SOURCE})`,
    "i"
)
const RE_CREATE_EXTENSION = new RegExp(
    `^CREATE\\s+EXTENSION\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(${IDENT_SOURCE})`,
    "i"
)
const RE_CREATE_FUNCTION = new RegExp(
    `^CREATE\\s+(?:OR\\s+REPLACE\\s+)?FUNCTION\\s+(${QUALIFIED_SOURCE})\\s*\\(`,
    "i"
)
const RE_ADD_CONSTRAINT = new RegExp(
    `^ALTER\\s+TABLE\\s+(?:ONLY\\s+)?(${QUALIFIED_SOURCE})\\s+ADD\\s+CONSTRAINT\\s+(${IDENT_SOURCE})\\s+`,
    "i"
)
const RE_ADD_COLUMN = new RegExp(
    `^ALTER\\s+TABLE\\s+(?:ONLY\\s+)?(${QUALIFIED_SOURCE})\\s+ADD\\s+(?:COLUMN\\s+)?(?:IF\\s+NOT\\s+EXISTS\\s+)?(?!CONSTRAINT\\b)(${IDENT_SOURCE})`,
    "i"
)
const RE_DROP_CONSTRAINT = new RegExp(
    `^ALTER\\s+TABLE\\s+(?:ONLY\\s+)?(${QUALIFIED_SOURCE})\\s+DROP\\s+CONSTRAINT\\s+(?:IF\\s+EXISTS\\s+)?(${IDENT_SOURCE})`,
    "i"
)
const RE_DROP_COLUMN = new RegExp(
    `^ALTER\\s+TABLE\\s+(?:ONLY\\s+)?(${QUALIFIED_SOURCE})\\s+DROP\\s+(?:COLUMN\\s+)?(?:IF\\s+EXISTS\\s+)?(${IDENT_SOURCE})`,
    "i"
)
const RE_ALTER_COLUMN = new RegExp(
    `^ALTER\\s+TABLE\\s+(?:ONLY\\s+)?(${QUALIFIED_SOURCE})\\s+ALTER\\s+(?:COLUMN\\s+)?(${IDENT_SOURCE})\\s+([\\s\\S]+)$`,
    "i"
)
const RE_DROP_TABLE = new RegExp(
    `^DROP\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(${QUALIFIED_SOURCE})`,
    "i"
)
const RE_DROP_TYPE = new RegExp(
    `^DROP\\s+TYPE\\s+(?:IF\\s+EXISTS\\s+)?(${QUALIFIED_SOURCE})`,
    "i"
)
const RE_DROP_INDEX = new RegExp(
    `^DROP\\s+INDEX\\s+(?:CONCURRENTLY\\s+)?(?:IF\\s+EXISTS\\s+)?(${QUALIFIED_SOURCE})`,
    "i"
)
const RE_DROP_FUNCTION = new RegExp(
    `^DROP\\s+FUNCTION\\s+(?:IF\\s+EXISTS\\s+)?(${QUALIFIED_SOURCE})`,
    "i"
)

const RE_SET_DATA_TYPE = /^SET\s+DATA\s+TYPE\s+([\s\S]+)$/i
const RE_SET_DEFAULT = /^SET\s+DEFAULT\s+([\s\S]+)$/i
const RE_DROP_NOT_NULL = /^DROP\s+NOT\s+NULL\b/i
const RE_SET_NOT_NULL = /^SET\s+NOT\s+NULL\b/i

const TYPE_ALIASES: Record<string, string> = {
    integer: "int4",
    int: "int4",
    int4: "int4",
    smallint: "int2",
    bigint: "int8",
    boolean: "bool",
    bool: "bool",
    text: "text",
    uuid: "uuid",
    json: "json",
    jsonb: "jsonb",
    real: "float4",
    float4: "float4",
    "double precision": "float8",
    float8: "float8",
    "timestamp with time zone": "timestamptz",
    timestamptz: "timestamptz",
    "timestamp without time zone": "timestamp",
    timestamp: "timestamp",
    date: "date",
    numeric: "numeric",
    decimal: "numeric",
}

function unquoteIdentifier(raw: string): string {
    const trimmed = raw.trim()
    if (trimmed.startsWith("\"") && trimmed.endsWith("\"")) {
        return trimmed.slice(1, -1).replace(/""/g, "\"")
    }
    return trimmed.toLowerCase()
}

export function parseQualifiedName(raw: string): QualifiedName {
    const trimmed = raw.trim()
    let depth = 0
    let inQuote = false
    let dotIndex = -1
    for (let i = 0; i < trimmed.length; i++) {
        const ch = trimmed[i]
        if (ch === "\"") {
            if (inQuote && trimmed[i + 1] === "\"") {
                i++
                continue
            }
            inQuote = !inQuote
        } else if (!inQuote) {
            if (ch === "(") depth++
            if (ch === ")") depth--
            if (ch === "." && depth === 0) dotIndex = i
        }
    }
    if (dotIndex === -1) {
        return { schema: "public", name: unquoteIdentifier(trimmed) }
    }
    return {
        schema: unquoteIdentifier(trimmed.slice(0, dotIndex)),
        name: unquoteIdentifier(trimmed.slice(dotIndex + 1)),
    }
}

function normalizeExpectedType(rawType: string): string {
    // Strip a trailing USING clause or comma-separated actions.
    let typeText = rawType.split(/\bUSING\b/i)[0].trim()
    typeText = typeText.replace(/,$/, "").trim()
    if (typeText.startsWith("\"")) {
        return parseQualifiedName(typeText).name.toLowerCase()
    }
    const compact = typeText.replace(/\s+/g, " ").toLowerCase()
    return TYPE_ALIASES[compact] ?? parseQualifiedName(typeText).name.toLowerCase()
}

function splitDollarQuoteTag(sql: string, index: number): string | null {
    if (sql[index] !== "$") return null
    const rest = sql.slice(index)
    const match = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(rest)
    return match ? match[0] : null
}

/**
 * Split migration SQL into individual top-level statements. Handles quoted
 * identifiers/strings, line and block comments, and dollar-quoted bodies.
 */
export function splitStatements(chunk: string): string[] {
    const statements: string[] = []
    let start = 0
    let i = 0
    let inSingle = false
    let inDouble = false
    let inLineComment = false
    let blockDepth = 0
    let dollarTag: string | null = null

    while (i < chunk.length) {
        const ch = chunk[i]

        if (inLineComment) {
            if (ch === "\n") inLineComment = false
            i++
            continue
        }
        if (blockDepth > 0) {
            if (ch === "/" && chunk[i + 1] === "*") {
                blockDepth++
                i += 2
                continue
            }
            if (ch === "*" && chunk[i + 1] === "/") {
                blockDepth--
                i += 2
                continue
            }
            i++
            continue
        }
        if (dollarTag !== null) {
            if (chunk.startsWith(dollarTag, i)) {
                i += dollarTag.length
                dollarTag = null
                continue
            }
            i++
            continue
        }
        if (inSingle) {
            if (ch === "'") {
                if (chunk[i + 1] === "'") {
                    i += 2
                    continue
                }
                inSingle = false
            }
            i++
            continue
        }
        if (inDouble) {
            if (ch === "\"") {
                if (chunk[i + 1] === "\"") {
                    i += 2
                    continue
                }
                inDouble = false
            }
            i++
            continue
        }

        if (ch === "-" && chunk[i + 1] === "-") {
            inLineComment = true
            i += 2
            continue
        }
        if (ch === "/" && chunk[i + 1] === "*") {
            blockDepth = 1
            i += 2
            continue
        }
        if (ch === "'") {
            inSingle = true
            i++
            continue
        }
        if (ch === "\"") {
            inDouble = true
            i++
            continue
        }
        if (ch === "$") {
            const tag = splitDollarQuoteTag(chunk, i)
            if (tag !== null) {
                dollarTag = tag
                i += tag.length
                continue
            }
        }
        if (ch === ";") {
            const statement = chunk.slice(start, i).trim()
            if (statement.length > 0) statements.push(statement)
            start = i + 1
            i++
            continue
        }
        i++
    }

    const tail = chunk.slice(start).trim()
    if (tail.length > 0) statements.push(tail)
    return statements
}

/** Remove SQL comments while leaving quoted text intact. */
function stripComments(sql: string): string {
    let result = ""
    let i = 0
    let inSingle = false
    let inDouble = false
    let blockDepth = 0
    let dollarTag: string | null = null

    while (i < sql.length) {
        const ch = sql[i]

        if (blockDepth > 0) {
            if (ch === "/" && sql[i + 1] === "*") {
                blockDepth++
                i += 2
                continue
            }
            if (ch === "*" && sql[i + 1] === "/") {
                blockDepth--
                i += 2
                continue
            }
            if (ch === "\n") result += "\n"
            i++
            continue
        }
        if (dollarTag !== null) {
            if (sql.startsWith(dollarTag, i)) {
                result += dollarTag
                i += dollarTag.length
                dollarTag = null
                continue
            }
            result += ch
            i++
            continue
        }
        if (inSingle) {
            result += ch
            if (ch === "'") {
                if (sql[i + 1] === "'") {
                    result += "'"
                    i += 2
                    continue
                }
                inSingle = false
            }
            i++
            continue
        }
        if (inDouble) {
            result += ch
            if (ch === "\"") {
                if (sql[i + 1] === "\"") {
                    result += "\""
                    i += 2
                    continue
                }
                inDouble = false
            }
            i++
            continue
        }

        if (ch === "-" && sql[i + 1] === "-") {
            while (i < sql.length && sql[i] !== "\n") i++
            continue
        }
        if (ch === "/" && sql[i + 1] === "*") {
            blockDepth = 1
            i += 2
            continue
        }
        if (ch === "'") {
            inSingle = true
            result += ch
            i++
            continue
        }
        if (ch === "\"") {
            inDouble = true
            result += ch
            i++
            continue
        }
        if (ch === "$") {
            const tag = splitDollarQuoteTag(sql, i)
            if (tag !== null) {
                dollarTag = tag
                result += tag
                i += tag.length
                continue
            }
        }
        result += ch
        i++
    }
    return result
}

function parseEnumLabels(source: string): string[] {
    const labels: string[] = []
    const regex = /'((?:[^']|'')*)'/g
    let match = regex.exec(source)
    while (match !== null) {
        labels.push(match[1].replace(/''/g, "'"))
        match = regex.exec(source)
    }
    return labels
}

function classifyAlterColumnAction(
    qualified: QualifiedName,
    column: string,
    action: string
): StatementEffect {
    const typeMatch = RE_SET_DATA_TYPE.exec(action)
    if (typeMatch) {
        return {
            kind: "column-type",
            schema: qualified.schema,
            table: qualified.name,
            column: unquoteIdentifier(column),
            expectedUdt: normalizeExpectedType(typeMatch[1]),
        }
    }
    const defaultMatch = RE_SET_DEFAULT.exec(action)
    if (defaultMatch) {
        return {
            kind: "column-default",
            schema: qualified.schema,
            table: qualified.name,
            column: unquoteIdentifier(column),
            expectedDefault: defaultMatch[1].trim(),
        }
    }
    if (RE_DROP_NOT_NULL.test(action)) {
        return {
            kind: "column-nullable",
            schema: qualified.schema,
            table: qualified.name,
            column: unquoteIdentifier(column),
            nullable: true,
        }
    }
    if (RE_SET_NOT_NULL.test(action)) {
        return {
            kind: "column-nullable",
            schema: qualified.schema,
            table: qualified.name,
            column: unquoteIdentifier(column),
            nullable: false,
        }
    }
    return { kind: "opaque" }
}

export function classifyStatement(raw: string): StatementEffect {
    const stripped = stripComments(raw).trim()
    if (stripped.length === 0) return { kind: "opaque" }
    const sql = stripped

    const createType = RE_CREATE_TYPE.exec(sql)
    if (createType) {
        const qualified = parseQualifiedName(createType[1])
        return {
            kind: "create-type",
            schema: qualified.schema,
            name: qualified.name,
            labels: parseEnumLabels(createType[2]),
        }
    }

    const addEnumValue = RE_ADD_ENUM_VALUE.exec(sql)
    if (addEnumValue) {
        const qualified = parseQualifiedName(addEnumValue[1])
        return {
            kind: "add-enum-value",
            schema: qualified.schema,
            name: qualified.name,
            label: addEnumValue[2].replace(/''/g, "'"),
        }
    }

    const createTable = RE_CREATE_TABLE.exec(sql)
    if (createTable) {
        const qualified = parseQualifiedName(createTable[1])
        return { kind: "create-table", schema: qualified.schema, name: qualified.name }
    }

    const createIndex = RE_CREATE_INDEX.exec(sql)
    if (createIndex) {
        const indexName = parseQualifiedName(createIndex[1])
        const table = parseQualifiedName(createIndex[2])
        return {
            kind: "create-index",
            schema: indexName.schema,
            name: indexName.name,
            table,
        }
    }

    const createExtension = RE_CREATE_EXTENSION.exec(sql)
    if (createExtension) {
        return {
            kind: "create-extension",
            name: unquoteIdentifier(createExtension[1]),
        }
    }

    const createFunction = RE_CREATE_FUNCTION.exec(sql)
    if (createFunction) {
        const qualified = parseQualifiedName(createFunction[1])
        return {
            kind: "create-function",
            schema: qualified.schema,
            name: qualified.name,
        }
    }

    const addConstraint = RE_ADD_CONSTRAINT.exec(sql)
    if (addConstraint) {
        const qualified = parseQualifiedName(addConstraint[1])
        return {
            kind: "add-constraint",
            schema: qualified.schema,
            table: qualified.name,
            name: unquoteIdentifier(addConstraint[2]),
        }
    }

    const dropConstraint = RE_DROP_CONSTRAINT.exec(sql)
    if (dropConstraint) {
        const qualified = parseQualifiedName(dropConstraint[1])
        return {
            kind: "drop-constraint",
            schema: qualified.schema,
            table: qualified.name,
            name: unquoteIdentifier(dropConstraint[2]),
        }
    }

    const dropColumn = RE_DROP_COLUMN.exec(sql)
    if (dropColumn) {
        const qualified = parseQualifiedName(dropColumn[1])
        return {
            kind: "drop-column",
            schema: qualified.schema,
            table: qualified.name,
            column: unquoteIdentifier(dropColumn[2]),
        }
    }

    const addColumn = RE_ADD_COLUMN.exec(sql)
    if (addColumn) {
        const qualified = parseQualifiedName(addColumn[1])
        return {
            kind: "add-column",
            schema: qualified.schema,
            table: qualified.name,
            column: unquoteIdentifier(addColumn[2]),
        }
    }

    const alterColumn = RE_ALTER_COLUMN.exec(sql)
    if (alterColumn) {
        const qualified = parseQualifiedName(alterColumn[1])
        return classifyAlterColumnAction(
            qualified,
            alterColumn[2],
            alterColumn[3].trim()
        )
    }

    const dropTable = RE_DROP_TABLE.exec(sql)
    if (dropTable) {
        const qualified = parseQualifiedName(dropTable[1])
        return { kind: "drop-table", schema: qualified.schema, name: qualified.name }
    }

    const dropType = RE_DROP_TYPE.exec(sql)
    if (dropType) {
        const qualified = parseQualifiedName(dropType[1])
        return { kind: "drop-type", schema: qualified.schema, name: qualified.name }
    }

    const dropIndex = RE_DROP_INDEX.exec(sql)
    if (dropIndex) {
        const qualified = parseQualifiedName(dropIndex[1])
        return { kind: "drop-index", schema: qualified.schema, name: qualified.name }
    }

    const dropFunction = RE_DROP_FUNCTION.exec(sql)
    if (dropFunction) {
        const qualified = parseQualifiedName(dropFunction[1])
        return {
            kind: "drop-function",
            schema: qualified.schema,
            name: qualified.name,
        }
    }

    // Any shape we do not model is opaque rather than guessed.
    return { kind: "opaque" }
}

export function parseMigration(meta: MigrationMeta): ParsedMigration {
    const statements: ParsedStatement[] = []
    for (const chunk of meta.sql) {
        for (const raw of splitStatements(chunk)) {
            const stripped = stripComments(raw).trim()
            if (stripped.length === 0) continue
            statements.push({ raw, effect: classifyStatement(raw) })
        }
    }
    const additiveOnly = statements.every(
        (statement) =>
            statement.effect.kind !== "opaque" &&
            !statement.effect.kind.startsWith("drop-")
    )
    return { statements, additiveOnly }
}

function tableKey(schema: string, name: string): string {
    return `${schema}.${name}`
}

function requirementKey(requirement: SchemaRequirement): string {
    switch (requirement.kind) {
        case "type":
            return `type:${requirement.schema}.${requirement.name}`
        case "table":
            return `table:${requirement.schema}.${requirement.name}`
        case "index":
            return `index:${requirement.schema}.${requirement.name}`
        case "column":
            return `column:${requirement.schema}.${requirement.table}.${requirement.column}`
        case "constraint":
            return `constraint:${requirement.schema}.${requirement.table}.${requirement.name}`
        case "function":
            return `function:${requirement.schema}.${requirement.name}`
        case "extension":
            return `extension:${requirement.name}`
        case "column-type":
            return `coltype:${requirement.schema}.${requirement.table}.${requirement.column}`
        case "column-default":
            return `coldefault:${requirement.schema}.${requirement.table}.${requirement.column}`
        case "column-nullable":
            return `colnullable:${requirement.schema}.${requirement.table}.${requirement.column}`
    }
}

function effectToRequirement(effect: StatementEffect): SchemaRequirement | null {
    switch (effect.kind) {
        case "create-type":
            return {
                kind: "type",
                schema: effect.schema,
                name: effect.name,
                labels: effect.labels,
            }
        case "create-table":
            return { kind: "table", schema: effect.schema, name: effect.name }
        case "create-index":
            return { kind: "index", schema: effect.schema, name: effect.name }
        case "create-extension":
            return { kind: "extension", name: effect.name }
        case "create-function":
            return { kind: "function", schema: effect.schema, name: effect.name }
        case "add-column":
            return {
                kind: "column",
                schema: effect.schema,
                table: effect.table,
                column: effect.column,
            }
        case "add-constraint":
            return {
                kind: "constraint",
                schema: effect.schema,
                table: effect.table,
                name: effect.name,
            }
        case "column-type":
            return {
                kind: "column-type",
                schema: effect.schema,
                table: effect.table,
                column: effect.column,
                expectedUdt: effect.expectedUdt,
            }
        case "column-default":
            return {
                kind: "column-default",
                schema: effect.schema,
                table: effect.table,
                column: effect.column,
                expectedDefault: effect.expectedDefault,
            }
        case "column-nullable":
            return {
                kind: "column-nullable",
                schema: effect.schema,
                table: effect.table,
                column: effect.column,
                nullable: effect.nullable,
            }
        default:
            return null
    }
}

function dropRequirement(effect: StatementEffect): SchemaRequirement | null {
    switch (effect.kind) {
        case "drop-table":
            return { kind: "table", schema: effect.schema, name: effect.name }
        case "drop-column":
            return {
                kind: "column",
                schema: effect.schema,
                table: effect.table,
                column: effect.column,
            }
        case "drop-constraint":
            return {
                kind: "constraint",
                schema: effect.schema,
                table: effect.table,
                name: effect.name,
            }
        case "drop-type":
            return { kind: "type", schema: effect.schema, name: effect.name, labels: [] }
        case "drop-index":
            return { kind: "index", schema: effect.schema, name: effect.name }
        case "drop-function":
            return { kind: "function", schema: effect.schema, name: effect.name }
        default:
            return null
    }
}

function removeTableDependents(
    state: NetSchemaState,
    schema: string,
    table: string
): void {
    const columnPrefix = `column:${schema}.${table}.`
    const typePrefix = `coltype:${schema}.${table}.`
    const defaultPrefix = `coldefault:${schema}.${table}.`
    const nullablePrefix = `colnullable:${schema}.${table}.`
    const constraintPrefix = `constraint:${schema}.${table}.`
    for (const key of [...state.present.keys()]) {
        if (
            key.startsWith(columnPrefix) ||
            key.startsWith(typePrefix) ||
            key.startsWith(defaultPrefix) ||
            key.startsWith(nullablePrefix) ||
            key.startsWith(constraintPrefix)
        ) {
            state.present.delete(key)
        }
    }
    for (const key of [...state.absent.keys()]) {
        if (
            key.startsWith(columnPrefix) ||
            key.startsWith(typePrefix) ||
            key.startsWith(defaultPrefix) ||
            key.startsWith(nullablePrefix) ||
            key.startsWith(constraintPrefix)
        ) {
            state.absent.delete(key)
        }
    }
    const droppedTableId = tableKey(schema, table)
    for (const [indexKey, indexTable] of [...state.indexTables.entries()]) {
        if (indexTable === droppedTableId) {
            state.indexTables.delete(indexKey)
            state.present.delete(indexKey)
            state.absent.delete(indexKey)
        }
    }
}

function applyEffectToState(state: NetSchemaState, effect: StatementEffect): void {
    if (effect.kind === "opaque") return
    if (effect.kind === "add-enum-value") {
        const key = `type:${effect.schema}.${effect.name}`
        const existing = state.present.get(key)
        if (existing && existing.kind === "type") {
            if (!existing.labels.includes(effect.label)) {
                state.present.set(key, {
                    ...existing,
                    labels: [...existing.labels, effect.label],
                })
            }
        } else {
            // A standalone ADD VALUE names an enum created by an earlier
            // migration; require the type and the added label to exist.
            state.present.set(key, {
                kind: "type",
                schema: effect.schema,
                name: effect.name,
                labels: [effect.label],
            })
        }
        return
    }

    if (effect.kind.startsWith("drop-")) {
        const requirement = dropRequirement(effect)
        if (!requirement) return
        const key = requirementKey(requirement)
        state.present.delete(key)
        state.absent.set(key, requirement)
        if (effect.kind === "drop-table") {
            removeTableDependents(state, effect.schema, effect.name)
            // Re-add the table absence after cascade cleanup.
            state.absent.set(key, requirement)
        }
        if (effect.kind === "drop-column") {
            const base = `${effect.schema}.${effect.table}.${effect.column}`
            state.present.delete(`coltype:${base}`)
            state.present.delete(`coldefault:${base}`)
            state.present.delete(`colnullable:${base}`)
            state.absent.delete(`coltype:${base}`)
            state.absent.delete(`coldefault:${base}`)
            state.absent.delete(`colnullable:${base}`)
            state.absent.set(key, requirement)
        }
        if (effect.kind === "drop-index") {
            state.indexTables.delete(key)
        }
        return
    }

    const requirement = effectToRequirement(effect)
    if (!requirement) return
    const key = requirementKey(requirement)
    state.present.set(key, requirement)
    state.absent.delete(key)
    if (effect.kind === "create-index") {
        state.indexTables.set(
            key,
            tableKey(effect.table.schema, effect.table.name)
        )
    }
}

export function netSingleState(parsed: ParsedMigration): NetSchemaState {
    const state: NetSchemaState = {
        present: new Map(),
        absent: new Map(),
        indexTables: new Map(),
    }
    for (const statement of parsed.statements) {
        applyEffectToState(state, statement.effect)
    }
    return state
}

function normalizeDefaultValue(value: string): string {
    return value.replace(/\s+/g, " ").trim().toLowerCase()
}

function requirementSatisfied(
    requirement: SchemaRequirement,
    metadata: SchemaMetadata
): boolean {
    switch (requirement.kind) {
        case "type": {
            const actual = metadata.enums.get(
                `${requirement.schema}.${requirement.name}`
            )
            if (!actual) return false
            return requirement.labels.every((label) => actual.has(label))
        }
        case "table":
            return metadata.relations.has(`${requirement.schema}.${requirement.name}`)
        case "index":
            return metadata.indexes.has(`${requirement.schema}.${requirement.name}`)
        case "column":
            return metadata.columns.has(
                `${requirement.schema}.${requirement.table}.${requirement.column}`
            )
        case "constraint":
            return metadata.constraints.has(
                `${requirement.schema}.${requirement.table}.${requirement.name}`
            )
        case "function":
            return metadata.functions.has(`${requirement.schema}.${requirement.name}`)
        case "extension":
            return metadata.extensions.has(requirement.name.toLowerCase())
        case "column-type": {
            const column = metadata.columns.get(
                `${requirement.schema}.${requirement.table}.${requirement.column}`
            )
            return column !== undefined && column.udtName === requirement.expectedUdt
        }
        case "column-default": {
            const column = metadata.columns.get(
                `${requirement.schema}.${requirement.table}.${requirement.column}`
            )
            if (!column || column.defaultValue === null) return false
            const actual = normalizeDefaultValue(column.defaultValue)
            const expected = normalizeDefaultValue(requirement.expectedDefault)
            return actual.includes(expected) || expected.includes(actual)
        }
        case "column-nullable": {
            const column = metadata.columns.get(
                `${requirement.schema}.${requirement.table}.${requirement.column}`
            )
            if (!column) return false
            return column.notNull === !requirement.nullable
        }
    }
}

function requirementAbsent(
    requirement: SchemaRequirement,
    metadata: SchemaMetadata
): boolean {
    switch (requirement.kind) {
        case "type":
            return !metadata.enums.has(`${requirement.schema}.${requirement.name}`)
        case "table":
            return !metadata.relations.has(`${requirement.schema}.${requirement.name}`)
        case "index":
            return !metadata.indexes.has(`${requirement.schema}.${requirement.name}`)
        case "column":
            return !metadata.columns.has(
                `${requirement.schema}.${requirement.table}.${requirement.column}`
            )
        case "constraint":
            return !metadata.constraints.has(
                `${requirement.schema}.${requirement.table}.${requirement.name}`
            )
        case "function":
            return !metadata.functions.has(`${requirement.schema}.${requirement.name}`)
        case "extension":
            return !metadata.extensions.has(requirement.name.toLowerCase())
        case "column-type":
        case "column-default":
        case "column-nullable":
            return true
    }
}

export function evaluateNetState(
    state: NetSchemaState,
    metadata: SchemaMetadata
): boolean {
    if (state.present.size === 0 && state.absent.size === 0) return false
    if (state.present.size === 0 && metadata.relations.size === 0) {
        // An absence-only migration (for example one that only drops old
        // objects) would match a completely empty database vacuously. Require
        // some application schema to exist before treating absent objects as
        // proof that the drop happened.
        return false
    }
    for (const requirement of state.present.values()) {
        if (!requirementSatisfied(requirement, metadata)) return false
    }
    for (const requirement of state.absent.values()) {
        if (!requirementAbsent(requirement, metadata)) return false
    }
    return true
}

export function effectSatisfied(
    effect: StatementEffect,
    metadata: SchemaMetadata
): boolean {
    if (effect.kind === "opaque" || effect.kind.startsWith("drop-")) {
        return false
    }
    if (effect.kind === "add-enum-value") {
        const labels = metadata.enums.get(`${effect.schema}.${effect.name}`)
        return labels !== undefined && labels.has(effect.label)
    }
    const requirement = effectToRequirement(effect)
    if (!requirement) return false
    return requirementSatisfied(requirement, metadata)
}

export async function loadSchemaMetadata(
    client: Client
): Promise<SchemaMetadata> {
    const relations = await client.query<{ schema: string; name: string }>(
        `SELECT n.nspname AS schema, c.relname AS name
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'drizzle')
           AND c.relkind IN ('r', 'p', 'v', 'm', 'f')`
    )
    const indexes = await client.query<{ schema: string; name: string }>(
        `SELECT n.nspname AS schema, c.relname AS name
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'drizzle')
           AND c.relkind = 'i'`
    )
    const columns = await client.query<{
        schema: string
        table_name: string
        column_name: string
        udt_name: string
        not_null: boolean
        default_value: string | null
    }>(
        `SELECT n.nspname AS schema,
                c.relname AS table_name,
                a.attname AS column_name,
                t.typname AS udt_name,
                a.attnotnull AS not_null,
                pg_get_expr(d.adbin, d.adrelid) AS default_value
         FROM pg_attribute a
         JOIN pg_class c ON c.oid = a.attrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
         JOIN pg_type t ON t.oid = a.atttypid
         LEFT JOIN pg_attrdef d
           ON d.adrelid = a.attrelid AND d.adnum = a.attnum
         WHERE a.attnum > 0
           AND NOT a.attisdropped
           AND n.nspname NOT IN ('pg_catalog', 'information_schema', 'drizzle')
           AND c.relkind IN ('r', 'p', 'v', 'm', 'f')`
    )
    const enums = await client.query<{
        schema: string
        name: string
        label: string | null
    }>(
        `SELECT n.nspname AS schema, t.typname AS name, e.enumlabel AS label
         FROM pg_type t
         JOIN pg_namespace n ON n.oid = t.typnamespace
         LEFT JOIN pg_enum e ON e.enumtypid = t.oid
         WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'drizzle')
           AND t.typtype = 'e'`
    )
    const constraints = await client.query<{
        schema: string
        table_name: string
        name: string
    }>(
        `SELECT n.nspname AS schema, c.relname AS table_name, con.conname AS name
         FROM pg_constraint con
         JOIN pg_class c ON c.oid = con.conrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'drizzle')`
    )
    const functions = await client.query<{ schema: string; name: string }>(
        `SELECT n.nspname AS schema, p.proname AS name
         FROM pg_proc p
         JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'drizzle')`
    )
    const extensions = await client.query<{ name: string }>(
        `SELECT extname AS name FROM pg_extension`
    )

    const metadata: SchemaMetadata = {
        relations: new Set(
            relations.rows.map((row) => `${row.schema}.${row.name}`)
        ),
        indexes: new Set(indexes.rows.map((row) => `${row.schema}.${row.name}`)),
        columns: new Map(),
        enums: new Map(),
        constraints: new Set(
            constraints.rows.map(
                (row) => `${row.schema}.${row.table_name}.${row.name}`
            )
        ),
        functions: new Set(
            functions.rows.map((row) => `${row.schema}.${row.name}`)
        ),
        extensions: new Set(extensions.rows.map((row) => row.name)),
    }

    for (const row of columns.rows) {
        metadata.columns.set(`${row.schema}.${row.table_name}.${row.column_name}`, {
            udtName: row.udt_name,
            notNull: row.not_null,
            defaultValue: row.default_value,
        })
    }
    for (const row of enums.rows) {
        const key = `${row.schema}.${row.name}`
        let labels = metadata.enums.get(key)
        if (!labels) {
            labels = new Set()
            metadata.enums.set(key, labels)
        }
        if (row.label !== null) labels.add(row.label)
    }

    return metadata
}
