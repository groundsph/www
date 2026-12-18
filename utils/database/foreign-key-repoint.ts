import type { Client } from "pg"

type Queryable = Pick<Client, "query">

export type ForeignKeyAction =
    | "NO ACTION"
    | "RESTRICT"
    | "CASCADE"
    | "SET NULL"
    | "SET DEFAULT"

export interface ForeignKeyConstraint {
    name: string
    table: string
    column: string
    referencedTable: string
    referencedColumn: string
    onDelete: ForeignKeyAction
    onUpdate: ForeignKeyAction
}

const ACTION_BY_CODE: Record<string, ForeignKeyAction> = {
    a: "NO ACTION",
    r: "RESTRICT",
    c: "CASCADE",
    n: "SET NULL",
    d: "SET DEFAULT",
}

export function foreignKeyActionFromCode(code: string): ForeignKeyAction {
    const action = ACTION_BY_CODE[code]
    if (!action) {
        throw new Error(`Unknown foreign key action code: ${code}`)
    }
    return action
}

export function foreignKeyKey(
    foreignKey: Pick<ForeignKeyConstraint, "table" | "column">
): string {
    return `${foreignKey.table}.${foreignKey.column}`
}

export function repointedConstraintName(
    foreignKey: Pick<
        ForeignKeyConstraint,
        "table" | "column" | "referencedColumn"
    >,
    targetTable = "user"
): string {
    return `${foreignKey.table}_${foreignKey.column}_${targetTable}_${foreignKey.referencedColumn}_fk`
}

function quoteIdentifier(identifier: string): string {
    return `"${identifier.replace(/"/g, '""')}"`
}

export function buildRepointStatements(
    foreignKeys: ForeignKeyConstraint[],
    targetTable = "user"
): string[] {
    const statements: string[] = []
    for (const foreignKey of foreignKeys) {
        const table = `"public".${quoteIdentifier(foreignKey.table)}`
        const oldName = quoteIdentifier(foreignKey.name)
        const newName = quoteIdentifier(
            repointedConstraintName(foreignKey, targetTable)
        )
        const column = quoteIdentifier(foreignKey.column)
        const target = `"public".${quoteIdentifier(targetTable)}`
        const targetColumn = quoteIdentifier(foreignKey.referencedColumn)

        statements.push(
            `alter table ${table} drop constraint ${oldName}`
        )
        statements.push(
            `alter table ${table} add constraint ${newName} foreign key (${column}) references ${target} (${targetColumn}) on delete ${foreignKey.onDelete} on update ${foreignKey.onUpdate}`
        )
    }
    return statements
}

export async function readForeignKeysReferencing(
    client: Queryable,
    referencedTable: string,
    schemaName = "public"
): Promise<ForeignKeyConstraint[]> {
    const result = await client.query<{
        name: string
        table_name: string
        column_name: string
        referenced_table: string
        referenced_column: string
        delete_code: string
        update_code: string
    }>(
        `select
            c.conname as name,
            t.relname as table_name,
            a.attname as column_name,
            r.relname as referenced_table,
            ra.attname as referenced_column,
            c.confdeltype as delete_code,
            c.confupdtype as update_code
         from pg_constraint c
         join pg_class t on t.oid = c.conrelid
         join pg_namespace tn on tn.oid = t.relnamespace
         join pg_attribute a on a.attrelid = t.oid and a.attnum = c.conkey[1]
         join pg_class r on r.oid = c.confrelid
         join pg_namespace rn on rn.oid = r.relnamespace
         join pg_attribute ra on ra.attrelid = r.oid and ra.attnum = c.confkey[1]
         where c.contype = 'f'
           and tn.nspname = $1
           and rn.nspname = $1
           and r.relname = $2
         order by t.relname, a.attname, c.conname`,
        [schemaName, referencedTable]
    )
    return result.rows.map((row) => ({
        name: row.name,
        table: row.table_name,
        column: row.column_name,
        referencedTable: row.referenced_table,
        referencedColumn: row.referenced_column,
        onDelete: foreignKeyActionFromCode(row.delete_code),
        onUpdate: foreignKeyActionFromCode(row.update_code),
    }))
}
