import {
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from "drizzle-orm/pg-core"
import { user } from "./auth"

/**
 * Materialised per-person widget payloads. The API's scheduled job refreshes
 * these rows so a widget read is a validator check and a row read rather than
 * an aggregation, and the shared parts are served from /v1/widgets/public/*.
 */
export const widgetSnapshots = pgTable(
    "widget_snapshots",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        userId: uuid("user_id")
            .notNull()
            .references(() => user.id, { onDelete: "cascade" }),
        kind: text("kind").notNull(),
        payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
        etag: text("etag").notNull(),
        computedAt: timestamp("computed_at", { withTimezone: true })
            .notNull()
            .defaultNow(),
        validUntil: timestamp("valid_until", { withTimezone: true }).notNull(),
    },
    (table) => ({
        userKindIdx: uniqueIndex("widget_snapshots_user_id_kind_idx").on(
            table.userId,
            table.kind,
        ),
        userIdIdx: index("widget_snapshots_user_id_idx").on(table.userId),
    }),
)
