import { createHash } from "node:crypto"
import bcrypt from "bcrypt"
import { Client } from "pg"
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
    const client = new Client({ connectionString: requireDatabaseUrl(databaseUrl) })
    await client.connect()
    try {
        return await fn(client)
    } finally {
        await client.end().catch(() => {})
    }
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

async function tableExists(client: Client, name: string): Promise<boolean> {
    const result = await client.query<{ present: boolean }>(
        "SELECT to_regclass($1) IS NOT NULL AS present",
        [name],
    )
    return Boolean(result.rows[0]?.present)
}

interface PushCleanupResult {
    devices: number
    widgetTokens: number
    deviceTopics: number
    preferences: number
}

/**
 * Push-token tables are owned by the devices capability (ticket 63). They may
 * not exist yet in an environment whose migrations stop earlier, so every
 * delete is guarded by to_regclass and names are resolved through search_path
 * (which also lets tests point at an isolated schema).
 */
async function deleteDeviceData(
    client: Client,
    userId: string,
): Promise<PushCleanupResult> {
    const result: PushCleanupResult = {
        devices: 0,
        widgetTokens: 0,
        deviceTopics: 0,
        preferences: 0,
    }

    const hasDevices = await tableExists(client, "devices")
    if (hasDevices) {
        if (await tableExists(client, "widget_push_tokens")) {
            const deleted = await client.query(
                `DELETE FROM widget_push_tokens
                  WHERE device_id IN (SELECT id FROM devices WHERE user_id = $1)`,
                [userId],
            )
            result.widgetTokens += deleted.rowCount ?? 0
        }
        if (await tableExists(client, "device_topics")) {
            const deleted = await client.query(
                `DELETE FROM device_topics
                  WHERE device_id IN (SELECT id FROM devices WHERE user_id = $1)`,
                [userId],
            )
            result.deviceTopics += deleted.rowCount ?? 0
        }
        const devices = await client.query(
            "DELETE FROM devices WHERE user_id = $1",
            [userId],
        )
        result.devices += devices.rowCount ?? 0
    }
    if (await tableExists(client, "notification_preferences")) {
        const deleted = await client.query(
            "DELETE FROM notification_preferences WHERE user_id = $1",
            [userId],
        )
        result.preferences += deleted.rowCount ?? 0
    }
    return result
}

const PRIVATE_DATA_DELETES: readonly string[] = [
    "DELETE FROM session WHERE user_id = $1",
    "DELETE FROM account WHERE user_id = $1",
    "DELETE FROM passkey WHERE user_id = $1",
    "DELETE FROM apikey WHERE user_id = $1",
    "DELETE FROM notifications WHERE user_id = $1",
    "DELETE FROM collection_likes WHERE user_id = $1",
    "DELETE FROM collection_saves WHERE user_id = $1",
    "DELETE FROM collections WHERE user_id = $1",
    "DELETE FROM cafe_crawl_likes WHERE user_id = $1",
    "DELETE FROM cafe_crawl_saves WHERE user_id = $1",
    "DELETE FROM cafe_crawls WHERE user_id = $1",
    "DELETE FROM user_follows WHERE follower_id = $1 OR following_id = $1",
    "DELETE FROM follow_requests WHERE requester_id = $1 OR target_id = $1",
    "DELETE FROM review_interactions WHERE user_id = $1",
    "DELETE FROM owner_review_responses WHERE owner_id = $1",
    "DELETE FROM chat_conversations WHERE user_id = $1",
    "DELETE FROM chat_feedback WHERE user_id = $1",
    "DELETE FROM media_uploads WHERE user_id = $1",
    "DELETE FROM user_badges WHERE user_id = $1",
    "DELETE FROM contribution_logs WHERE user_id = $1",
]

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
                'SELECT id, deleted_at FROM "user" WHERE id = $1 FOR UPDATE',
                [userId],
            )
            const row = existing.rows[0]
            if (!row || row.deleted_at !== null) {
                await client.query("ROLLBACK")
                return null
            }

            await deleteDeviceData(client, userId)
            if (await tableExists(client, "widget_snapshots")) {
                await client.query(
                    "DELETE FROM widget_snapshots WHERE user_id = $1",
                    [userId],
                )
            }

            let sessionsRevoked = 0
            for (const statement of PRIVATE_DATA_DELETES) {
                const result = await client.query(statement, [userId])
                if (statement.startsWith("DELETE FROM session")) {
                    sessionsRevoked = result.rowCount ?? 0
                }
            }

            if (await tableExists(client, "ai_ocr_jobs")) {
                await client.query("DELETE FROM ai_ocr_jobs WHERE user_id = $1", [userId])
            }
            if (await tableExists(client, "chat_usage_counters")) {
                await client.query(
                    "DELETE FROM chat_usage_counters WHERE subject_type = 'user' AND subject_id = $1",
                    [userId],
                )
            }
            if (await tableExists(client, "profiles")) {
                await client.query("DELETE FROM profiles WHERE id = $1", [userId])
            }
            if (await tableExists(client, "avatar_deletion_queue")) {
                // The row is kept only long enough for storage cleanup; it is
                // not part of the tombstone.
                await client.query("DELETE FROM avatar_deletion_queue WHERE user_id = $1", [
                    userId,
                ])
            }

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
                        user_metadata = NULL,
                        app_metadata = NULL,
                        invited_at = NULL,
                        last_sign_in_at = NULL,
                        role = 'user',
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
                `SELECT kofi_transaction_id, email, from_name, amount, currency, message,
                        is_subscription, is_first_subscription, tier_name, created_at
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
    const result = await withClient(databaseUrl, (client) =>
        client.query(
            `DELETE FROM "user"
              WHERE deleted_at IS NOT NULL
                AND hard_delete_at IS NOT NULL
                AND hard_delete_at <= $1`,
            [now],
        ),
    )
    return result.rowCount ?? 0
}
