import { and, eq, isNull } from "drizzle-orm"
import { cafeVisits, cafes, user } from "@/db/schema"
import { ApiError } from "../contract/errors"
import { getDatabase } from "../db"
import {
    DAY_MS,
    currentMonthKey,
    getManilaParts,
    getManilaTimeParts,
    getManilaWeekdayKey,
    parseYearMonth,
} from "../manila"
import { failValidation } from "../query"
import { activeSupporterCondition } from "../supporters"

export const VISIT_STATS_MIN_VISITS = 5
export const RECAP_PASSPORT_LIMIT = 4
export const STATS_REGULARS_LIMIT = 3

export const WEEKDAY_KEYS = [
    "mon",
    "tue",
    "wed",
    "thu",
    "fri",
    "sat",
    "sun",
] as const
export type WeekdayKey = (typeof WEEKDAY_KEYS)[number]

interface VisitRecord {
    cafeId: string
    visitedAtMs: number
    cafeName: string
    cafeSlug: string
    cafeThumbnail: string | null
    cityMunicipality: string
    province: string
}

interface CafeAggregate {
    cafeId: string
    name: string
    slug: string
    thumbnail: string | null
    visitCount: number
    latestVisitMs: number
}

export interface RecapCafeView {
    id: string
    name: string
    slug: string
    thumbnail: string | null
    visit_count: number
}

export interface RecapSummary {
    month: string
    visits: number
    cafes: number
    cities: number
    new_cafes: number
    most_visited_cafe: RecapCafeView
}

export interface RecapMonth extends RecapSummary {
    passport_cafes: RecapCafeView[]
}

export interface VisitStatsUnlocked {
    visit_count: number
    visits_needed: number
    weekday_visits: Record<WeekdayKey, number>
    top_weekday: WeekdayKey
    busiest_window: {
        start_hour: number
        end_hour: number
        visit_count: number
    }
    first_visit_share: number
    cities: number
    longest_week_streak: number
    regulars: RecapCafeView[]
}

export interface VisitStatsLocked {
    visit_count: number
    visits_needed: number
}

async function assertActiveSupporter(userId: string, now: Date): Promise<void> {
    const db = getDatabase()
    const [row] = await db
        .select({ id: user.id })
        .from(user)
        .where(
            and(
                eq(user.id, userId),
                isNull(user.deletedAt),
                activeSupporterCondition(now),
            ),
        )
        .limit(1)
    if (!row) {
        throw new ApiError("forbidden", {
            message: "Supporter only.",
            details: { reason: "supporter_only" },
        })
    }
}

async function loadVisits(userId: string): Promise<VisitRecord[]> {
    const db = getDatabase()
    const rows = await db
        .select({
            cafeId: cafeVisits.cafeId,
            visitedAt: cafeVisits.visitedAt,
            cafeName: cafes.name,
            cafeSlug: cafes.slug,
            cafeThumbnail: cafes.thumbnail,
            cityMunicipality: cafes.cityMunicipality,
            province: cafes.province,
        })
        .from(cafeVisits)
        .innerJoin(cafes, eq(cafeVisits.cafeId, cafes.id))
        .where(eq(cafeVisits.userId, userId))
    return rows.map((row) => ({
        cafeId: row.cafeId,
        visitedAtMs: new Date(row.visitedAt).getTime(),
        cafeName: row.cafeName,
        cafeSlug: row.cafeSlug,
        cafeThumbnail: row.cafeThumbnail,
        cityMunicipality: row.cityMunicipality,
        province: row.province,
    }))
}

function manilaMonthOf(visitedAtMs: number): string {
    return currentMonthKey(new Date(visitedAtMs))
}

function manilaWeekStartMs(visitedAtMs: number): number {
    const parts = getManilaParts(new Date(visitedAtMs))
    const dayUtc = Date.UTC(parts.year, parts.month - 1, parts.day)
    const dayOfWeek = new Date(dayUtc).getUTCDay()
    const daysSinceMonday = (dayOfWeek + 6) % 7
    return Date.UTC(
        parts.year,
        parts.month - 1,
        parts.day - daysSinceMonday,
    )
}

function countCities(visits: readonly VisitRecord[]): number {
    const cities = new Set<string>()
    for (const visit of visits) {
        cities.add(`${visit.cityMunicipality}\u0000${visit.province}`)
    }
    return cities.size
}

function earliestVisitByCafe(visits: readonly VisitRecord[]): Map<string, number> {
    const earliest = new Map<string, number>()
    for (const visit of visits) {
        const current = earliest.get(visit.cafeId)
        if (current === undefined || visit.visitedAtMs < current) {
            earliest.set(visit.cafeId, visit.visitedAtMs)
        }
    }
    return earliest
}

function aggregateCafes(visits: readonly VisitRecord[]): Map<string, CafeAggregate> {
    const aggregates = new Map<string, CafeAggregate>()
    for (const visit of visits) {
        const existing = aggregates.get(visit.cafeId)
        if (!existing) {
            aggregates.set(visit.cafeId, {
                cafeId: visit.cafeId,
                name: visit.cafeName,
                slug: visit.cafeSlug,
                thumbnail: visit.cafeThumbnail,
                visitCount: 1,
                latestVisitMs: visit.visitedAtMs,
            })
            continue
        }
        existing.visitCount += 1
        if (visit.visitedAtMs > existing.latestVisitMs) {
            existing.latestVisitMs = visit.visitedAtMs
        }
    }
    return aggregates
}

function compareText(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0
}

function rankCafes(aggregates: Map<string, CafeAggregate>): CafeAggregate[] {
    return [...aggregates.values()].sort(
        (a, b) =>
            b.visitCount - a.visitCount ||
            b.latestVisitMs - a.latestVisitMs ||
            compareText(a.name, b.name) ||
            compareText(a.cafeId, b.cafeId),
    )
}

function toCafeView(cafe: CafeAggregate): RecapCafeView {
    return {
        id: cafe.cafeId,
        name: cafe.name,
        slug: cafe.slug,
        thumbnail: cafe.thumbnail,
        visit_count: cafe.visitCount,
    }
}

function buildRecap(
    visits: readonly VisitRecord[],
    month: string,
): { summary: RecapSummary; passportCafes: RecapCafeView[] } {
    const monthVisits = visits.filter(
        (visit) => manilaMonthOf(visit.visitedAtMs) === month,
    )
    const earliest = earliestVisitByCafe(visits)
    const ranked = rankCafes(aggregateCafes(monthVisits))
    const newCafes = ranked.filter((cafe) => {
        const firstVisitMs = earliest.get(cafe.cafeId)
        return (
            firstVisitMs !== undefined &&
            manilaMonthOf(firstVisitMs) === month
        )
    }).length

    return {
        summary: {
            month,
            visits: monthVisits.length,
            cafes: ranked.length,
            cities: countCities(monthVisits),
            new_cafes: newCafes,
            most_visited_cafe: toCafeView(ranked[0]!),
        },
        passportCafes: ranked.slice(0, RECAP_PASSPORT_LIMIT).map(toCafeView),
    }
}

export async function readRecapMonths(
    userId: string,
    now: Date,
): Promise<{ months: RecapSummary[] }> {
    await assertActiveSupporter(userId, now)
    const visits = await loadVisits(userId)
    const currentMonth = currentMonthKey(now)
    const finishedMonths = new Set<string>()
    for (const visit of visits) {
        const month = manilaMonthOf(visit.visitedAtMs)
        if (month < currentMonth) finishedMonths.add(month)
    }
    const months = [...finishedMonths]
        .sort((a, b) => compareText(b, a))
        .map((month) => buildRecap(visits, month).summary)
    return { months }
}

export async function readRecapMonth(
    userId: string,
    month: string,
    now: Date,
): Promise<RecapMonth> {
    if (!parseYearMonth(month)) {
        failValidation("month", "month must use YYYY-MM.")
    }
    await assertActiveSupporter(userId, now)
    if (month >= currentMonthKey(now)) throw new ApiError("not_found")

    const visits = await loadVisits(userId)
    const hasVisit = visits.some(
        (visit) => manilaMonthOf(visit.visitedAtMs) === month,
    )
    if (!hasVisit) throw new ApiError("not_found")

    const { summary, passportCafes } = buildRecap(visits, month)
    return { ...summary, passport_cafes: passportCafes }
}

export async function readVisitStats(
    userId: string,
    now: Date,
): Promise<VisitStatsUnlocked | VisitStatsLocked> {
    await assertActiveSupporter(userId, now)
    const visits = await loadVisits(userId)
    const total = visits.length
    if (total < VISIT_STATS_MIN_VISITS) {
        return {
            visit_count: total,
            visits_needed: VISIT_STATS_MIN_VISITS - total,
        }
    }

    const weekdayVisits: Record<WeekdayKey, number> = {
        mon: 0,
        tue: 0,
        wed: 0,
        thu: 0,
        fri: 0,
        sat: 0,
        sun: 0,
    }
    const hourCounts = new Array<number>(24).fill(0)
    const earliest = new Map<string, number>()
    const weekStarts = new Set<number>()

    for (const visit of visits) {
        const instant = new Date(visit.visitedAtMs)
        weekdayVisits[getManilaWeekdayKey(instant)] += 1
        hourCounts[getManilaTimeParts(instant).hours] += 1
        weekStarts.add(manilaWeekStartMs(visit.visitedAtMs))

        const current = earliest.get(visit.cafeId)
        if (current === undefined || visit.visitedAtMs < current) {
            earliest.set(visit.cafeId, visit.visitedAtMs)
        }
    }

    let topWeekday: WeekdayKey = WEEKDAY_KEYS[0]
    let topWeekdayCount = -1
    for (const weekday of WEEKDAY_KEYS) {
        if (weekdayVisits[weekday] > topWeekdayCount) {
            topWeekdayCount = weekdayVisits[weekday]
            topWeekday = weekday
        }
    }

    let busiestStart = 0
    let busiestCount = -1
    for (let start = 0; start < 24; start += 1) {
        const count =
            hourCounts[start]! + hourCounts[(start + 1) % 24]!
        if (count > busiestCount) {
            busiestCount = count
            busiestStart = start
        }
    }

    let firstVisits = 0
    for (const visit of visits) {
        if (visit.visitedAtMs === earliest.get(visit.cafeId)) {
            firstVisits += 1
        }
    }

    const sortedWeeks = [...weekStarts].sort((a, b) => a - b)
    let longestWeekStreak = 0
    let currentStreak = 0
    let previousWeek: number | undefined
    for (const weekStart of sortedWeeks) {
        if (previousWeek !== undefined && weekStart - previousWeek === 7 * DAY_MS) {
            currentStreak += 1
        } else {
            currentStreak = 1
        }
        if (currentStreak > longestWeekStreak) {
            longestWeekStreak = currentStreak
        }
        previousWeek = weekStart
    }

    const regulars = rankCafes(aggregateCafes(visits))
        .slice(0, STATS_REGULARS_LIMIT)
        .map(toCafeView)

    return {
        visit_count: total,
        visits_needed: 0,
        weekday_visits: weekdayVisits,
        top_weekday: topWeekday,
        busiest_window: {
            start_hour: busiestStart,
            end_hour: (busiestStart + 2) % 24,
            visit_count: busiestCount,
        },
        first_visit_share: firstVisits / total,
        cities: countCities(visits),
        longest_week_streak: longestWeekStreak,
        regulars,
    }
}
