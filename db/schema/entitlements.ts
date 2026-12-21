import {
    index,
    pgEnum,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from "drizzle-orm/pg-core"
import { user } from "./auth"

/**
 * Where an entitlement came from. Only in-app purchases have a store
 * notification; web, Buy Me a Coffee and admin grants are recorded out of band and are
 * readable through the API but never sold through it.
 */
export const entitlementSourceEnum = pgEnum("entitlement_source", [
    "web",
    "iap",
    "kofi",
    "admin",
    "buymeacoffee",
])

export const entitlements = pgTable(
    "entitlements",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        userId: uuid("user_id").references(() => user.id, { onDelete: "set null" }),
        productId: text("product_id").notNull(),
        source: entitlementSourceEnum("source").notNull(),
        appAccountToken: uuid("app_account_token"),
        originalTransactionId: text("original_transaction_id"),
        expiresAt: timestamp("expires_at", { withTimezone: true }),
        revokedAt: timestamp("revoked_at", { withTimezone: true }),
        revocationReason: text("revocation_reason"),
        createdAt: timestamp("created_at", { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp("updated_at", { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex("entitlements_original_transaction_id_unique").on(
            table.originalTransactionId,
        ),
        index("entitlements_user_id_idx").on(table.userId),
        index("entitlements_app_account_token_idx").on(table.appAccountToken),
    ],
)

/**
 * Server-issued account tokens. The app sends the token id (as its App Store
 * appAccountToken) at purchase time; claiming it later moves the purchase from
 * an anonymous installation onto the signed-in account.
 */
export const entitlementAccountTokens = pgTable(
    "entitlement_account_tokens",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        userId: uuid("user_id").references(() => user.id, { onDelete: "set null" }),
        createdAt: timestamp("created_at", { withTimezone: true })
            .notNull()
            .defaultNow(),
        attachedAt: timestamp("attached_at", { withTimezone: true }),
    },
    (table) => [index("entitlement_account_tokens_user_id_idx").on(table.userId)],
)

/**
 * Verified App Store notifications already applied. The notification UUID is
 * the primary key, so a replay is a no-op rather than a second extension.
 */
export const appStoreNotifications = pgTable("app_store_notifications", {
    notificationUuid: text("notification_uuid").primaryKey(),
    notificationType: text("notification_type").notNull(),
    originalTransactionId: text("original_transaction_id"),
    transactionId: text("transaction_id"),
    receivedAt: timestamp("received_at", { withTimezone: true })
        .notNull()
        .defaultNow(),
})
