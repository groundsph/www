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
 * Idempotency records for setting favourite membership. A retry with the same
 * user, cafe operation and idempotency key replays the stored response instead
 * of changing membership again.
 */
export const favoriteIdempotencyKeys = pgTable(
    "favorite_idempotency_keys",
    {
        userId: uuid("user_id")
            .notNull()
            .references(() => user.id, { onDelete: "cascade" }),
        operation: text("operation").notNull(),
        idempotencyKey: text("idempotency_key").notNull(),
        responseStatus: integer("response_status").notNull().default(200),
        responseBody: jsonb("response_body").notNull(),
        createdAt: timestamp("created_at", { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => ({
        pk: primaryKey({
            columns: [table.userId, table.operation, table.idempotencyKey],
        }),
    }),
)
