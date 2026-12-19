import { describe, expect, test } from "bun:test"
import {
    addManilaDays,
    currentMonthKey,
    formatYearMonthKey,
    getManilaDateKey,
    getManilaDayOfYear,
    getManilaWeekdayKey,
    getMonthWindow,
    isFutureMonth,
    listManilaDateKeysBetween,
    parseYearMonth,
    resolveLeaderboardMonth,
    subtractManilaDays,
} from "../manila"

describe("Manila calendar arithmetic", () => {
    test("a Manila month window is bounded by Manila midnights, not UTC midnights", () => {
        const window = getMonthWindow("2026-10")
        expect(window).not.toBeNull()
        expect(window!.startUtc.toISOString()).toBe("2026-09-30T16:00:00.000Z")
        expect(window!.endUtc.toISOString()).toBe("2026-10-31T16:00:00.000Z")
        expect(window!.startIso).toBe("2026-09-30T16:00:00.000Z")
        expect(window!.endIso).toBe("2026-10-31T16:00:00.000Z")
    })

    test("a late-night Manila instant near the month boundary belongs to Manila's month", () => {
        // 03:00 Manila on 1 October is still 30 September in UTC.
        expect(currentMonthKey(new Date("2026-09-30T19:00:00.000Z"))).toBe("2026-10")
        // 23:30 Manila on 30 September is still September in both.
        expect(currentMonthKey(new Date("2026-09-30T15:30:00.000Z"))).toBe("2026-09")
        // 00:30 Manila on 1 October.
        expect(currentMonthKey(new Date("2026-09-30T16:30:00.000Z"))).toBe("2026-10")
    })

    test("Manila weekday and day-of-year do not read the host timezone", () => {
        // 2026-01-01T00:30Z is 08:30 Manila on Thursday 1 January 2026.
        expect(getManilaWeekdayKey(new Date("2026-01-01T00:30:00.000Z"))).toBe("thu")
        expect(getManilaDayOfYear(new Date("2026-01-01T00:30:00.000Z"))).toBe(1)
        // 2026-12-31T16:30Z is already 1 January 2027 in Manila.
        expect(getManilaWeekdayKey(new Date("2026-12-31T16:30:00.000Z"))).toBe("fri")
        expect(getManilaDayOfYear(new Date("2026-12-31T16:30:00.000Z"))).toBe(1)
    })

    test("year-month parsing and formatting round-trip", () => {
        expect(parseYearMonth("2026-03")).toEqual({ year: 2026, month: 3 })
        expect(parseYearMonth("2026-13")).toBeNull()
        expect(parseYearMonth("2026-3")).toBeNull()
        expect(formatYearMonthKey({ year: 2026, month: 3 })).toBe("2026-03")
        expect(getMonthWindow("not-a-month")).toBeNull()
    })

    test("future months clamp to the current Manila month and past months survive", () => {
        const now = new Date("2026-12-19T01:46:00.000Z")
        expect(isFutureMonth({ year: 2027, month: 1 }, now)).toBe(true)
        expect(isFutureMonth({ year: 2026, month: 12 }, now)).toBe(false)
        expect(resolveLeaderboardMonth("2027-01", now)).toEqual({ year: 2026, month: 12 })
        expect(resolveLeaderboardMonth("2026-11", now)).toEqual({ year: 2026, month: 11 })
        expect(resolveLeaderboardMonth(undefined, now)).toEqual({ year: 2026, month: 12 })
    })
    test("Manila date keys and date ranges use explicit UTC+8 arithmetic", () => {
        expect(getManilaDateKey(new Date("2026-10-01T15:59:59.000Z"))).toBe("2026-10-01")
        expect(getManilaDateKey(new Date("2026-10-01T16:00:00.000Z"))).toBe("2026-10-02")
        const start = new Date("2026-10-01T17:00:00.000Z")
        const end = new Date("2026-10-03T01:00:00.000Z")
        expect(listManilaDateKeysBetween(start, end)).toEqual([
            "2026-10-02",
            "2026-10-03",
        ])
        expect(subtractManilaDays(new Date("2026-10-02T10:00:00.000Z"), 2).toISOString()).toBe(
            "2026-09-30T10:00:00.000Z",
        )
        expect(addManilaDays(new Date("2026-10-02T10:00:00.000Z"), 2).toISOString()).toBe(
            "2026-10-04T10:00:00.000Z",
        )
    })

})
