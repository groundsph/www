#!/usr/bin/env bun
/**
 * Recompute `cafes.price_level` from each cafe's available menu item prices.
 *
 * Uses the same rule as every menu write path (app/api/actions/price-level.ts
 * → utils/price-level.ts): average of available items, only applied when the
 * cafe has at least five available items. Cafes with fewer items keep whatever
 * price level they had, exactly like the runtime path.
 *
 * Dry run by default; pass --apply to write.
 *
 * Usage:
 *   DATABASE_URL=... bun run scripts/recompute-price-levels.ts
 *   DATABASE_URL=... bun run scripts/recompute-price-levels.ts --apply
 */
import { eq } from "drizzle-orm"
import { db } from "@/db"
import { cafeMenuItems, cafes } from "@/db/schema/tables"
import { calculatePriceLevel } from "@/utils/price-level"

const APPLY = process.argv.includes("--apply")

const items = await db
    .select({ cafeId: cafeMenuItems.cafeId, price: cafeMenuItems.price })
    .from(cafeMenuItems)
    .where(eq(cafeMenuItems.isAvailable, true))

const pricesByCafe = new Map<string, number[]>()
for (const row of items) {
    const prices = pricesByCafe.get(row.cafeId)
    if (prices) prices.push(row.price)
    else pricesByCafe.set(row.cafeId, [row.price])
}

const cafeRows = await db
    .select({ id: cafes.id, name: cafes.name, priceLevel: cafes.priceLevel })
    .from(cafes)

const updates: Array<{ id: string; name: string; from: string; to: string }> = []
let skippedTooFew = 0

for (const cafe of cafeRows) {
    const prices = pricesByCafe.get(cafe.id)
    if (!prices || prices.length === 0) continue
    const next = calculatePriceLevel(prices)
    if (!next) {
        skippedTooFew += 1
        continue
    }
    if (next !== cafe.priceLevel) {
        updates.push({ id: cafe.id, name: cafe.name, from: cafe.priceLevel, to: next })
    }
}

console.log(
    `Cafes with menu items: ${[...pricesByCafe.keys()].length} · too few items to derive a level: ${skippedTooFew} · changes: ${updates.length}`,
)
for (const update of updates) {
    console.log(`  ${update.name}: ${update.from} → ${update.to}`)
}

if (!APPLY) {
    console.log("Dry run — pass --apply to write these changes.")
    process.exit(0)
}

for (const update of updates) {
    await db
        .update(cafes)
        .set({ priceLevel: update.to as typeof cafes.$inferInsert.priceLevel })
        .where(eq(cafes.id, update.id))
}
console.log(`Applied ${updates.length} price level update(s).`)
