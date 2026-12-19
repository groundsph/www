import {
    integer,
    jsonb,
    pgTable,
    primaryKey,
    text,
    timestamp,
    uuid,
} from "drizzle-orm/pg-core"
import { user } from "./auth"

/**
 * Idempotency records for cafe submissions. A retry with the same user,
 * operation and idempotency key replays the stored response instead of
 * creating a second cafe.
 */
export const cafeSubmissionIdempotencyKeys = pgTable(
    "cafe_submission_idempotency_keys",
    {
        userId: uuid("user_id")
            .notNull()
            .references(() => user.id, { onDelete: "cascade" }),
        operation: text("operation").notNull(),
        idempotencyKey: text("idempotency_key").notNull(),
        responseStatus: integer("response_status").notNull().default(201),
        responseBody: jsonb("response_body").notNull(),
        createdAt: timestamp("created_at", { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => ({
        pk: primaryKey({
            columns: [table.userId, table.operation, table.idempotencyKey],
        }),
    })
)
