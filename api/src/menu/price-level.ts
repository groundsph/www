import { and, db, eq, sql } from "@/db"
import { cafeMenuItems, cafes } from "@/db/schema/tables"

export type PriceLevel = "budget" | "mid" | "premium" | "luxury"

const PRICE_LEVEL_RANGES: Array<{ min: number; max: number; level: PriceLevel }> = [
    { min: 0, max: 150, level: "budget" },
    { min: 150, max: 250, level: "mid" },
    { min: 250, max: 400, level: "premium" },
    { min: 400, max: Infinity, level: "luxury" },
]

const MIN_ITEMS_FOR_AUTO_CALC = 5

export function calculatePriceLevel(prices: number[]): PriceLevel | null {
    if (prices.length < MIN_ITEMS_FOR_AUTO_CALC) return null
    const avg = prices.reduce((sum, price) => sum + price, 0) / prices.length
    for (const range of PRICE_LEVEL_RANGES) {
        if (avg >= range.min && avg < range.max) return range.level
    }
    return "luxury"
}

function isMissingFunctionError(error: unknown): boolean {
    if (!error || typeof error !== "object") return false
    const record = error as { code?: unknown; message?: unknown; cause?: unknown }
    if (record.code === "42883") return true
    if (typeof record.message === "string" && /does not exist/i.test(record.message)) {
        return /function/i.test(record.message)
    }
    return record.cause ? isMissingFunctionError(record.cause) : false
}

/**
 * Recompute a cafe's price level from its available menu items.
 *
 * Production and the rehearsed database own the rule in PostgreSQL (ADR 0006).
 * A scratch database created before that migration has neither the function nor
 * the trigger, so the same five-item rule is applied here as a fallback rather
 * than leaving the counter stale.
 */
export async function recalculatePriceLevel(cafeId: string): Promise<void> {
    try {
        await db.execute(
            sql`SELECT public.recalculate_cafe_price_level(${cafeId}::uuid)`,
        )
        return
    } catch (error) {
        if (!isMissingFunctionError(error)) throw error
    }

    const rows = await db
        .select({ price: cafeMenuItems.price })
        .from(cafeMenuItems)
        .where(
            and(
                eq(cafeMenuItems.cafeId, cafeId),
                eq(cafeMenuItems.isAvailable, true),
            ),
        )
    const level = calculatePriceLevel(rows.map((row) => Number(row.price)))
    if (!level) return
    await db
        .update(cafes)
        .set({ priceLevel: level })
        .where(eq(cafes.id, cafeId))
}
