import { ApiError } from "../contract/errors"
import { queryRows } from "./database"
import { publicCafeWhere } from "./filters"
import { currentMonthKey, getLastNMonths, getMonthWindow } from "./manila-calendar"

function toIso(value: Date | string | null): string | null {
    if (value === null || value === undefined) return null
    if (value instanceof Date) return value.toISOString()
    return value
}

async function countUniqueVisitors(
    cafeId: string,
    window: { startUtc: Date; endUtc: Date },
): Promise<number> {
    const rows = await queryRows<{ unique_visitors: number | string }>(
        `SELECT COUNT(DISTINCT user_id) AS unique_visitors
         FROM cafe_visits
         WHERE cafe_id = $1
           AND visited_at >= $2
           AND visited_at < $3`,
        [cafeId, window.startUtc, window.endUtc],
    )
    return Number(rows[0]?.unique_visitors ?? 0)
}

export async function getHiddenGemStatsBySlug(slug: string, now: Date = new Date()) {
    const cafeRows = await queryRows<{
        id: string
        is_hidden_gem: boolean | null
        hidden_gem_since: Date | string | null
        hidden_gem_last_evaluated_period: string | null
        hidden_gem_graduated_at: Date | string | null
    }>(
        `SELECT
            id,
            is_hidden_gem,
            hidden_gem_since,
            hidden_gem_last_evaluated_period,
            hidden_gem_graduated_at
         FROM cafes
         WHERE slug = $1 AND ${publicCafeWhere()}
         LIMIT 1`,
        [slug],
    )

    const cafe = cafeRows[0]
    if (!cafe) throw new ApiError("not_found")

    const currentWindow = getMonthWindow(currentMonthKey(now))
    const previousMonth = getLastNMonths(2, now)[1] ?? currentMonthKey(now)
    const previousWindow = getMonthWindow(previousMonth)

    const [currentMonthVisitors, previousMonthVisitors] = await Promise.all([
        currentWindow ? countUniqueVisitors(cafe.id, currentWindow) : Promise.resolve(0),
        previousWindow ? countUniqueVisitors(cafe.id, previousWindow) : Promise.resolve(0),
    ])

    return {
        isHiddenGem: cafe.is_hidden_gem ?? false,
        hiddenGemSince: toIso(cafe.hidden_gem_since),
        lastEvaluatedPeriod: cafe.hidden_gem_last_evaluated_period,
        graduatedAt: toIso(cafe.hidden_gem_graduated_at),
        currentMonthVisitors,
        previousMonthVisitors,
    }
}
