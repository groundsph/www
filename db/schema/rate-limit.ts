import { check, index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core"
import { sql } from "drizzle-orm"

/**
 * Shared fixed-window rate-limit counters for the API. Every process serving
 * the API increments the same row through one atomic upsert, so a limit is not
 * bypassed by which process (or which application) handled the request.
 */
export const rateLimitBuckets = pgTable(
    "rate_limit_buckets",
    {
        bucketKey: text("bucket_key").primaryKey(),
        scope: text("scope").notNull(),
        subjectType: text("subject_type").notNull(),
        subjectId: text("subject_id").notNull(),
        windowStartedAt: timestamp("window_started_at", { withTimezone: true }).notNull(),
        requestCount: integer("request_count").default(0).notNull(),
        updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    },
    (table) => [
        check(
            "rate_limit_buckets_subject_type_check",
            sql`${table.subjectType} in ('user', 'device', 'ip')`,
        ),
        index("rate_limit_buckets_scope_idx").on(table.scope),
    ],
)
