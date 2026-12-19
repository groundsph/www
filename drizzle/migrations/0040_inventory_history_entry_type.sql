-- Inventory history for both restocks and stock adjustments (ticket 50).
-- Additive only: a new enum plus a defaulted column on the existing history
-- table, so existing rows remain valid restock records.
CREATE TYPE "public"."inventory_history_entry_type" AS ENUM('restock', 'adjustment');--> statement-breakpoint
ALTER TABLE "public"."inventory_restock_history"
	ADD COLUMN IF NOT EXISTS "entry_type" "public"."inventory_history_entry_type" NOT NULL DEFAULT 'restock';
