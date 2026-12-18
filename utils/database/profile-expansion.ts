import { isDeepStrictEqual } from "node:util"

export interface ProfileColumnPair {
    userColumn: string
    profileColumn: string
}

/**
 * Column-by-column mapping between Better Auth's `user` table and `profiles`.
 * `display_name` and `avatar_url` map onto Better Auth's own `name` and `image`
 * fields instead of being carried across as duplicate columns.
 */
export interface UserProfileColumnDdl {
    column: string
    ddl: string
}

/**
 * Additive column definitions matching the Drizzle `user` table. `username`
 * stays nullable during insert because Better Auth writes the core user row
 * first; the create hook fills it immediately afterward.
 */
export const USER_PROFILE_COLUMN_DDL: UserProfileColumnDdl[] = [
    { column: "username", ddl: '"username" text' },
    { column: "bio", ddl: '"bio" text' },
    {
        column: "is_supporter",
        ddl: '"is_supporter" boolean default false',
    },
    {
        column: "support_since",
        ddl: '"support_since" timestamp with time zone',
    },
    {
        column: "supporter_expires_at",
        ddl: '"supporter_expires_at" timestamp with time zone',
    },
    {
        column: "total_contribution",
        ddl: '"total_contribution" real default 0',
    },
    {
        column: "profile_completed",
        ddl: '"profile_completed" boolean default false',
    },
    {
        column: "is_private",
        ddl: '"is_private" boolean default false',
    },
    { column: "passport", ddl: '"passport" jsonb' },
    { column: "stats", ddl: '"stats" jsonb' },
    {
        column: "moderator_regions",
        ddl: '"moderator_regions" text[]',
    },
    {
        column: "dietary_allergens",
        ddl: '"dietary_allergens" text[]',
    },
]

export const PROFILE_COLUMN_PAIRS: ProfileColumnPair[] = [
    { userColumn: "username", profileColumn: "username" },
    { userColumn: "name", profileColumn: "display_name" },
    { userColumn: "image", profileColumn: "avatar_url" },
    { userColumn: "bio", profileColumn: "bio" },
    { userColumn: "role", profileColumn: "role" },
    { userColumn: "is_supporter", profileColumn: "is_supporter" },
    { userColumn: "support_since", profileColumn: "support_since" },
    { userColumn: "supporter_expires_at", profileColumn: "supporter_expires_at" },
    { userColumn: "total_contribution", profileColumn: "total_contribution" },
    { userColumn: "profile_completed", profileColumn: "profile_completed" },
    { userColumn: "is_private", profileColumn: "is_private" },
    { userColumn: "passport", profileColumn: "passport" },
    { userColumn: "stats", profileColumn: "stats" },
    { userColumn: "moderator_regions", profileColumn: "moderator_regions" },
    { userColumn: "dietary_allergens", profileColumn: "dietary_allergens" },
]

function normalizeValue(value: unknown): unknown {
    if (value === undefined) return null
    if (value instanceof Date) return value.toISOString()
    return value
}

function valuesEqual(left: unknown, right: unknown): boolean {
    const a = normalizeValue(left)
    const b = normalizeValue(right)
    if (a === null || b === null) return a === b
    return isDeepStrictEqual(a, b)
}

/**
 * Return the user columns whose values differ from the matching profile row.
 * Accepts rows keyed by the SQL column names used in each table.
 */
export function findProfileMismatches(
    userRow: Record<string, unknown>,
    profileRow: Record<string, unknown>
): string[] {
    const mismatched: string[] = []
    for (const pair of PROFILE_COLUMN_PAIRS) {
        if (!valuesEqual(userRow[pair.userColumn], profileRow[pair.profileColumn])) {
            mismatched.push(pair.userColumn)
        }
    }
    return mismatched
}

function profileValueSql(profileAlias: string, pair: ProfileColumnPair): string {
    const identifier = `${profileAlias}."${pair.profileColumn}"`
    // `profiles.role` is the user_role enum while `user.role` is text.
    return pair.profileColumn === "role" ? `${identifier}::text` : identifier
}

export function buildBackfillAssignmentSql(): string {
    return PROFILE_COLUMN_PAIRS.map(
        (pair) => `"${pair.userColumn}" = ${profileValueSql("p", pair)}`
    ).join(",\n    ")
}

export function buildMismatchPredicateSql(userAlias = "u", profileAlias = "p"): string {
    return PROFILE_COLUMN_PAIRS.map(
        (pair) =>
            `${userAlias}."${pair.userColumn}" is distinct from ${profileValueSql(
                profileAlias,
                pair
            )}`
    ).join("\n    or ")
}
