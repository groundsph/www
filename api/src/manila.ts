/**
 * Manila calendar arithmetic for the API.
 *
 * The Philippines is UTC+8 all year and has no daylight saving. Every month,
 * day and day-of-year in the product is a Manila calendar fact (UTC+8, no
 * DST), independent of the server's ambient timezone and never UTC's calendar
 * (ADR 0001). This is the API's own copy of the rule; the API does not import
 * the System's helpers (ADR 0004).
 *
 * Nothing in this module reads the ambient timezone: instants are built with
 * `Date.UTC` and read with `getUTC*`, and tests assert absolute instants.
 */

export const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000
export const DAY_MS = 24 * 60 * 60 * 1000
export const MANILA_TIME_ZONE = "Asia/Manila"

export interface YearMonth {
    year: number
    month: number
}

export interface MonthWindow {
    yearMonth: string
    startUtc: Date
    endUtc: Date
    startIso: string
    endIso: string
}

export type ManilaMonthWindow = MonthWindow

export function parseYearMonth(yearMonth: string): YearMonth | null {
    const match = /^(\d{4})-(\d{2})$/.exec(yearMonth)
    if (!match) return null

    const year = Number.parseInt(match[1], 10)
    const month = Number.parseInt(match[2], 10)
    if (month < 1 || month > 12) return null
    if (year < 2020 || year > 2100) return null

    return { year, month }
}

export const parseManilaYearMonth = parseYearMonth

export function formatYearMonthKey(yearMonth: YearMonth): string {
    return `${yearMonth.year}-${String(yearMonth.month).padStart(2, "0")}`
}

/** Wall-clock parts of a UTC instant in Manila (UTC+8). */
export function getManilaParts(instant: Date = new Date()): {
    year: number
    month: number
    day: number
} {
    const shifted = new Date(instant.getTime() + MANILA_OFFSET_MS)
    return {
        year: shifted.getUTCFullYear(),
        month: shifted.getUTCMonth() + 1,
        day: shifted.getUTCDate(),
    }
}

/** Wall-clock time of day in Manila, for opening-hours comparisons. */
export function getManilaTimeParts(
    now: Date = new Date(),
): { hours: number; minutes: number } {
    const shifted = new Date(now.getTime() + MANILA_OFFSET_MS)
    return { hours: shifted.getUTCHours(), minutes: shifted.getUTCMinutes() }
}

/** The Manila calendar date of a UTC instant as `YYYY-MM-DD`. */
export function getManilaDateKey(instant: Date = new Date()): string {
    const { year, month, day } = getManilaParts(instant)
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
}

export function currentMonthKey(now: Date = new Date()): string {
    return formatYearMonthKey(getManilaParts(now))
}

export function currentDayKey(now: Date = new Date()): string {
    return getManilaDateKey(now)
}

export function getManilaWeekdayKey(
    now: Date = new Date(),
): "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun" {
    const shifted = new Date(now.getTime() + MANILA_OFFSET_MS)
    const days = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const
    return days[shifted.getUTCDay()]
}

export function getManilaDayOfYear(now: Date = new Date()): number {
    const { year, month, day } = getManilaParts(now)
    const startOfYear = Date.UTC(year, 0, 1)
    const thisDay = Date.UTC(year, month - 1, day)
    return Math.floor((thisDay - startOfYear) / DAY_MS) + 1
}

/** The UTC bounds of the Manila calendar day containing `now`. */
export function getManilaDayWindow(now: Date = new Date()): {
    dayKey: string
    startUtc: Date
    endUtc: Date
} {
    const { year, month, day } = getManilaParts(now)
    const startUtc = new Date(
        Date.UTC(year, month - 1, day) - MANILA_OFFSET_MS,
    )
    const endUtc = new Date(startUtc.getTime() + DAY_MS)
    return {
        dayKey: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
        startUtc,
        endUtc,
    }
}

/**
 * Shift an instant by whole Manila calendar days.
 *
 * Manila has no DST, so a calendar day is always exactly 24 hours. The
 * explicit millisecond arithmetic never consults the host timezone, unlike
 * `Date.prototype.setDate`.
 */
export function addManilaDays(instant: Date, days: number): Date {
    return new Date(instant.getTime() + days * DAY_MS)
}

export function subtractManilaDays(instant: Date, days: number): Date {
    return addManilaDays(instant, -days)
}

/**
 * Every Manila calendar date key (`YYYY-MM-DD`) between two instants,
 * inclusive and in ascending order.
 */
export function listManilaDateKeysBetween(start: Date, end: Date): string[] {
    const startParts = getManilaParts(start)
    const endParts = getManilaParts(end)
    let cursor = Date.UTC(
        startParts.year,
        startParts.month - 1,
        startParts.day,
    )
    const endCursor = Date.UTC(endParts.year, endParts.month - 1, endParts.day)
    const keys: string[] = []
    while (cursor <= endCursor) {
        keys.push(new Date(cursor).toISOString().slice(0, 10))
        cursor += DAY_MS
    }
    return keys
}

/** The UTC bounds of a Manila calendar month. */
export function getMonthWindow(yearMonth: string): MonthWindow | null {
    const parsed = parseYearMonth(yearMonth)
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

export const getManilaMonthWindow = getMonthWindow

export function getLastNMonths(n: number, now: Date = new Date()): string[] {
    if (n < 1) return []

    const { year: currentYear, month: currentMonth } = getManilaParts(now)
    const months: string[] = []

    for (let i = 0; i < n; i += 1) {
        let year = currentYear
        let month = currentMonth - i
        while (month <= 0) {
            year -= 1
            month += 12
        }
        months.push(formatYearMonthKey({ year, month }))
    }

    return months
}

export function isFutureMonth(
    yearMonth: YearMonth,
    now: Date = new Date(),
): boolean {
    const current = getManilaParts(now)
    if (yearMonth.year > current.year) return true
    if (yearMonth.year === current.year && yearMonth.month > current.month) {
        return true
    }
    return false
}

export function resolveLeaderboardMonth(
    yearMonth: string | null | undefined,
    now: Date = new Date(),
): YearMonth {
    const parsed = parseYearMonth(yearMonth || "")
    if (!parsed || isFutureMonth(parsed, now)) {
        return parseYearMonth(currentMonthKey(now))!
    }
    return parsed
}
