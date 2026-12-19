#!/usr/bin/env bun
/**
 * Apply the reviewed contract step (docs/migrations/2026-12-19-contract-drop-profiles.sql)
 * to the DEV database only.
 *
 * Refuses any connection URL whose database pathname is not exactly `dev`,
 * before opening a connection. Never connects to production.
 *
 * Dry run by default; pass --apply to execute inside a transaction and verify
 * the after-state before committing.
 *
 * Usage:
 *   DATABASE_URL=... bun run scripts/contract-drop-profiles.ts
 *   DATABASE_URL=... bun run scripts/contract-drop-profiles.ts --apply
 */
import { config } from "dotenv"
config({ path: ".env.local", quiet: true })

import fs from "node:fs"
import path from "node:path"
import { Client } from "pg"

const APPLY = process.argv.includes("--apply")
const SQL_PATH = path.join(
    process.cwd(),
    "docs",
    "migrations",
    "2026-12-19-contract-drop-profiles.sql"
)

const connectionString = process.env.DATABASE_URL
if (!connectionString) {
    console.error("DATABASE_URL is required")
    process.exit(1)
}

function databaseName(raw: string): string {
    let parsed: URL
    try {
        parsed = new URL(raw)
    } catch {
        throw new Error("DATABASE_URL is not a valid connection URL")
    }
    if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
        throw new Error("DATABASE_URL must use postgres:// or postgresql://")
    }
    return decodeURIComponent(parsed.pathname.replace(/^\//, ""))
}

const targetName = databaseName(connectionString)
if (targetName !== "dev") {
    console.error(
        `Refusing to run the contract drop against "${targetName || "(unnamed)"}": this script only targets the DEV database ("dev"). Production execution is deferred.`
    )
    process.exit(1)
}

async function inventory(client: Client) {
    const result = await client.query<{
        profiles_table: string | null
        auth_users: string | null
        vector_extension: string | null
        user_triggers: string
        profile_triggers: string
        functions: string
        profiles_fks: string
    }>(
        `select
            to_regclass('public.profiles')::text as profiles_table,
            to_regclass('auth.users')::text as auth_users,
            (select extname from pg_extension where extname = 'vector') as vector_extension,
            coalesce((
                select string_agg(tgname, ', ' order by tgname)
                from pg_trigger
                where not tgisinternal
                  and tgrelid = 'public."user"'::regclass
                  and tgname in ('on_auth_user_created', 'on_auth_user_deleted')
            ), '') as user_triggers,
            coalesce((
                select string_agg(tgname, ', ' order by tgname)
                from pg_trigger t
                join pg_class c on c.oid = t.tgrelid
                join pg_namespace n on n.oid = c.relnamespace
                where not t.tgisinternal
                  and n.nspname = 'public'
                  and c.relname = 'profiles'
            ), '') as profile_triggers,
            coalesce((
                select string_agg(proname, ', ' order by proname)
                from pg_proc p
                join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public'
                  and p.proname in (
                      'handle_new_user',
                      'handle_user_deleted',
                      'admin_get_stats',
                      'get_admin_stats',
                      'update_user_stats'
                  )
            ), '') as functions,
            (
                select count(*)::text
                from pg_constraint c
                join pg_class r on r.oid = c.confrelid
                join pg_namespace n on n.oid = r.relnamespace
                where c.contype = 'f'
                  and n.nspname = 'public'
                  and r.relname = 'profiles'
            ) as profiles_fks`
    )
    return result.rows[0]!
}

async function verifyAfterState(client: Client): Promise<string[]> {
    const failures: string[] = []
    const check = async (label: string, sql: string, expected: boolean) => {
        const result = await client.query<{ ok: boolean }>(sql)
        if (Boolean(result.rows[0]?.ok) !== expected) {
            failures.push(label)
        }
    }

    await check(
        "public.profiles still exists",
        "select to_regclass('public.profiles') is null as ok",
        true
    )
    await check(
        "auth.users still exists",
        "select to_regclass('auth.users') is null as ok",
        true
    )
    await check(
        "a dropped trigger still exists on user",
        `select not exists (
            select 1 from pg_trigger
            where not tgisinternal
              and tgrelid = 'public."user"'::regclass
              and tgname in ('on_auth_user_created', 'on_auth_user_deleted')
        ) as ok`,
        true
    )
    await check(
        "a dropped function still exists",
        `select not exists (
            select 1
            from pg_proc p
            join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public'
              and p.proname in ('handle_new_user', 'handle_user_deleted', 'admin_get_stats', 'get_admin_stats')
        ) as ok`,
        true
    )
    await check(
        "vector extension still exists",
        "select not exists (select 1 from pg_extension where extname = 'vector') as ok",
        true
    )
    await check(
        "user table or profile columns missing",
        `select exists (
            select 1 from information_schema.columns
            where table_schema = 'public'
              and table_name = 'user'
              and column_name in ('username', 'bio', 'dietary_allergens', 'passport', 'stats')
            group by table_name
            having count(*) = 5
        ) as ok`,
        true
    )
    await check(
        "update_user_stats still references profiles",
        `select not exists (
            select 1
            from pg_proc p
            join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public'
              and p.proname = 'update_user_stats'
              and position('profiles' in pg_get_functiondef(p.oid)) > 0
        ) as ok`,
        true
    )
    return failures
}

const client = new Client({ connectionString })
await client.connect()
try {
    const database = await client.query<{ database: string }>(
        "select current_database() as database"
    )
    console.log(`Target database: ${database.rows[0]?.database}`)
    if (database.rows[0]?.database !== "dev") {
        throw new Error(
            `Connected database "${database.rows[0]?.database}" is not "dev"; refusing`
        )
    }

    const before = await inventory(client)
    console.log(
        `Before: profiles table=${before.profiles_table ?? "absent"} · auth.users=${before.auth_users ?? "absent"} · vector=${before.vector_extension ?? "absent"}`
    )
    console.log(
        `Before: user triggers=[${before.user_triggers}] · profiles triggers=[${before.profile_triggers}] · functions=[${before.functions}] · FKs referencing profiles=${before.profiles_fks}`
    )

    if (Number(before.profiles_fks) > 0) {
        throw new Error(
            `Refusing to drop profiles: ${before.profiles_fks} foreign key(s) still reference it; repoint them first`
        )
    }

    if (!APPLY) {
        console.log("Dry run — pass --apply to execute the contract drop SQL.")
        process.exitCode = 0
    } else {
        const sql = fs.readFileSync(SQL_PATH, "utf8")
        await client.query("BEGIN")
        try {
            await client.query(sql)
            const failures = await verifyAfterState(client)
            if (failures.length > 0) {
                throw new Error(
                    `After-state verification failed (rolling back): ${failures.join("; ")}`
                )
            }
            await client.query("COMMIT")
        } catch (error) {
            await client.query("ROLLBACK").catch(() => {})
            throw error
        }
        const after = await inventory(client)
        console.log(
            `After: profiles table=${after.profiles_table ?? "absent"} · auth.users=${after.auth_users ?? "absent"} · vector=${after.vector_extension ?? "absent"}`
        )
        console.log(
            `After: user triggers=[${after.user_triggers}] · profile triggers=[${after.profile_triggers}] · functions=[${after.functions}]`
        )
        console.log("Applied contract drop SQL to dev; after-state verified.")
    }
} finally {
    await client.end()
}
