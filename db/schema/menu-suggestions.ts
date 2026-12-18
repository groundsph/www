import { pgTable, uuid, text, timestamp, jsonb } from "drizzle-orm/pg-core"
import { cafes } from "./tables"
import { user } from "./auth"

export const menuItemSuggestions = pgTable("menu_item_suggestions", {
    id: uuid("id").primaryKey().defaultRandom(),
    cafeId: uuid("cafe_id")
        .notNull()
        .references(() => cafes.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
        .notNull()
        .references(() => user.id, { onDelete: "cascade" }),
    type: text("type").notNull(), // 'add' | 'edit' | 'remove'
    targetItemId: uuid("target_item_id"), // for edit/remove, references cafeMenuItems.id
    suggestedData: jsonb("suggested_data").notNull(), // the proposed menu item data
    status: text("status").default("pending"), // 'pending' | 'approved' | 'rejected'
    // The Menu scan batch a suggestion belongs to: every suggestion produced by
    // one scan shares this id. Null for a suggestion made one item at a time,
    // which is reviewed on its own. Additive and nullable, so existing rows are
    // untouched and old code that never reads it stays correct.
    batchId: uuid("batch_id"),
    adminNotes: text("admin_notes"),
    reviewedBy: uuid("reviewed_by").references(() => user.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
})
