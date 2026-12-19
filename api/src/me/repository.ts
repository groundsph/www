import { randomUUID } from "node:crypto"
import { Pool } from "pg"
import { normalizeAllergens } from "@/utils/allergens"
import { toPublicProfile } from "./profile-projection"
import type {
    MeApiKey,
    MeAuthMethods,
    MeLinkedAccount,
    MeProfile,
    MeProfilePatch,
    MeSession,
    PublicProfile,
} from "./types"

const PROFILE_COLUMNS = `
    id,
    username,
    name,
    image,
    bio,
    role,
    is_supporter,
    support_since,
    supporter_expires_at,
    total_contribution,
    profile_completed,
    is_private,
    moderator_regions,
    dietary_allergens,
    created_at,
    updated_at
`

let pool: Pool | null = null

function getPool(): Pool {
    if (!pool) {
        const connectionString = process.env.DATABASE_URL
        if (!connectionString) {
            throw new Error("DATABASE_URL is required for identity settings")
        }
        pool = new Pool({
            connectionString,
            allowExitOnIdle: true,
            idleTimeoutMillis: 10_000,
        })
    }
    return pool
}

function iso(value: unknown): string | null {
    if (value === null || value === undefined) return null
    if (value instanceof Date) return value.toISOString()
    return new Date(String(value)).toISOString()
}

function nullableString(value: unknown): string | null {
    return value === null || value === undefined ? null : String(value)
}

function mapProfile(row: Record<string, unknown>): MeProfile {
    return {
        id: String(row.id),
        username: nullableString(row.username),
        display_name: String(row.name),
        avatar_url: nullableString(row.image),
        bio: nullableString(row.bio),
        role: String(row.role),
        is_supporter: Boolean(row.is_supporter),
        support_since: iso(row.support_since),
        supporter_expires_at: iso(row.supporter_expires_at),
        total_contribution: Number(row.total_contribution ?? 0),
        profile_completed: Boolean(row.profile_completed),
        is_private: Boolean(row.is_private),
        moderator_regions: Array.isArray(row.moderator_regions)
            ? (row.moderator_regions as string[])
            : null,
        dietary_allergens: Array.isArray(row.dietary_allergens)
            ? normalizeAllergens(row.dietary_allergens as string[])
            : null,
        created_at: iso(row.created_at) ?? "",
        updated_at: iso(row.updated_at) ?? "",
    }
}

export async function loadPublicProfileByUsername(
    username: string,
): Promise<PublicProfile | null> {
    const result = await getPool().query(
        `SELECT id, username, name, image, bio, role, is_supporter,
                support_since, supporter_expires_at, total_contribution,
                profile_completed, is_private, moderator_regions,
                created_at, updated_at
           FROM "user"
          WHERE lower(username) = lower($1)
          LIMIT 1`,
        [username],
    )
    const row = result.rows[0]
    return row ? toPublicProfile(mapProfile(row)) : null
}

export async function loadProfile(userId: string): Promise<MeProfile | null> {
    const result = await getPool().query(
        `SELECT ${PROFILE_COLUMNS} FROM "user" WHERE id = $1 LIMIT 1`,
        [userId],
    )
    const row = result.rows[0]
    return row ? mapProfile(row) : null
}

export async function usernameIsTaken(
    username: string,
    excludeUserId?: string,
): Promise<boolean> {
    const result = await getPool().query(
        `SELECT id FROM "user"
          WHERE username = $1
            AND ($2::uuid IS NULL OR id <> $2::uuid)
          LIMIT 1`,
        [username, excludeUserId ?? null],
    )
    return result.rowCount !== null && result.rowCount > 0
}

export async function updateProfile(
    userId: string,
    patch: MeProfilePatch,
): Promise<MeProfile | null> {
    const values: unknown[] = []
    const sets: string[] = []
    const assign = (column: string, value: unknown) => {
        values.push(value)
        sets.push(`"${column}" = $${values.length}`)
    }

    if (patch.display_name !== undefined) assign("name", patch.display_name)
    if (patch.bio !== undefined) assign("bio", patch.bio)
    if (patch.avatar_url !== undefined) assign("image", patch.avatar_url)
    if (patch.username !== undefined) assign("username", patch.username)
    if (patch.profile_completed !== undefined) {
        assign("profile_completed", patch.profile_completed)
    }
    if (patch.dietary_allergens !== undefined) {
        assign(
            "dietary_allergens",
            patch.dietary_allergens === null
                ? null
                : normalizeAllergens(patch.dietary_allergens),
        )
    }

    if (sets.length === 0) return loadProfile(userId)

    values.push(userId)
    sets.push(`"updated_at" = now()`)
    const result = await getPool().query(
        `UPDATE "user"
            SET ${sets.join(", ")}
          WHERE id = $${values.length}
          RETURNING ${PROFILE_COLUMNS}`,
        values,
    )
    const row = result.rows[0]
    return row ? mapProfile(row) : null
}

export async function loadPrivacy(userId: string): Promise<boolean> {
    const result = await getPool().query(
        'SELECT is_private FROM "user" WHERE id = $1 LIMIT 1',
        [userId],
    )
    return Boolean(result.rows[0]?.is_private)
}

export async function updatePrivacy(
    userId: string,
    isPrivate: boolean,
): Promise<boolean> {
    const result = await getPool().query(
        `UPDATE "user"
            SET is_private = $2, updated_at = now()
          WHERE id = $1
          RETURNING is_private`,
        [userId, isPrivate],
    )
    return Boolean(result.rows[0]?.is_private)
}

export function isUniqueViolation(error: unknown): boolean {
    return (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        (error as { code?: unknown }).code === "23505"
    )
}

export async function loadSessions(userId: string): Promise<MeSession[]> {
    const result = await getPool().query(
        `SELECT id, created_at, updated_at, expires_at, ip_address, user_agent
           FROM session
          WHERE user_id = $1
          ORDER BY created_at DESC, id DESC`,
        [userId],
    )
    return result.rows.map((row) => ({
        id: String(row.id),
        created_at: iso(row.created_at) ?? "",
        updated_at: iso(row.updated_at) ?? "",
        expires_at: iso(row.expires_at) ?? "",
        ip_address: nullableString(row.ip_address),
        user_agent: nullableString(row.user_agent),
        current: false,
    }))
}

export async function revokeSession(
    userId: string,
    sessionId: string,
): Promise<boolean> {
    const result = await getPool().query(
        "DELETE FROM session WHERE id = $1 AND user_id = $2 RETURNING id",
        [sessionId, userId],
    )
    return (result.rowCount ?? 0) > 0
}

export async function loadApiKeys(userId: string): Promise<MeApiKey[]> {
    const result = await getPool().query(
        `SELECT id, name, prefix, start, created_at, expires_at, enabled
           FROM apikey
          WHERE user_id = $1
          ORDER BY created_at DESC, id DESC`,
        [userId],
    )
    return result.rows.map((row) => ({
        id: String(row.id),
        name: nullableString(row.name),
        prefix: nullableString(row.prefix),
        start: nullableString(row.start),
        created_at: iso(row.created_at) ?? "",
        expires_at: iso(row.expires_at),
        enabled: Boolean(row.enabled),
    }))
}

export async function countApiKeys(userId: string): Promise<number> {
    const result = await getPool().query(
        "SELECT count(*)::int AS count FROM apikey WHERE user_id = $1",
        [userId],
    )
    return Number(result.rows[0]?.count ?? 0)
}

export async function insertApiKey(input: {
    id: string
    userId: string
    name: string | null
    start: string
    keyHash: string
    expiresAt: Date | null
}): Promise<MeApiKey> {
    const result = await getPool().query(
        `INSERT INTO apikey
            (id, name, start, prefix, key, user_id, enabled,
             rate_limit_enabled, rate_limit_time_window, rate_limit_max,
             request_count, remaining, expires_at, created_at, updated_at)
         VALUES ($1, $2, $3, NULL, $4, $5, true,
                 true, 86400000, 10,
                 0, NULL, $6, now(), now())
         RETURNING id, name, prefix, start, created_at, expires_at, enabled`,
        [input.id, input.name, input.start, input.keyHash, input.userId, input.expiresAt],
    )
    const row = result.rows[0]
    return {
        id: String(row.id),
        name: nullableString(row.name),
        prefix: nullableString(row.prefix),
        start: nullableString(row.start),
        created_at: iso(row.created_at) ?? "",
        expires_at: iso(row.expires_at),
        enabled: Boolean(row.enabled),
    }
}

export async function deleteApiKey(
    userId: string,
    keyId: string,
): Promise<boolean> {
    const result = await getPool().query(
        "DELETE FROM apikey WHERE id = $1 AND user_id = $2 RETURNING id",
        [keyId, userId],
    )
    return (result.rowCount ?? 0) > 0
}

export async function loadLinkedAccounts(
    userId: string,
): Promise<MeLinkedAccount[]> {
    const result = await getPool().query(
        `SELECT provider_id, min(created_at) AS created_at
           FROM account
          WHERE user_id = $1
          GROUP BY provider_id
          ORDER BY provider_id`,
        [userId],
    )
    return result.rows.map((row) => ({
        provider: String(row.provider_id),
        created_at: iso(row.created_at) ?? "",
    }))
}

export async function loadAuthMethods(userId: string): Promise<MeAuthMethods> {
    const [accounts, passwordResult, passkeyResult] = await Promise.all([
        loadLinkedAccounts(userId),
        getPool().query(
            `SELECT 1 FROM account
              WHERE user_id = $1 AND provider_id = 'credential' AND password IS NOT NULL
              LIMIT 1`,
            [userId],
        ),
        getPool().query(
            "SELECT 1 FROM passkey WHERE user_id = $1 LIMIT 1",
            [userId],
        ),
    ])

    const hasPassword = (passwordResult.rowCount ?? 0) > 0
    const hasPasskey = (passkeyResult.rowCount ?? 0) > 0
    const hasOAuth = accounts.some((account) =>
        ["google", "discord", "facebook"].includes(account.provider),
    )

    const methods: string[] = []
    if (hasPasskey) methods.push("passkey")
    if (hasPassword) methods.push("password")
    if (hasOAuth) methods.push("oauth")

    return {
        has_passkey: hasPasskey,
        has_password: hasPassword,
        has_oauth: hasOAuth,
        has_totp: false,
        methods,
        linked_accounts: accounts,
        unavailable_methods: ["totp"],
        totp: {
            available: false,
            reason: "The TOTP provider plugin is not installed.",
        },
    }
}

export async function loadCredentialPassword(
    userId: string,
): Promise<string | null> {
    const result = await getPool().query(
        `SELECT password FROM account
          WHERE user_id = $1 AND provider_id = 'credential' AND password IS NOT NULL
          LIMIT 1`,
        [userId],
    )
    return nullableString(result.rows[0]?.password)
}

export async function savePasswordHash(
    userId: string,
    passwordHash: string,
): Promise<boolean> {
    const existing = await getPool().query(
        `SELECT id, password FROM account
          WHERE user_id = $1 AND provider_id = 'credential'
          LIMIT 1`,
        [userId],
    )
    const row = existing.rows[0]
    if (row && row.password) return false
    if (row) {
        await getPool().query(
            "UPDATE account SET password = $2, updated_at = now() WHERE id = $1",
            [row.id, passwordHash],
        )
        return true
    }
    await getPool().query(
        `INSERT INTO account
            (id, account_id, provider_id, user_id, password, created_at, updated_at)
         VALUES ($1, $2, 'credential', $3, $4, now(), now())`,
        [randomUUID(), userId, userId, passwordHash],
    )
    return true
}

export function getMePool(): Pool {
    return getPool()
}
