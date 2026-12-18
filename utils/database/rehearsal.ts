import fs from "node:fs"
import path from "node:path"
import type { Client } from "pg"

type Queryable = Pick<Client, "query">

export interface DatabaseCatalog {
    triggers: string[]
    functions: string[]
}

export interface ObjectSetDifference {
    onlyInFirst: string[]
    onlyInSecond: string[]
}

export interface DatabaseCatalogDiff {
    equal: boolean
    triggers: ObjectSetDifference
    functions: ObjectSetDifference
}

export interface RowCountDiff {
    equal: boolean
    mismatched: Array<{ table: string; expected: number; actual: number }>
    missingFromTarget: string[]
    extraInTarget: string[]
}

export interface MigrationHistory {
    exists: boolean
    rows: number
}

export interface RehearsalBackupManifest {
    format: 1
    createdAt: string
    backup: {
        fileName: string
        path: string
        sha256: string
        bytes: number
    }
    restore?: {
        fileName: string
        path: string
        sha256: string
        bytes: number
        omittedColumnVersionOptions: number
    }
    source: {
        database: string
        serverVersion: string
    }
    catalog: DatabaseCatalog
    rowCounts: Record<string, number>
    migrationHistory: MigrationHistory
}

function sortedUnique(values: string[]): string[] {
    return Array.from(new Set(values)).sort()
}

function diffSets(first: string[], second: string[]): ObjectSetDifference {
    const firstSet = new Set(first)
    const secondSet = new Set(second)
    return {
        onlyInFirst: sortedUnique(first).filter((entry) => !secondSet.has(entry)),
        onlyInSecond: sortedUnique(second).filter((entry) => !firstSet.has(entry)),
    }
}

export function diffCatalogs(
    production: DatabaseCatalog,
    rehearsal: DatabaseCatalog
): DatabaseCatalogDiff {
    const triggers = diffSets(production.triggers, rehearsal.triggers)
    const functions = diffSets(production.functions, rehearsal.functions)
    return {
        equal:
            triggers.onlyInFirst.length === 0 &&
            triggers.onlyInSecond.length === 0 &&
            functions.onlyInFirst.length === 0 &&
            functions.onlyInSecond.length === 0,
        triggers,
        functions,
    }
}

export function formatCatalogDifference(
    _production: DatabaseCatalog,
    _rehearsal: DatabaseCatalog,
    diff: DatabaseCatalogDiff
): string {
    if (diff.equal) return ""

    const lines: string[] = []
    for (const entry of diff.triggers.onlyInFirst) {
        lines.push(`trigger missing from rehearsal: ${entry}`)
    }
    for (const entry of diff.triggers.onlyInSecond) {
        lines.push(`extra trigger in rehearsal: ${entry}`)
    }
    for (const entry of diff.functions.onlyInFirst) {
        lines.push(`function missing from rehearsal: ${entry}`)
    }
    for (const entry of diff.functions.onlyInSecond) {
        lines.push(`extra function in rehearsal: ${entry}`)
    }
    return lines.join("\n")
}

export async function readDatabaseCatalog(
    client: Queryable
): Promise<DatabaseCatalog> {
    const triggers = await client.query<{ name: string }>(`
        select n.nspname || '.' || c.relname || '.' || t.tgname as name
        from pg_trigger t
        join pg_class c on c.oid = t.tgrelid
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and not t.tgisinternal
        order by 1
    `)
    const functions = await client.query<{ signature: string }>(`
        select n.nspname || '.' || p.proname || '(' ||
               pg_get_function_identity_arguments(p.oid) || ')' as signature
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
        left join pg_depend d
            on d.classid = 'pg_proc'::regclass
           and d.objid = p.oid
           and d.deptype = 'e'
        where n.nspname = 'public' and d.objid is null
        order by 1
    `)

    return {
        triggers: sortedUnique(triggers.rows.map((row) => row.name)),
        functions: sortedUnique(functions.rows.map((row) => row.signature)),
    }
}

function quoteIdentifier(identifier: string): string {
    return `"${identifier.replace(/"/g, '""')}"`
}

export async function readRowCounts(
    client: Queryable
): Promise<Record<string, number>> {
    const tables = await client.query<{ table_name: string }>(`
        select table_name
        from information_schema.tables
        where table_schema = 'public' and table_type = 'BASE TABLE'
        order by table_name
    `)
    const names = tables.rows.map((row) => row.table_name)
    if (names.length === 0) return {}

    const selects = names.map(
        (name) =>
            `select '${name.replace(/'/g, "''")}' as table_name, count(*)::bigint as row_count from public.${quoteIdentifier(name)}`
    )
    const counts = await client.query<{ table_name: string; row_count: string }>(
        `${selects.join("\nunion all\n")}\norder by table_name`
    )
    const result: Record<string, number> = {}
    for (const row of counts.rows) {
        result[row.table_name] = Number(row.row_count)
    }
    return result
}

export function diffRowCounts(
    expected: Record<string, number>,
    actual: Record<string, number>
): RowCountDiff {
    const expectedTables = Object.keys(expected).sort()
    const actualTables = Object.keys(actual).sort()
    const expectedSet = new Set(expectedTables)
    const actualSet = new Set(actualTables)

    const mismatched = expectedTables
        .filter((table) => actualSet.has(table) && expected[table] !== actual[table])
        .map((table) => ({
            table,
            expected: expected[table],
            actual: actual[table],
        }))
    const missingFromTarget = expectedTables.filter((table) => !actualSet.has(table))
    const extraInTarget = actualTables.filter((table) => !expectedSet.has(table))

    return {
        equal:
            mismatched.length === 0 &&
            missingFromTarget.length === 0 &&
            extraInTarget.length === 0,
        mismatched,
        missingFromTarget,
        extraInTarget,
    }
}

export function formatRowCountDifference(
    _expected: Record<string, number>,
    diff: RowCountDiff
): string {
    if (diff.equal) return ""
    const lines = [
        ...diff.mismatched.map(
            (row) => `${row.table}: expected ${row.expected}, got ${row.actual}`
        ),
        ...diff.missingFromTarget.map(
            (table) => `missing table in rehearsal: ${table}`
        ),
        ...diff.extraInTarget.map((table) => `extra table in rehearsal: ${table}`),
    ]
    return lines.join("\n")
}

export async function readMigrationHistory(
    client: Queryable
): Promise<MigrationHistory> {
    const existence = await client.query<{ table_name: string | null }>(
        `select to_regclass('drizzle.__drizzle_migrations')::text as table_name`
    )
    if (!existence.rows[0]?.table_name) {
        return { exists: false, rows: 0 }
    }
    const count = await client.query<{ count: string }>(
        `select count(*)::text as count from drizzle.__drizzle_migrations`
    )
    return { exists: true, rows: Number(count.rows[0]?.count ?? 0) }
}

export async function readServerIdentity(
    client: Queryable
): Promise<{ database: string; serverVersion: string }> {
    const result = await client.query<{ database: string; server_version: string }>(
        `select current_database() as database, version() as server_version`
    )
    const row = result.rows[0]
    if (!row) throw new Error("Could not read database identity")
    return { database: row.database, serverVersion: row.server_version }
}

export function parseRehearsalBackupManifest(
    value: unknown
): RehearsalBackupManifest {
    if (!value || typeof value !== "object") {
        throw new Error("Rehearsal backup manifest is not an object")
    }
    const candidate = value as Partial<RehearsalBackupManifest>
    if (
        candidate.format !== 1 ||
        !candidate.backup?.fileName ||
        !candidate.backup?.sha256 ||
        typeof candidate.rowCounts !== "object" ||
        !candidate.catalog ||
        !Array.isArray(candidate.catalog.triggers) ||
        !Array.isArray(candidate.catalog.functions) ||
        !candidate.migrationHistory
    ) {
        throw new Error("Rehearsal backup manifest is missing required fields")
    }
    return candidate as RehearsalBackupManifest
}

export function readRehearsalBackupManifest(
    filePath: string
): RehearsalBackupManifest {
    return parseRehearsalBackupManifest(
        JSON.parse(fs.readFileSync(filePath, "utf8"))
    )
}

export function findLatestManifest(directory: string): string | null {
    if (!fs.existsSync(directory)) return null
    const manifests = fs
        .readdirSync(directory)
        .filter((name) => name.endsWith(".manifest.json"))
        .map((name) => path.join(directory, name))
    if (manifests.length === 0) return null
    manifests.sort((a, b) => {
        const aTime = fs.statSync(a).mtimeMs
        const bTime = fs.statSync(b).mtimeMs
        return bTime - aTime || b.localeCompare(a)
    })
    return manifests[0]
}
