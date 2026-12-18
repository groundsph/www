import {
    pgTable,
    uuid,
    text,
    integer,
    timestamp,
    jsonb,
    index,
} from "drizzle-orm/pg-core"

export const clientErrorReports = pgTable(
    "client_error_reports",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        kind: text("kind").notNull().default("non_fatal"),
        message: text("message").notNull(),
        stack: text("stack"),
        platform: text("platform"),
        appVersion: text("app_version"),
        osVersion: text("os_version"),
        deviceId: text("device_id"),
        occurredAt: timestamp("occurred_at", { withTimezone: true })
            .notNull()
            .defaultNow(),
        context: jsonb("context"),
        requestId: text("request_id"),
        receivedAt: timestamp("received_at", { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => ({
        receivedAtIdx: index("client_error_reports_received_at_idx").on(
            table.receivedAt,
        ),
    }),
)

export const clientErrorRateLimits = pgTable("client_error_rate_limits", {
    bucketKey: text("bucket_key").primaryKey(),
    windowStartedAt: timestamp("window_started_at", { withTimezone: true })
        .notNull()
        .defaultNow(),
    usedCount: integer("used_count").notNull().default(0),
})
