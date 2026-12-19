import {
    pgTable,
    uuid,
    text,
    integer,
    timestamp,
    index,
} from "drizzle-orm/pg-core"
import { user } from "./auth"

export const syncReports = pgTable(
    "sync_reports",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        userId: uuid("user_id")
            .notNull()
            .references(() => user.id, { onDelete: "cascade" }),
        deviceId: text("device_id"),
        packVersion: text("pack_version").notNull(),
        schemaVersion: integer("schema_version").notNull(),
        appVersion: text("app_version"),
        reportedAt: timestamp("reported_at", { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => ({
        userReportedAtIdx: index("sync_reports_user_id_reported_at_idx").on(
            table.userId,
            table.reportedAt,
        ),
    }),
)
