/**
 * Manila calendar month arithmetic for the community events surface.
 *
 * The Philippines is UTC+8 all year and has no daylight saving. A month in
 * GroundsPH is a Manila calendar month (ADR 0001), so its UTC bounds are built
 * with `Date.UTC` and an explicit eight-hour offset — never with local-time
 * `new Date(year, month, day)`, which depends on the runtime's timezone (the
 * databases and production servers run UTC while developer machines do not).
 */
export const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000

export interface ManilaMonthWindow {
    yearMonth: string
    startUtc: Date
    endUtc: Date
    startIso: string
    endIso: string
}

const YEAR_MONTH_PATTERN = /^(\d{4})-(\d{2})$/

export function parseManilaYearMonth(
    yearMonth: string,
): { year: number; month: number } | null {
    const match = YEAR_MONTH_PATTERN.exec(yearMonth)
    if (!match) return null
    const year = Number(match[1])
    const month = Number(match[2])
    if (!Number.isInteger(year) || !Number.isInteger(month)) return null
    if (month < 1 || month > 12) return null
    if (year < 2020 || year > 2100) return null
    return { year, month }
}

/**
 * `[startUtc, endUtc)` bounds of a Manila calendar month.
 *
 * For example `2026-04` spans `2026-03-31T16:00:00.000Z` (Manila midnight on
 * 1 April) up to, but not including, `2026-04-30T16:00:00.000Z` (Manila
 * midnight on 1 May).
 */
export function getManilaMonthWindow(yearMonth: string): ManilaMonthWindow | null {
    const parsed = parseManilaYearMonth(yearMonth)
    if (!parsed) return null

    const startUtc = new Date(
        Date.UTC(parsed.year, parsed.month - 1, 1) - MANILA_OFFSET_MS,
    )
    const endUtc = new Date(
        Date.UTC(parsed.year, parsed.month, 1) - MANILA_OFFSET_MS,
    )

    return {
        yearMonth,
        startUtc,
        endUtc,
        startIso: startUtc.toISOString(),
        endIso: endUtc.toISOString(),
    }
}
