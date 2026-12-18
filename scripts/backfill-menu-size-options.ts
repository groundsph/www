#!/usr/bin/env bun
/**
 * Convert size/price text sitting in `cafe_menu_items.description` into proper
 * `size_options` entries (`[{ label, price }]`) for OCR-scanned items.
 *
 * Only touches items with no `size_options` yet; descriptions that are ordinary
 * prose are left alone. Parsing lives in utils/menu-size.ts and is unit-tested
 * against the real production shapes ("Hot 12oz 190 / 16oz 210; Iced 16oz
 * 200 / 22oz 220", "Available in 16oz (220.00) and 22oz (240.00)").
 *
 * Dry run by default; pass --apply to write.
 *
 * Usage:
 *   DATABASE_URL=... bun run scripts/backfill-menu-size-options.ts
 *   DATABASE_URL=... bun run scripts/backfill-menu-size-options.ts --apply
 */
import { eq } from "drizzle-orm"
import { db } from "@/db"
import { cafeMenuItems } from "@/db/schema/tables"
import { parseSizeOptionsFromDescription } from "@/utils/menu-size"

const APPLY = process.argv.includes("--apply")

const items = await db
    .select({
        id: cafeMenuItems.id,
        name: cafeMenuItems.name,
        price: cafeMenuItems.price,
        description: cafeMenuItems.description,
        sizeOptions: cafeMenuItems.sizeOptions,
    })
    .from(cafeMenuItems)

const updates: Array<{
    id: string
    name: string
    before: string
    description: string | null
    sizeOptions: Array<{ label: string; price: number }>
}> = []
let withDescription = 0
let alreadySized = 0

for (const item of items) {
    if (!item.description) continue
    withDescription += 1
    if (item.sizeOptions && item.sizeOptions.length > 0) {
        alreadySized += 1
        continue
    }
    const parsed = parseSizeOptionsFromDescription(item.description, item.price)
    if (!parsed) continue
    updates.push({
        id: item.id,
        name: item.name,
        before: item.description,
        description: parsed.description,
        sizeOptions: parsed.sizeOptions,
    })
}

console.log(
    `Menu items: ${items.length} · with description: ${withDescription} · already have sizes: ${alreadySized} · convertible: ${updates.length}`,
)
for (const update of updates) {
    const sizes = update.sizeOptions
        .map((size) => `${size.label} ₱${size.price}`)
        .join(", ")
    console.log(`  ${update.name}: "${update.before}" → [${sizes}]${update.description ? ` · desc "${update.description}"` : ""}`)
}

if (!APPLY) {
    console.log("Dry run — pass --apply to write these changes.")
    process.exit(0)
}

for (const update of updates) {
    await db
        .update(cafeMenuItems)
        .set({
            sizeOptions: update.sizeOptions,
            description: update.description,
        })
        .where(eq(cafeMenuItems.id, update.id))
}
console.log(`Applied ${updates.length} menu item update(s).`)
