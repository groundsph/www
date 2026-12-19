import {
    index,
    integer,
    jsonb,
    pgEnum,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from "drizzle-orm/pg-core"
import { user } from "./auth"
import { cafes } from "./tables"

export const usageSubjectTypeEnum = pgEnum("usage_subject_type", [
    "user",
    "device",
    "ip",
])

/**
 * First-class quota counter keyed on a person, a device or an address rather
 * than a browser session. The window is fixed from `windowStartedAt` and
 * resets when `windowEndsAt` passes.
 */
export const chatUsageCounters = pgTable(
    "chat_usage_counters",
    {
        subjectType: usageSubjectTypeEnum("subject_type").notNull(),
        subjectId: text("subject_id").notNull(),
        feature: text("feature").notNull().default("chat"),
        windowStartedAt: timestamp("window_started_at", { withTimezone: true })
            .notNull()
            .defaultNow(),
        windowEndsAt: timestamp("window_ends_at", { withTimezone: true }).notNull(),
        used: integer("used").notNull().default(0),
        limit: integer("limit").notNull().default(30),
        updatedAt: timestamp("updated_at", { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex("chat_usage_counters_subject_feature_unique").on(
            table.subjectType,
            table.subjectId,
            table.feature,
        ),
    ],
)

/**
 * Durable OCR job started from an already-uploaded menu photo. The job owns
 * its parsed state so a client can poll after backgrounding or a restart.
 */
export const aiOcrJobs = pgTable(
    "ai_ocr_jobs",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        userId: uuid("user_id")
            .notNull()
            .references(() => user.id, { onDelete: "cascade" }),
        cafeId: uuid("cafe_id")
            .notNull()
            .references(() => cafes.id, { onDelete: "cascade" }),
        cafeSlug: text("cafe_slug").notNull(),
        mediaUploadId: uuid("media_upload_id"),
        status: text("status").notNull().default("pending"),
        extractedItems: jsonb("extracted_items").notNull().default([]),
        items: jsonb("items").notNull().default([]),
        duplicates: jsonb("duplicates").notNull().default([]),
        error: text("error"),
        batchId: uuid("batch_id"),
        outcome: text("outcome"),
        saved: integer("saved").notNull().default(0),
        queued: integer("queued").notNull().default(0),
        createdAt: timestamp("created_at", { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp("updated_at", { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [index("ai_ocr_jobs_user_id_created_at_idx").on(table.userId, table.createdAt)],
)
