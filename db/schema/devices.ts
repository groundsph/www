import {
    boolean,
    index,
    pgEnum,
    pgTable,
    primaryKey,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from "drizzle-orm/pg-core"
import { user } from "./auth"

/**
 * APNs tokens are environment-scoped: a sandbox build cannot use a production
 * token and the other way around.
 */
export const apnsEnvironmentEnum = pgEnum("apns_environment", [
    "sandbox",
    "production",
])

/**
 * One row per installation and app. The APNs token is deliberately not part of
 * the identity: a token churns on reinstall, restore and every launch, and the
 * new token updates the same device row instead of creating a duplicate.
 */
export const devices = pgTable(
    "devices",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        userId: uuid("user_id")
            .notNull()
            .references(() => user.id, { onDelete: "cascade" }),
        deviceId: text("device_id").notNull(),
        platform: text("platform").notNull().default("ios"),
        appVersion: text("app_version"),
        osVersion: text("os_version"),
        locale: text("locale"),
        timezone: text("timezone"),
        apnsToken: text("apns_token"),
        apnsEnv: apnsEnvironmentEnum("apns_env").notNull().default("production"),
        bundleId: text("bundle_id").notNull().default("ph.grounds.app"),
        pushEnabled: boolean("push_enabled").notNull().default(true),
        createdAt: timestamp("created_at", { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp("updated_at", { withTimezone: true })
            .notNull()
            .defaultNow(),
        lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
            .notNull()
            .defaultNow(),
        invalidatedAt: timestamp("invalidated_at", { withTimezone: true }),
    },
    (table) => [
        uniqueIndex("devices_user_device_bundle_idx").on(
            table.userId,
            table.deviceId,
            table.bundleId,
        ),
        index("devices_user_id_idx").on(table.userId),
        index("devices_apns_token_idx").on(table.apnsToken),
    ],
)

/**
 * Topics a device subscribes to. Kept as rows rather than an array so a topic
 * can be added or removed without rewriting the device record.
 */
export const deviceTopics = pgTable(
    "device_topics",
    {
        deviceId: uuid("device_id")
            .notNull()
            .references(() => devices.id, { onDelete: "cascade" }),
        topic: text("topic").notNull(),
        createdAt: timestamp("created_at", { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        primaryKey({ columns: [table.deviceId, table.topic] }),
        index("device_topics_topic_idx").on(table.topic),
    ],
)

/**
 * WidgetKit push tokens are registered separately from the notification token
 * and carry their own kind, so a widget reload never overwrites the alert token.
 */
export const widgetPushTokens = pgTable(
    "widget_push_tokens",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        deviceId: uuid("device_id")
            .notNull()
            .references(() => devices.id, { onDelete: "cascade" }),
        kind: text("kind").notNull().default("widget"),
        token: text("token").notNull(),
        environment: apnsEnvironmentEnum("environment")
            .notNull()
            .default("production"),
        createdAt: timestamp("created_at", { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp("updated_at", { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex("widget_push_tokens_device_kind_idx").on(
            table.deviceId,
            table.kind,
        ),
        index("widget_push_tokens_token_idx").on(table.token),
    ],
)

/**
 * Per notification type and channel opt-out. A missing row means the default,
 * which is enabled, so adding a new type does not silently turn it off.
 */
export const notificationPreferences = pgTable(
    "notification_preferences",
    {
        userId: uuid("user_id")
            .notNull()
            .references(() => user.id, { onDelete: "cascade" }),
        type: text("type").notNull(),
        channel: text("channel").notNull().default("push"),
        enabled: boolean("enabled").notNull().default(true),
        updatedAt: timestamp("updated_at", { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        primaryKey({ columns: [table.userId, table.type, table.channel] }),
        index("notification_preferences_user_id_idx").on(table.userId),
    ],
)
