"use server"

import { db } from "@/db"
import { sql } from "drizzle-orm"

/**
 * Recompute a cafe's price level from its available menu items.
 *
 * The calculation and write live in the database (ADR 0006): the trigger on
 * `cafe_menu_items` keeps this counter current for every writer, and this
 * helper delegates to the same function for the explicit admin repair path.
 */
export async function recalculatePriceLevel(cafeId: string): Promise<void> {
    await db.execute(
        sql`SELECT public.recalculate_cafe_price_level(${cafeId}::uuid)`
    )
}
