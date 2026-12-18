import { index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core"
import { user } from "./auth"

/**
 * A pending or completed direct-to-storage upload. The row is the only source
 * of the object key for completion and deletion; callers supply an upload id,
 * never a path or URL.
 */
export const mediaUploads = pgTable(
    "media_uploads",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        userId: uuid("user_id")
            .notNull()
            .references(() => user.id, { onDelete: "cascade" }),
        purpose: text("purpose").notNull(),
        bucket: text("bucket").notNull(),
        objectPath: text("object_path").notNull(),
        filename: text("filename").notNull(),
        declaredContentType: text("declared_content_type").notNull(),
        declaredSize: integer("declared_size").notNull(),
        actualContentType: text("actual_content_type"),
        actualSize: integer("actual_size"),
        checksumSha256: text("checksum_sha256"),
        status: text("status").default("pending").notNull(),
        publicUrl: text("public_url"),
        expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
        completedAt: timestamp("completed_at", { withTimezone: true }),
        createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    },
    (table) => [
        index("media_uploads_user_id_idx").on(table.userId),
        uniqueIndex("media_uploads_bucket_object_path_unique").on(
            table.bucket,
            table.objectPath
        ),
    ]
)
