import { pgTable, text, boolean, timestamp, integer } from "drizzle-orm/pg-core"

export const featureFlags = pgTable("feature_flags", {
    key: text("key").primaryKey(),
    enabled: boolean("enabled").notNull().default(true),
    platform: text("platform"),
    minVersion: text("min_version"),
    rolloutPct: integer("rollout_pct").notNull().default(100),
    updatedAt: timestamp("updated_at", { withTimezone: true })
        .notNull()
        .defaultNow(),
})
