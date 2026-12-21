import { and, db, eq, sql } from "@/db"
import { cafes, cafeVisits } from "@/db/schema"
import { currentMonthKey, getLastNMonths, getMonthWindow } from "../manila"
import type { DailyContext, DailyJobResult } from "./types"

const DEFAULT_HIDDEN_GEM_VISITOR_THRESHOLD = 50

export interface HiddenGemEvaluation {
    cafeId: string
    cafeName: string
    uniqueVisitors: number
    threshold: number
    graduated: boolean
}

export interface EvaluateHiddenGemsData {
    period: string
    threshold: number
    cafesEvaluated: number
    cafesGraduated: number
    startDate: string
    endDate: string
    results: HiddenGemEvaluation[]
}

export function hiddenGemVisitorThreshold(context: DailyContext): number {
    if (context.hiddenGemThreshold !== undefined) {
        return context.hiddenGemThreshold
    }
    const parsed = Number.parseInt(
        process.env.HIDDEN_GEM_VISITOR_THRESHOLD ?? "",
        10,
    )
    return Number.isFinite(parsed) ? parsed : DEFAULT_HIDDEN_GEM_VISITOR_THRESHOLD
}

/**
 * Evaluate hidden gem cafes against the previous Manila calendar month.
 *
 * A cafe graduates when distinct visitors in the previous month reach the
 * threshold. Every candidate is marked `hidden_gem_last_evaluated_period`,
 * graduated or not, which makes re-running the job inside the same month a
 * no-op. The month window is anchored to Asia/Manila (ADR 0001): the System's
 * original built local `Date` bounds, which on a UTC server evaluated the
 * wrong month for the first eight hours of every month.
 */
export async function evaluateHiddenGems(
    context: DailyContext,
): Promise<DailyJobResult<EvaluateHiddenGemsData>> {
    const currentMonth = currentMonthKey(context.now)
    const period = getLastNMonths(2, context.now)[1] ?? currentMonth
    const window = getMonthWindow(period)
    if (!window) {
        throw new Error(`Cannot resolve the Manila month window for ${period}`)
    }

    const threshold = hiddenGemVisitorThreshold(context)

    const candidates = await db
        .select({ id: cafes.id, name: cafes.name })
        .from(cafes)
        .where(
            and(
                eq(cafes.isHiddenGem, true),
                eq(cafes.isActive, true),
                sql`(${cafes.hiddenGemLastEvaluatedPeriod} IS NULL OR ${cafes.hiddenGemLastEvaluatedPeriod} != ${period})`,
            ),
        )

    const errors: string[] = []
    const results: HiddenGemEvaluation[] = []
    let graduatedCount = 0

    for (const cafe of candidates) {
        try {
            const visitors = await db
                .select({
                    uniqueVisitors: sql<number>`COUNT(DISTINCT ${cafeVisits.userId})`,
                })
                .from(cafeVisits)
                .where(
                    and(
                        eq(cafeVisits.cafeId, cafe.id),
                        sql`${cafeVisits.visitedAt} >= ${window.startIso}`,
                        sql`${cafeVisits.visitedAt} < ${window.endIso}`,
                    ),
                )
            const uniqueVisitors = Number(visitors[0]?.uniqueVisitors ?? 0)
            const shouldGraduate = uniqueVisitors >= threshold

            await db.transaction(async (tx) => {
                if (shouldGraduate) {
                    await tx
                        .update(cafes)
                        .set({
                            isHiddenGem: false,
                            hiddenGemGraduatedAt: context.now,
                            updatedAt: context.now,
                        })
                        .where(eq(cafes.id, cafe.id))
                }

                await tx
                    .update(cafes)
                    .set({ hiddenGemLastEvaluatedPeriod: period })
                    .where(eq(cafes.id, cafe.id))
            })

            if (shouldGraduate) graduatedCount += 1
            results.push({
                cafeId: cafe.id,
                cafeName: cafe.name,
                uniqueVisitors,
                threshold,
                graduated: shouldGraduate,
            })
        } catch (error) {
            errors.push(
                `cafe ${cafe.id}: ${
                    error instanceof Error ? error.message : String(error)
                }`,
            )
        }
    }

    return {
        ok: errors.length === 0,
        summary: `${results.length} hidden gem cafe(s) evaluated for ${period}, ${graduatedCount} graduated`,
        errors: errors.length > 0 ? errors : undefined,
        data: {
            period,
            threshold,
            cafesEvaluated: results.length,
            cafesGraduated: graduatedCount,
            startDate: window.startUtc.toISOString(),
            endDate: window.endUtc.toISOString(),
            results,
        },
    }
}
