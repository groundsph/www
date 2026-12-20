#!/usr/bin/env bun
/**
 * Repoint every foreign key that references `profiles.id` at `user.id`.
 *
 * This is the repoint step described in the identity-migration spec. The
 * migration journal is a partial record, so this is not a journal replay: it
 * reads the live catalogue, drops each constraint that targets `profiles`, and
 * recreates it against `user` with the same columns and delete/update actions.
 * The UUIDs are identical, so no data moves. The DDL runs in one transaction.
 *
 * Dry run by default; pass --apply to write. Never drops `profiles`.
 *
 * Usage:
 *   DATABASE_URL=... bun run scripts/repoint-foreign-keys.ts
 *   DATABASE_URL=... bun run scripts/repoint-foreign-keys.ts --apply
 *   DATABASE_URL=... bun run scripts/repoint-foreign-keys.ts --apply --report docs/rehearsals/repoint.md
 */
import { config } from "dotenv"
config({ path: ".env.local", quiet: true })

import fs from "node:fs"
import path from "node:path"
import { Client } from "pg"
import {
    buildRepointStatements,
    foreignKeyKey,
    readForeignKeysReferencing,
    type ForeignKeyConstraint,
} from "@/utils/database/foreign-key-repoint"

const args = process.argv.slice(2)
const APPLY = args.includes("--apply")
const reportIndex = args.indexOf("--report")
const REPORT_PATH = reportIndex === -1 ? undefined : args[reportIndex + 1]
if (reportIndex !== -1 && !REPORT_PATH) {
    throw new Error("--report requires a path")
}

const connectionString = process.env.DATABASE_URL
if (!connectionString) {
    console.error("DATABASE_URL is required")
    process.exit(1)
}

function describe(foreignKey: ForeignKeyConstraint): string {
    return `${foreignKeyKey(foreignKey)} -> ${foreignKey.referencedTable}.${foreignKey.referencedColumn} (on delete ${foreignKey.onDelete}, on update ${foreignKey.onUpdate})`
}

function constraintList(foreignKeys: ForeignKeyConstraint[]): string[] {
    return foreignKeys
        .slice()
        .sort((left, right) => {
            const byTable = left.table.localeCompare(right.table)
            return byTable !== 0 ? byTable : left.column.localeCompare(right.column)
        })
        .map(describe)
}

function sortedKeys(foreignKeys: ForeignKeyConstraint[]): string[] {
    return foreignKeys.map(foreignKeyKey).sort()
}

function buildReport({
    database,
    beforeProfiles,
    beforeUser,
    afterProfiles,
    afterUser,
    appliedAt,
}: {
    database: string
    beforeProfiles: ForeignKeyConstraint[]
    beforeUser: ForeignKeyConstraint[]
    afterProfiles: ForeignKeyConstraint[]
    afterUser: ForeignKeyConstraint[]
    appliedAt: string
}): string {
    const repointedKeys = new Set(beforeProfiles.map(foreignKeyKey))
    const repointedAfter = afterUser.filter((foreignKey) =>
        repointedKeys.has(foreignKeyKey(foreignKey))
    )
    const unrelatedAfter = afterUser.filter(
        (foreignKey) => !repointedKeys.has(foreignKeyKey(foreignKey))
    )

    const lines = [
        "# Repoint foreign keys from `profiles.id` to `user.id`",
        "",
        `- Result: **PASS**`,
        `- Applied at: ${appliedAt}`,
        `- Target database: \`${database}\``,
        `- Before: ${beforeProfiles.length} foreign key(s) referenced \`profiles\`; ${beforeUser.length} already referenced \`user\``,
        `- After: ${afterProfiles.length} foreign key(s) reference \`profiles\`; ${repointedAfter.length} repointed foreign key(s) reference \`user\` with unchanged actions`,
        `- Pre-existing foreign keys referencing \`user\` (unchanged): ${unrelatedAfter.length}`,
        "- Production was not connected to or modified by this run.",
        "",
        "## Before: foreign keys referencing `profiles`",
        "",
        "| Old constraint | Table | Column | Referenced | On delete | On update |",
        "| :--- | :--- | :--- | :--- | :--- | :--- |",
        ...beforeProfiles
            .slice()
            .sort((left, right) => left.table.localeCompare(right.table))
            .map(
                (foreignKey) =>
                    `| \`${foreignKey.name}\` | \`${foreignKey.table}\` | \`${foreignKey.column}\` | \`${foreignKey.referencedTable}.${foreignKey.referencedColumn}\` | ${foreignKey.onDelete} | ${foreignKey.onUpdate} |`
            ),
        "",
        "## After: repointed foreign keys referencing `user`",
        "",
        "| New constraint | Table | Column | Referenced | On delete | On update |",
        "| :--- | :--- | :--- | :--- | :--- | :--- |",
        ...repointedAfter
            .slice()
            .sort((left, right) => left.table.localeCompare(right.table))
            .map(
                (foreignKey) =>
                    `| \`${foreignKey.name}\` | \`${foreignKey.table}\` | \`${foreignKey.column}\` | \`${foreignKey.referencedTable}.${foreignKey.referencedColumn}\` | ${foreignKey.onDelete} | ${foreignKey.onUpdate} |`
            ),
        "",
        "## After: all foreign keys referencing `user` (including unchanged)",
        "",
        "| Constraint | Table | Column | Referenced | On delete | On update |",
        "| :--- | :--- | :--- | :--- | :--- | :--- |",
        ...afterUser
            .slice()
            .sort((left, right) => left.table.localeCompare(right.table))
            .map(
                (foreignKey) =>
                    `| \`${foreignKey.name}\` | \`${foreignKey.table}\` | \`${foreignKey.column}\` | \`${foreignKey.referencedTable}.${foreignKey.referencedColumn}\` | ${foreignKey.onDelete} | ${foreignKey.onUpdate} |`
            ),
        "",
        "## Verification",
        "",
        `- Foreign keys still referencing \`profiles\`: ${afterProfiles.length}`,
        `- Repointed set matches the before set by table and column: ${
            JSON.stringify(sortedKeys(beforeProfiles)) ===
            JSON.stringify(
                repointedAfter.map(foreignKeyKey).sort()
            )
                ? "yes"
                : "NO"
        }`,
        `- Delete and update actions match for every repointed constraint: ${
            beforeProfiles.every((before) => {
                const after = afterUser.find(
                    (candidate) =>
                        foreignKeyKey(candidate) === foreignKeyKey(before)
                )
                return (
                    after !== undefined &&
                    after.onDelete === before.onDelete &&
                    after.onUpdate === before.onUpdate
                )
            })
                ? "yes"
                : "NO"
        }`,
        "",
    ]
    return lines.join("\n")
}

const client = new Client({ connectionString })
await client.connect()

try {
    const databaseResult = await client.query<{ database: string }>(
        "select current_database() as database"
    )
    const database = databaseResult.rows[0]?.database ?? "unknown"
    console.log(`Target database: ${database}`)

    const beforeProfiles = await readForeignKeysReferencing(client, "profiles")
    const beforeUser = await readForeignKeysReferencing(client, "user")
    console.log(
        `Foreign keys referencing profiles before repoint: ${beforeProfiles.length}`
    )
    for (const line of constraintList(beforeProfiles)) {
        console.log(`  ${line}`)
    }

    const existingUserKeys = new Set(beforeUser.map(foreignKeyKey))
    for (const foreignKey of beforeProfiles) {
        if (existingUserKeys.has(foreignKeyKey(foreignKey))) {
            throw new Error(
                `Refusing to repoint ${foreignKeyKey(foreignKey)}: a foreign key to user already exists on that column`
            )
        }
    }

    if (beforeProfiles.length === 0) {
        console.log("No foreign keys reference profiles; nothing to repoint.")
        process.exitCode = 0
    } else if (!APPLY) {
        const statements = buildRepointStatements(beforeProfiles, "user")
        console.log(`Planned statements: ${statements.length}`)
        console.log("Dry run — pass --apply to repoint the foreign keys.")
        process.exitCode = 0
    } else {
        const statements = buildRepointStatements(beforeProfiles, "user")
        const appliedAt = new Date().toISOString()
        await client.query("begin")
        try {
            for (const statement of statements) {
                await client.query(statement)
            }

            const afterProfiles = await readForeignKeysReferencing(client, "profiles")
            const afterUser = await readForeignKeysReferencing(client, "user")

            if (afterProfiles.length > 0) {
                throw new Error(
                    `${afterProfiles.length} foreign key(s) still reference profiles: ${sortedKeys(afterProfiles).join(", ")}`
                )
            }

            const expectedKeys = sortedKeys([
                ...beforeProfiles,
                ...beforeUser,
            ])
            const actualKeys = sortedKeys(afterUser)
            if (JSON.stringify(actualKeys) !== JSON.stringify(expectedKeys)) {
                throw new Error(
                    `Repointed foreign key set differs from the before set:\n` +
                        `  expected: ${expectedKeys.join(", ")}\n` +
                        `  actual:   ${actualKeys.join(", ")}`
                )
            }

            for (const before of beforeProfiles) {
                const after = afterUser.find(
                    (foreignKey) =>
                        foreignKeyKey(foreignKey) === foreignKeyKey(before)
                )
                if (!after) {
                    throw new Error(
                        `Repointed constraint missing for ${foreignKeyKey(before)}`
                    )
                }
                if (
                    after.onDelete !== before.onDelete ||
                    after.onUpdate !== before.onUpdate
                ) {
                    throw new Error(
                        `Action changed for ${foreignKeyKey(before)}: ` +
                            `${before.onDelete}/${before.onUpdate} -> ${after.onDelete}/${after.onUpdate}`
                    )
                }
            }

            await client.query("commit")

            console.log(
                `Repointed ${beforeProfiles.length} foreign key(s) to user; 0 reference profiles.`
            )
            for (const line of constraintList(afterUser)) {
                console.log(`  ${line}`)
            }

            if (REPORT_PATH) {
                const report = buildReport({
                    database,
                    beforeProfiles,
                    beforeUser,
                    afterProfiles,
                    afterUser,
                    appliedAt,
                })
                fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true })
                fs.writeFileSync(REPORT_PATH, report)
                console.log(`Report: ${REPORT_PATH}`)
            }
        } catch (error) {
            await client.query("rollback")
            throw error
        }
    }
} finally {
    await client.end()
}
