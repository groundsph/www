import { createHash } from "node:crypto"
import bcrypt from "bcrypt"
import { withPgConnection } from "../pg"
import type { Client } from "pg"
import {
    ACCOUNT_EXPORT_FORMAT,
    ACCOUNT_EXPORT_VERSION,
    ACCOUNT_HARD_DELETE_WINDOW_DAYS,
    ACCOUNT_HARD_DELETE_WINDOW_MS,
} from "./constants"

export interface DeleteAccountResult {
    accountId: string
    deletedAt: Date
    hardDeleteAt: Date
    hardDeleteWithinDays: number
    sessionsRevoked: number
    pushTokensDeleted: boolean
}

export interface AccountExport {
    format: string
    version: number
    generated_at: string
    account: Record<string, unknown>
    authentication: {
        providers: Array<Record<string, unknown>>
        passkeys: Array<Record<string, unknown>>
    }
    reviews: Array<Record<string, unknown>>
    visits: Array<Record<string, unknown>>
    collections: Array<Record<string, unknown>>
    crawls: Array<Record<string, unknown>>
    crawl_items: Array<Record<string, unknown>>
    blog_posts: Array<Record<string, unknown>>
    notifications: Array<Record<string, unknown>>
    badges: Array<Record<string, unknown>>
    follows: {
        following: Array<Record<string, unknown>>
        followers: Array<Record<string, unknown>>
        requests: Array<Record<string, unknown>>
    }
    supporter_payments: Array<Record<string, unknown>>
    media_uploads: Array<Record<string, unknown>>
}

function requireDatabaseUrl(databaseUrl?: string): string {
    const url = databaseUrl ?? process.env.DATABASE_URL
    if (!url) throw new Error("DATABASE_URL is required for account operations")
    return url
}

function anonymizedEmail(userId: string): string {
    const token = createHash("sha256").update(userId).digest("hex").slice(0, 24)
    return `deleted+${token}@deleted.invalid`
}

async function withClient<T>(
    databaseUrl: string | undefined,
    fn: (client: Client) => Promise<T>,
): Promise<T> {
    return withPgConnection(
        { connectionString: requireDatabaseUrl(databaseUrl) },
        fn,
    )
}

export async function verifyAccountPassword(
    databaseUrl: string | undefined,
    userId: string,
    password: string,
): Promise<boolean> {
    const rows = await withClient(databaseUrl, async (client) => {
        const result = await client.query<{ password: string | null }>(
            `SELECT password
               FROM account
              WHERE user_id = $1
                AND provider_id = 'credential'
                AND password IS NOT NULL`,
            [userId],
        )
        return result.rows
    })
    for (const row of rows) {
        if (!row.password) continue
        if (await bcrypt.compare(password, row.password)) return true
    }
    return false
}

async function loadExistingTables(client: Client): Promise<Set<string>> {
    const result = await client.query<{ table_name: string }>(
        `SELECT DISTINCT table_name
           FROM information_schema.tables
          WHERE table_schema = ANY (current_schemas(false))`,
    )
    return new Set(result.rows.map((row) => row.table_name))
}

const OPTIONAL_USER_DELETES: readonly (readonly [string, string])[] = [
    ["blog_posts", "author_id"],
    ["events", "created_by"],
    ["cafe_claims", "user_id"],
    ["cafe_edit_suggestions", "user_id"],
    ["menu_item_suggestions", "user_id"],
    ["owner_verification_requests", "user_id"],
    ["mall_cafe_verifications", "submitted_by"],
    ["cafe_reports", "user_id"],
    ["blog_reports", "reporter_id"],
    ["cafe_crawl_reports", "reporter_id"],
    ["cafe_submission_idempotency_keys", "user_id"],
    ["review_idempotency_keys", "user_id"],
    ["visit_idempotency_keys", "user_id"],
    ["visit_tokens", "user_id"],
    ["presence_sessions", "user_id"],
    ["discount_claim_idempotency_keys", "user_id"],
    ["media_upload_idempotency_keys", "user_id"],
    ["sync_reports", "user_id"],
    ["monthly_leaderboard_snapshots", "user_id"],
    ["oauth_provider_access_token", "user_id"],
    ["oauth_provider_refresh_token", "user_id"],
    ["oauth_provider_consent", "user_id"],
    ["oauth_provider_client", "user_id"],
    ["oauth_access_token", "user_id"],
    ["oauth_application", "user_id"],
    ["oauth_consent", "user_id"],
    ["entitlement_account_tokens", "user_id"],
]

const OPTIONAL_REVIEWER_CLEARS: readonly (readonly [string, string])[] = [
    ["blog_posts", "rejected_by"],
    ["blog_reports", "reviewed_by"],
    ["cafe_claims", "reviewed_by"],
    ["cafe_crawl_reports", "reviewed_by"],
    ["cafe_edit_suggestions", "reviewed_by"],
    ["mall_cafe_verifications", "reviewed_by"],
    ["menu_item_suggestions", "reviewed_by"],
    ["owner_verification_requests", "reviewed_by"],
]

const OPTIONAL_USER_DETACHES: readonly (readonly [string, string])[] = [
    ["discount_vouchers", "user_id"],
    ["voucher_redemption_logs", "user_id"],
    ["voucher_redemption_logs", "redeemed_by"],
    ["supporter_subscriptions", "user_id"],
    ["entitlements", "user_id"],
    ["system_logs", "user_id"],
]

const USER_OWNED_DELETES: readonly (readonly [string, string])[] = [
    ["account", "user_id = UID_UUID"],
    ["passkey", "user_id = UID_UUID"],
    ["notifications", "user_id = UID_UUID"],
    ["collection_likes", "user_id = UID_UUID"],
    ["collection_saves", "user_id = UID_UUID"],
    ["collections", "user_id = UID_UUID"],
    ["cafe_crawl_likes", "user_id = UID_UUID"],
    ["cafe_crawl_saves", "user_id = UID_UUID"],
    ["cafe_crawls", "user_id = UID_UUID"],
    ["user_follows", "follower_id = UID_UUID OR following_id = UID_UUID"],
    ["follow_requests", "requester_id = UID_UUID OR target_id = UID_UUID"],
    ["review_interactions", "user_id = UID_UUID"],
    ["owner_review_responses", "owner_id = UID_UUID"],
    ["chat_conversations", "user_id = UID_UUID"],
    ["chat_feedback", "user_id = UID_UUID"],
    ["media_uploads", "user_id = UID_UUID"],
    ["user_badges", "user_id = UID_UUID"],
    ["contribution_logs", "user_id = UID_UUID"],
    ["widget_snapshots", "user_id = UID_UUID"],
    ["ai_ocr_jobs", "user_id = UID_UUID"],
    ["avatar_deletion_queue", "user_id = UID_UUID"],
]

async function purgeUserData(client: Client, userId: string): Promise<number> {
    const tables = await loadExistingTables(client)
    const sessionResult = await client.query("DELETE FROM session WHERE user_id = $1", [
        userId,
    ])
    const sessionsRevoked = sessionResult.rowCount ?? 0

    await client.query(
        "SELECT set_config('app.account_delete_user_id', $1, true)",
        [userId],
    )
    const userRef = "current_setting('app.account_delete_user_id')"
    const userUuid = `(${userRef}::uuid)`
    const statements: string[] = []

    if (tables.has("devices")) {
        if (tables.has("widget_push_tokens")) {
            statements.push(
                `DELETE FROM widget_push_tokens
                  WHERE device_id IN (SELECT id FROM devices WHERE user_id = ${userUuid})`,
            )
        }
        if (tables.has("device_topics")) {
            statements.push(
                `DELETE FROM device_topics
                  WHERE device_id IN (SELECT id FROM devices WHERE user_id = ${userUuid})`,
            )
        }
        statements.push(`DELETE FROM devices WHERE user_id = ${userUuid}`)
    }
    if (tables.has("notification_preferences")) {
        statements.push(`DELETE FROM notification_preferences WHERE user_id = ${userUuid}`)
    }

    for (const [table, clause] of USER_OWNED_DELETES) {
        if (!tables.has(table)) continue
        statements.push(
            `DELETE FROM ${table} WHERE ${clause.split("UID_UUID").join(userUuid)}`,
        )
    }
    if (tables.has("apikey")) {
        statements.push(`DELETE FROM apikey WHERE reference_id = ${userRef}`)
    }
    if (tables.has("chat_usage_counters")) {
        statements.push(
            `DELETE FROM chat_usage_counters
              WHERE subject_type = 'user' AND subject_id = ${userRef}`,
        )
    }

    if (tables.has("cafes")) {
        statements.push(
            `UPDATE cafes SET contributor_id = NULL WHERE contributor_id = ${userUuid}`,
        )
        statements.push(
            `UPDATE cafes
                SET owner_ids = CASE
                        WHEN cardinality(array_remove(owner_ids, ${userUuid})) = 0 THEN NULL
                        ELSE array_remove(owner_ids, ${userUuid})
                    END,
                    is_claimed = CASE
                        WHEN cardinality(array_remove(owner_ids, ${userUuid})) = 0 THEN false
                        ELSE is_claimed
                    END
              WHERE ${userUuid} = ANY(COALESCE(owner_ids, ARRAY[]::uuid[]))`,
        )
    }
    if (tables.has("cafe_visits")) {
        statements.push(
            `UPDATE cafe_visits
                SET companions = array_remove(companions, ${userUuid})
              WHERE ${userUuid} = ANY(COALESCE(companions, ARRAY[]::uuid[]))`,
        )
    }
    if (tables.has("cafe_menu_items")) {
        statements.push(
            `UPDATE cafe_menu_items
                SET last_updated_by = NULL
              WHERE last_updated_by = ${userUuid}`,
        )
    }

    for (const [table, column] of OPTIONAL_REVIEWER_CLEARS) {
        if (!tables.has(table)) continue
        statements.push(
            `UPDATE ${table} SET ${column} = NULL WHERE ${column} = ${userUuid}`,
        )
    }
    for (const [table, column] of OPTIONAL_USER_DETACHES) {
        if (!tables.has(table)) continue
        statements.push(
            `UPDATE ${table} SET ${column} = NULL WHERE ${column} = ${userUuid}`,
        )
    }
    for (const [table, column] of OPTIONAL_USER_DELETES) {
        if (!tables.has(table)) continue
        statements.push(`DELETE FROM ${table} WHERE ${column} = ${userUuid}`)
    }

    if (statements.length > 0) {
        await client.query(statements.join(";\n"))
    }
    return sessionsRevoked
}

export async function deleteUserAccount(
    databaseUrl: string | undefined,
    userId: string,
    options: { now?: Date } = {},
): Promise<DeleteAccountResult | null> {
    const now = options.now ?? new Date()
    const hardDeleteAt = new Date(now.getTime() + ACCOUNT_HARD_DELETE_WINDOW_MS)

    return withClient(databaseUrl, async (client) => {
        await client.query("BEGIN")
        try {
            const existing = await client.query<{ id: string; deleted_at: Date | null }>(
                "SELECT id, deleted_at FROM \"user\" WHERE id = $1 FOR UPDATE",
                [userId],
            )
            const row = existing.rows[0]
            if (!row || row.deleted_at !== null) {
                await client.query("ROLLBACK")
                return null
            }

            const sessionsRevoked = await purgeUserData(client, userId)

            await client.query(
                `UPDATE "user"
                    SET deleted_at = $2::timestamptz,
                        hard_delete_at = $3::timestamptz,
                        name = 'Deleted user',
                        email = $4,
                        email_verified = false,
                        image = NULL,
                        username = NULL,
                        phone_number = NULL,
                        phone_number_verified = false,
                        bio = NULL,
                        is_supporter = false,
                        support_since = NULL,
                        supporter_expires_at = NULL,
                        total_contribution = 0,
                        profile_completed = false,
                        is_private = false,
                        passport = NULL,
                        stats = NULL,
                        moderator_regions = NULL,
                        dietary_allergens = NULL,
                        role = 'user',
                        banned = false,
                        ban_reason = NULL,
                        ban_expires = NULL,
                        is_anonymous = false,
                        updated_at = ($2::timestamptz AT TIME ZONE 'UTC')
                  WHERE id = $1`,
                [userId, now, hardDeleteAt, anonymizedEmail(userId)],
            )

            await client.query("COMMIT")
            return {
                accountId: userId,
                deletedAt: now,
                hardDeleteAt,
                hardDeleteWithinDays: ACCOUNT_HARD_DELETE_WINDOW_DAYS,
                sessionsRevoked,
                pushTokensDeleted: true,
            }
        } catch (error) {
            await client.query("ROLLBACK").catch(() => {})
            throw error
        }
    })
}

export async function collectAccountExport(
    databaseUrl: string | undefined,
    userId: string,
): Promise<AccountExport | null> {
    return withClient(databaseUrl, async (client) => {
        await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        try {
            const profileResult = await client.query<Record<string, unknown>>(
                `SELECT id, name, email, email_verified, image, created_at, updated_at,
                        role, phone_number, phone_number_verified, username, bio,
                        is_supporter, support_since, supporter_expires_at,
                        total_contribution, profile_completed, is_private, passport,
                        stats, moderator_regions, dietary_allergens
                   FROM "user"
                  WHERE id = $1 AND deleted_at IS NULL
                  LIMIT 1`,
                [userId],
            )
            const account = profileResult.rows[0]
            if (!account) {
                await client.query("ROLLBACK")
                return null
            }

            const providers = await client.query<Record<string, unknown>>(
                `SELECT provider_id, account_id, created_at, updated_at
                   FROM account
                  WHERE user_id = $1
                  ORDER BY created_at`,
                [userId],
            )
            const passkeys = await client.query<Record<string, unknown>>(
                `SELECT id, name, device_type, backed_up, transports, created_at
                   FROM passkey
                  WHERE user_id = $1
                  ORDER BY created_at`,
                [userId],
            )
            const reviews = await client.query<Record<string, unknown>>(
                `SELECT id, cafe_id, rating, comment, images, status, is_edited,
                        is_verified_visit, likes_count, created_at, updated_at
                   FROM reviews
                  WHERE user_id = $1
                  ORDER BY created_at`,
                [userId],
            )
            const visits = await client.query<Record<string, unknown>>(
                `SELECT id, cafe_id, visited_at, companions, created_at
                   FROM cafe_visits
                  WHERE user_id = $1
                  ORDER BY visited_at`,
                [userId],
            )
            const collections = await client.query<Record<string, unknown>>(
                `SELECT id, title, slug, description, cover_image, items, item_count,
                        is_public, views_count, likes_count, saves_count, created_at, updated_at
                   FROM collections
                  WHERE user_id = $1
                  ORDER BY created_at`,
                [userId],
            )
            const crawls = await client.query<Record<string, unknown>>(
                `SELECT id, title, slug, description, cover_image, status, is_public,
                        item_count, views_count, saves_count, likes_count, created_at, updated_at
                   FROM cafe_crawls
                  WHERE user_id = $1
                  ORDER BY created_at`,
                [userId],
            )
            const crawlItems = await client.query<Record<string, unknown>>(
                `SELECT ci.id, ci.crawl_id, ci.cafe_id, ci.sort_order, ci.note, ci.created_at
                   FROM cafe_crawl_items ci
                   JOIN cafe_crawls c ON c.id = ci.crawl_id
                  WHERE c.user_id = $1
                  ORDER BY ci.crawl_id, ci.sort_order`,
                [userId],
            )
            const blogPosts = await client.query<Record<string, unknown>>(
                `SELECT id, title, slug, content, blocks, excerpt, cover_image, category,
                        status, tags, images, featured, views_count, published_at,
                        created_at, updated_at
                   FROM blog_posts
                  WHERE author_id = $1
                  ORDER BY created_at`,
                [userId],
            )
            const notifications = await client.query<Record<string, unknown>>(
                `SELECT id, type, title, message, data, read, created_at
                   FROM notifications
                  WHERE user_id = $1
                  ORDER BY created_at`,
                [userId],
            )
            const badges = await client.query<Record<string, unknown>>(
                `SELECT ub.id, ub.badge_id, bd.name, bd.category, bd.rarity,
                        ub.awarded_at, ub.evidence_url
                   FROM user_badges ub
                   LEFT JOIN badge_definitions bd ON bd.id = ub.badge_id
                  WHERE ub.user_id = $1
                  ORDER BY ub.awarded_at`,
                [userId],
            )
            const following = await client.query<Record<string, unknown>>(
                `SELECT following_id, created_at
                   FROM user_follows
                  WHERE follower_id = $1
                  ORDER BY created_at`,
                [userId],
            )
            const followers = await client.query<Record<string, unknown>>(
                `SELECT follower_id, created_at
                   FROM user_follows
                  WHERE following_id = $1
                  ORDER BY created_at`,
                [userId],
            )
            const followRequests = await client.query<Record<string, unknown>>(
                `SELECT requester_id, target_id, status, created_at
                   FROM follow_requests
                  WHERE requester_id = $1 OR target_id = $1
                  ORDER BY created_at`,
                [userId],
            )
            const supporterPayments = await client.query<Record<string, unknown>>(
                `SELECT provider, external_transaction_id, kofi_transaction_id, email,
                        from_name, amount, currency, message, is_subscription,
                        is_first_subscription, tier_name, environment, signed_at,
                        created_at
                   FROM supporter_subscriptions
                  WHERE user_id = $1
                  ORDER BY created_at`,
                [userId],
            )
            const mediaUploads = await client.query<Record<string, unknown>>(
                `SELECT id, purpose, bucket, object_path, filename, declared_content_type,
                        declared_size, actual_content_type, actual_size, status, public_url,
                        created_at, completed_at
                   FROM media_uploads
                  WHERE user_id = $1
                  ORDER BY created_at`,
                [userId],
            )

            await client.query("COMMIT")
            return {
                format: ACCOUNT_EXPORT_FORMAT,
                version: ACCOUNT_EXPORT_VERSION,
                generated_at: new Date().toISOString(),
                account,
                authentication: {
                    providers: providers.rows,
                    passkeys: passkeys.rows,
                },
                reviews: reviews.rows,
                visits: visits.rows,
                collections: collections.rows,
                crawls: crawls.rows,
                crawl_items: crawlItems.rows,
                blog_posts: blogPosts.rows,
                notifications: notifications.rows,
                badges: badges.rows,
                follows: {
                    following: following.rows,
                    followers: followers.rows,
                    requests: followRequests.rows,
                },
                supporter_payments: supporterPayments.rows,
                media_uploads: mediaUploads.rows,
            }
        } catch (error) {
            await client.query("ROLLBACK").catch(() => {})
            throw error
        }
    })
}

export async function hardDeleteExpiredAccounts(
    databaseUrl: string | undefined,
    now: Date = new Date(),
): Promise<number> {
    return withClient(databaseUrl, async (client) => {
        await client.query("BEGIN")
        try {
            const expired = await client.query<{ id: string }>(
                `SELECT id FROM "user"
                  WHERE deleted_at IS NOT NULL
                    AND hard_delete_at IS NOT NULL
                    AND hard_delete_at <= $1
                  FOR UPDATE`,
                [now],
            )
            let removed = 0
            for (const row of expired.rows) {
                await purgeUserData(client, row.id)
                const result = await client.query("DELETE FROM \"user\" WHERE id = $1", [
                    row.id,
                ])
                removed += result.rowCount ?? 0
            }
            await client.query("COMMIT")
            return removed
        } catch (error) {
            await client.query("ROLLBACK").catch(() => {})
            throw error
        }
    })
}
