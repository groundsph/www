#!/usr/bin/env bun
/**
 * Expand Better Auth's `user` table with the profile columns, backfill them from
 * `profiles`, and leave both tables populated and in agreement.
 *
 * This is the additive expand step described in the identity-migration spec.
 * The migration journal is a partial record, so this is not a journal replay:
 * the statements below are the diff between the TypeScript Drizzle schema and
 * the live database, limited to the profile columns. Nothing is dropped and
 * `profiles` keeps serving the website.
 *
 * `display_name` and `avatar_url` are not duplicated as new columns; they map
 * onto Better Auth's `name` and `image`. `username`, `role` and the remaining
 * profile data are copied column by column. `username` becomes unique once
 * every existing row has been backfilled; the create hook populates new accounts
 * with the same rules (the column stays nullable because Better Auth inserts the
 * core user row before the hook runs).
 *
 * Dry run by default; pass --apply to write.
 *
 * Usage:
 *   DATABASE_URL=... bun run scripts/expand-profile-columns.ts
 *   DATABASE_URL=... bun run scripts/expand-profile-columns.ts --apply
 */
import { config } from "dotenv"
config({ path: ".env.local", quiet: true })

import { Client } from "pg"
import {
    PROFILE_COLUMN_PAIRS,
    USER_PROFILE_COLUMN_DDL,
    buildBackfillAssignmentSql,
    buildMismatchPredicateSql,
} from "@/utils/database/profile-expansion"

const APPLY = process.argv.includes("--apply")

const connectionString = process.env.DATABASE_URL
if (!connectionString) {
    console.error("DATABASE_URL is required")
    process.exit(1)
}

const client = new Client({ connectionString })
await client.connect()

async function existingUserColumns(): Promise<Set<string>> {
    const result = await client.query<{ column_name: string }>(
        `select column_name
         from information_schema.columns
         where table_schema = 'public' and table_name = 'user'`
    )
    return new Set(result.rows.map((row) => row.column_name))
}

async function existingProfileColumns(): Promise<Set<string>> {
    const result = await client.query<{ column_name: string }>(
        `select column_name
         from information_schema.columns
         where table_schema = 'public' and table_name = 'profiles'`
    )
    return new Set(result.rows.map((row) => row.column_name))
}

async function hasUsernameUniqueConstraint(): Promise<boolean> {
    const result = await client.query<{ exists: boolean }>(
        `select exists (
            select 1
            from pg_constraint
            where conrelid = '"user"'::regclass
              and conname = 'user_username_unique'
              and contype = 'u'
        ) as exists`
    )
    return Boolean(result.rows[0]?.exists)
}

async function readCounts() {
    const result = await client.query<{
        users: string
        profiles: string
        without_profile: string
        mismatched: string
        null_usernames: string
    }>(
        `select
            (select count(*)::text from "user") as users,
            (select count(*)::text from profiles) as profiles,
            (select count(*)::text
             from "user" u
             left join profiles p on p.id = u.id
             where p.id is null) as without_profile,
            (select count(*)::text
             from "user" u
             join profiles p on p.id = u.id
             where ${buildMismatchPredicateSql()}) as mismatched,
            (select count(*)::text from "user" where username is null) as null_usernames`
    )
    return result.rows[0]!
}

try {
    const database = await client.query<{ database: string }>(
        "select current_database() as database"
    )
    console.log(`Target database: ${database.rows[0]?.database}`)

    const profileColumnSet = await existingProfileColumns()
    const missingProfileColumns = PROFILE_COLUMN_PAIRS.filter(
        (pair) => !profileColumnSet.has(pair.profileColumn)
    ).map((pair) => pair.profileColumn)
    if (missingProfileColumns.length > 0) {
        throw new Error(
            `The "profiles" table is missing columns: ${missingProfileColumns.join(", ")}`
        )
    }

    const beforeColumns = await existingUserColumns()
    const missingColumns = USER_PROFILE_COLUMN_DDL.filter(
        (definition) => !beforeColumns.has(definition.column)
    ).map((definition) => definition.column)
    const hasUnique = await hasUsernameUniqueConstraint()

    console.log(
        `Missing user profile columns: ${missingColumns.length}` +
            (missingColumns.length > 0 ? ` (${missingColumns.join(", ")})` : "")
    )
    console.log(`Username unique constraint present: ${hasUnique ? "yes" : "no"}`)

    if (missingColumns.length > 0 && !APPLY) {
        console.log("Dry run — pass --apply to add the columns and backfill.")
        process.exitCode = 0
    } else {
        if (missingColumns.length > 0) {
            await client.query("begin")
            try {
                for (const definition of USER_PROFILE_COLUMN_DDL) {
                    if (!missingColumns.includes(definition.column)) continue
                    await client.query(
                        `alter table "user" add column if not exists ${definition.ddl}`
                    )
                }
                await client.query("commit")
                console.log(`Added ${missingColumns.length} profile column(s) to "user".`)
            } catch (error) {
                await client.query("rollback")
                throw error
            }
        }

        const before = await readCounts()
        console.log(
            `Users: ${before.users} · Profiles: ${before.profiles} · ` +
                `Users without a profile: ${before.without_profile} · ` +
                `Mismatched rows: ${before.mismatched}`
        )

        if (!APPLY) {
            console.log("Dry run — pass --apply to write these changes.")
            process.exitCode = 0
        } else {
            await client.query("begin")
            try {
                const assignment = buildBackfillAssignmentSql()
                const updated = await client.query(
                    `update "user" u
                     set
                        ${assignment}
                     from profiles p
                     where p.id = u.id`
                )

                const after = await readCounts()
                if (Number(after.mismatched) !== 0) {
                    throw new Error(
                        `Backfill left ${after.mismatched} mismatched rows; rolling back`
                    )
                }
                if (Number(after.null_usernames) !== 0) {
                    throw new Error(
                        `Backfill left ${after.null_usernames} rows without a username; rolling back`
                    )
                }

                if (!(await hasUsernameUniqueConstraint())) {
                    await client.query(
                        `alter table "user" add constraint "user_username_unique" unique ("username")`
                    )
                }

                await client.query("commit")
                console.log(
                    `Applied schema expansion and backfill to ${updated.rowCount ?? 0} account(s); ` +
                        "verified 0 mismatched rows and a unique username."
                )
            } catch (error) {
                await client.query("rollback")
                throw error
            }
        }
    }
} finally {
    await client.end()
}
