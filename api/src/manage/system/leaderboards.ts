import { and, db, eq, inArray, isNull, or, sql } from "@/db"
import {
    cafePageViews,
    cafes,
    cafeVisits,
    monthlyLeaderboardSnapshots,
    reviews,
    user as userTable,
} from "@/db/schema"
import { ApiError } from "../../contract/errors"
import { isActiveSupporterRow } from "../../supporters"
import type { Viewer } from "../../identity/types"
import { applyTieRanking } from "@/utils/leaderboard"
import {
    formatYearMonthKey,
    getLastNMonths,
    getMonthWindow,
    isFutureMonth,
    parseYearMonth,
} from "@/utils/date/leaderboard-months"
import { publicCafeConditions } from "@/utils/filters"
import { PH_REGIONS } from "@/utils/ph-regions"
import { stableEntityId, writeAudit } from "./audit"

const SNAPSHOT_LIMIT = 100

function failValidation(field: string, message: string): never {
    throw new ApiError("validation_failed", {
        details: { issues: [{ path: field, message }] },
    })
}

function asRecord(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {}
    return value as Record<string, unknown>
}

function readStringList(value: unknown): string[] {
    if (Array.isArray(value)) {
        return value
            .flatMap((entry) => readStringList(entry))
            .map((entry) => entry.trim())
            .filter(Boolean)
    }
    if (typeof value !== "string") return []
    return value
        .split(",")
        .map((entry) => entry.trim())
        .filter(Boolean)
}

function normalizeMonths(raw: string[]): string[] {
    const seen = new Set<string>()
    const result: string[] = []
    for (const entry of raw) {
        const month = entry.trim()
        if (!parseYearMonth(month)) {
            failValidation(
                "months",
                `Invalid month "${month}". Use YYYY-MM (for example 2026-01).`,
            )
        }
        if (seen.has(month)) continue
        seen.add(month)
        result.push(month)
    }
    return result
}

export function parseMonthsInput(
    sources: unknown[],
    options: { allowDefault?: boolean } = {},
): string[] {
    for (const source of sources) {
        const record = asRecord(source)
        const direct =
            record.months !== undefined
                ? record.months
                : record.month !== undefined
                  ? record.month
                  : record.year_month !== undefined
                    ? record.year_month
                    : record.yearMonth
        let months = normalizeMonths(readStringList(direct))

        if (
            months.length === 0 &&
            typeof record.from === "string" &&
            typeof record.to === "string" &&
            record.from.trim() &&
            record.to.trim()
        ) {
            const from = record.from.trim()
            const to = record.to.trim()
            if (!parseYearMonth(from) || !parseYearMonth(to)) {
                failValidation("from", "from and to must be YYYY-MM months.")
            }
            const start = from <= to ? from : to
            const end = from <= to ? to : from
            // getMonthsBetween returns newest first; either order is fine.
            months = normalizeMonths(
                getMonthsBetweenForApi(start, end),
            )
        }

        if (months.length > 0) return months
    }

    if (options.allowDefault) {
        return getLastNMonths(6)
    }
    failValidation("months", "At least one month (YYYY-MM) is required.")
}

/** Local month walker so this module only depends on the Manila helpers it uses. */
function getMonthsBetweenForApi(startMonthKey: string, endMonthKey: string): string[] {
    const start = parseYearMonth(startMonthKey)
    const end = parseYearMonth(endMonthKey)
    if (!start || !end) return []
    const startIndex = start.year * 12 + (start.month - 1)
    const endIndex = end.year * 12 + (end.month - 1)
    if (endIndex < startIndex) return []
    const months: string[] = []
    for (let index = endIndex; index >= startIndex; index -= 1) {
        months.push(
            formatYearMonthKey({
                year: Math.floor(index / 12),
                month: (index % 12) + 1,
            }),
        )
    }
    return months
}

export function parseOptionalBoolean(
    sources: unknown[],
    field: string,
): boolean | undefined {
    for (const source of sources) {
        const record = asRecord(source)
        const raw = record[field]
        if (raw === undefined) continue
        if (typeof raw === "boolean") return raw
        if (typeof raw === "string") {
            const normalized = raw.trim().toLowerCase()
            if (normalized === "true" || normalized === "1") return true
            if (normalized === "false" || normalized === "0") return false
        }
        failValidation(field, `${field} must be true or false.`)
    }
    return undefined
}

export interface SnapshotStatusItem {
    yearMonth: string
    year_month: string
    userCount: number
    user_count: number
    cafeCount: number
    cafe_count: number
    hasMissing: boolean
    has_missing: boolean
    missing: boolean
}

export async function getLeaderboardSnapshotStatus(months: string[]): Promise<{
    data: SnapshotStatusItem[]
    months: SnapshotStatusItem[]
    missing: string[]
}> {
    const normalized = normalizeMonths(months)
    if (normalized.length === 0) {
        failValidation("months", "At least one month (YYYY-MM) is required.")
    }

    const rows = await db
        .select({
            yearMonth: monthlyLeaderboardSnapshots.yearMonth,
            type: monthlyLeaderboardSnapshots.type,
            count: sql<number>`count(*)::int`,
        })
        .from(monthlyLeaderboardSnapshots)
        .where(inArray(monthlyLeaderboardSnapshots.yearMonth, normalized))
        .groupBy(
            monthlyLeaderboardSnapshots.yearMonth,
            monthlyLeaderboardSnapshots.type,
        )

    const byMonth = new Map<string, { user: number; cafe: number }>()
    for (const row of rows) {
        const counts = byMonth.get(row.yearMonth) ?? { user: 0, cafe: 0 }
        if (row.type === "user") counts.user = Number(row.count ?? 0)
        if (row.type === "cafe") counts.cafe = Number(row.count ?? 0)
        byMonth.set(row.yearMonth, counts)
    }

    const data = normalized.map((yearMonth): SnapshotStatusItem => {
        const counts = byMonth.get(yearMonth) ?? { user: 0, cafe: 0 }
        const hasMissing = counts.user === 0 || counts.cafe === 0
        return {
            yearMonth,
            year_month: yearMonth,
            userCount: counts.user,
            user_count: counts.user,
            cafeCount: counts.cafe,
            cafe_count: counts.cafe,
            hasMissing,
            has_missing: hasMissing,
            missing: hasMissing,
        }
    })

    return {
        data,
        months: data,
        missing: data.filter((item) => item.hasMissing).map((item) => item.yearMonth),
    }
}

interface UserLeaderboardEntry {
    rank: number
    userId: string
    username: string
    displayName: string
    avatarUrl: string | null
    isSupporter: boolean
    visitCount: number
    cafesVisited: number
    score: number
}

export async function computeUserLeaderboardLive(
    yearMonth: string,
    region: string | null,
    limit: number,
): Promise<UserLeaderboardEntry[]> {
    const window = getMonthWindow(yearMonth)
    if (!window) return []

    const userVisits = db
        .select({
            userId: cafeVisits.userId,
            cafesVisited: sql<number>`count(distinct ${cafeVisits.cafeId})`.as(
                "cafes_visited",
            ),
            visitDays: sql<number>`count(distinct (${cafeVisits.visitedAt} AT TIME ZONE 'Asia/Manila')::date)`.as(
                "visit_days",
            ),
            regionDiversity: sql<number>`count(distinct ${cafes.region})`.as(
                "region_diversity",
            ),
        })
        .from(cafeVisits)
        .innerJoin(cafes, eq(cafeVisits.cafeId, cafes.id))
        .where(
            and(
                sql`${cafeVisits.visitedAt} >= ${window.startIso}`,
                sql`${cafeVisits.visitedAt} < ${window.endIso}`,
                ...publicCafeConditions(),
                region ? eq(cafes.region, region) : undefined,
            ),
        )
        .groupBy(cafeVisits.userId)
        .as("user_visits")

    const userReviews = db
        .select({
            userId: reviews.userId,
            reviewCount: sql<number>`count(distinct ${reviews.id})`.as(
                "review_count",
            ),
            likesReceived: sql<number>`coalesce(sum(${reviews.likesCount}), 0)`.as(
                "likes_received",
            ),
            photoCount: sql<number>`coalesce(sum(array_length(${reviews.images}, 1)), 0)`.as(
                "photo_count",
            ),
            verifiedCount: sql<number>`count(*) filter (where ${reviews.isVerifiedVisit} = true)`.as(
                "verified_count",
            ),
        })
        .from(reviews)
        .innerJoin(cafes, eq(reviews.cafeId, cafes.id))
        .where(
            and(
                eq(reviews.status, "published"),
                sql`${reviews.createdAt} >= ${window.startIso}`,
                sql`${reviews.createdAt} < ${window.endIso}`,
                ...publicCafeConditions(),
            ),
        )
        .groupBy(reviews.userId)
        .as("user_reviews")

    const results = await db
        .select({
            userId: userVisits.userId,
            username: userTable.username,
            displayName: userTable.name,
            avatarUrl: userTable.image,
            isSupporter: userTable.isSupporter,
            supporterExpiresAt: userTable.supporterExpiresAt,
            cafesVisited: userVisits.cafesVisited,
            visitDays: userVisits.visitDays,
            regionDiversity: userVisits.regionDiversity,
            reviewCount: sql<number>`coalesce(${userReviews.reviewCount}, 0)`,
            likesReceived: sql<number>`coalesce(${userReviews.likesReceived}, 0)`,
            photoCount: sql<number>`coalesce(${userReviews.photoCount}, 0)`,
            verifiedCount: sql<number>`coalesce(${userReviews.verifiedCount}, 0)`,
        })
        .from(userVisits)
        .innerJoin(userTable, eq(userVisits.userId, userTable.id))
        .leftJoin(userReviews, eq(userReviews.userId, userVisits.userId))
        .where(or(isNull(userTable.isPrivate), eq(userTable.isPrivate, false)))

    const now = new Date()
    const scoredResults = results.map((row) => {
        const cafesVisited = Number(row.cafesVisited) || 0
        const visitDays = Number(row.visitDays) || 0
        const regionDiversity = Number(row.regionDiversity) || 0
        const reviewCount = Number(row.reviewCount) || 0
        const likesReceived = Number(row.likesReceived) || 0
        const photoCount = Number(row.photoCount) || 0
        const verifiedCount = Number(row.verifiedCount) || 0

        const score =
            cafesVisited * 3 +
            reviewCount * 5 +
            likesReceived * 1 +
            photoCount * 2 +
            verifiedCount * 2 +
            regionDiversity * 1

        return {
            userId: row.userId,
            username: row.username ?? "",
            displayName: row.displayName,
            avatarUrl: row.avatarUrl,
            isSupporter: isActiveSupporterRow(row, now),
            visitCount: visitDays,
            cafesVisited,
            score: Math.round(score),
        }
    })

    scoredResults.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score
        return (a.username ?? "").localeCompare(b.username ?? "")
    })

    const ranked = applyTieRanking(scoredResults.slice(0, limit), {
        scoreKey: "score",
    })
    return ranked.map((entry) => ({
        rank: entry.rank,
        userId: entry.userId as string,
        username: entry.username as string,
        displayName: entry.displayName as string,
        avatarUrl: entry.avatarUrl as string | null,
        isSupporter: entry.isSupporter as boolean,
        visitCount: entry.visitCount as number,
        cafesVisited: entry.cafesVisited as number,
        score: entry.score as number,
    }))
}

interface CafeLeaderboardEntry {
    rank: number
    cafeId: string
    name: string
    slug: string
    thumbnail: string | null
    region: string
    score: number
    visitCount: number
    reviewCount: number
    avgRating: number | null
}

export async function computeCafeLeaderboardLive(
    yearMonth: string,
    region: string | null,
    limit: number,
): Promise<CafeLeaderboardEntry[]> {
    const window = getMonthWindow(yearMonth)
    if (!window) return []

    const visits = db
        .select({
            cafeId: cafeVisits.cafeId,
            visitCount: sql<number>`count(${cafeVisits.id})`.as("visit_count"),
            uniqueVisitors:
                sql<number>`count(distinct ${cafeVisits.userId})`.as(
                    "unique_visitors",
                ),
        })
        .from(cafeVisits)
        .where(
            and(
                sql`${cafeVisits.visitedAt} >= ${window.startIso}`,
                sql`${cafeVisits.visitedAt} < ${window.endIso}`,
            ),
        )
        .groupBy(cafeVisits.cafeId)
        .as("monthly_visits")

    const monthlyReviews = db
        .select({
            cafeId: reviews.cafeId,
            reviewCount: sql<number>`count(distinct ${reviews.id}) filter (where ${reviews.status} = 'published')`.as(
                "review_count",
            ),
            avgRating: sql<number | null>`avg(${reviews.rating}) filter (where ${reviews.status} = 'published')`.as(
                "avg_rating",
            ),
            likesCount: sql<number>`coalesce(sum(${reviews.likesCount}) filter (where ${reviews.status} = 'published'), 0)`.as(
                "likes_count",
            ),
        })
        .from(reviews)
        .where(
            and(
                sql`${reviews.createdAt} >= ${window.startIso}`,
                sql`${reviews.createdAt} < ${window.endIso}`,
            ),
        )
        .groupBy(reviews.cafeId)
        .as("monthly_reviews")

    const monthlyViews = db
        .select({
            cafeId: cafePageViews.cafeId,
            pageViews: sql<number>`count(distinct ${cafePageViews.visitorId})`.as(
                "page_views",
            ),
        })
        .from(cafePageViews)
        .where(
            and(
                sql`${cafePageViews.viewedAt} >= ${window.startIso}`,
                sql`${cafePageViews.viewedAt} < ${window.endIso}`,
            ),
        )
        .groupBy(cafePageViews.cafeId)
        .as("monthly_page_views")

    const results = await db
        .select({
            cafeId: cafes.id,
            name: cafes.name,
            slug: cafes.slug,
            thumbnail: cafes.thumbnail,
            region: cafes.region,
            visitCount: sql<number>`coalesce(${visits.visitCount}, 0)`,
            uniqueVisitors: sql<number>`coalesce(${visits.uniqueVisitors}, 0)`,
            reviewCount: sql<number>`coalesce(${monthlyReviews.reviewCount}, 0)`,
            avgRating: monthlyReviews.avgRating,
            likesCount: sql<number>`coalesce(${monthlyReviews.likesCount}, 0)`,
            pageViews: sql<number>`coalesce(${monthlyViews.pageViews}, 0)`,
        })
        .from(cafes)
        .leftJoin(visits, eq(visits.cafeId, cafes.id))
        .leftJoin(monthlyReviews, eq(monthlyReviews.cafeId, cafes.id))
        .leftJoin(monthlyViews, eq(monthlyViews.cafeId, cafes.id))
        .where(
            and(
                ...publicCafeConditions(),
                region ? eq(cafes.region, region) : undefined,
                sql`(
                    coalesce(${visits.visitCount}, 0)
                    + coalesce(${monthlyReviews.reviewCount}, 0)
                    + coalesce(${monthlyViews.pageViews}, 0)
                ) > 0`,
            ),
        )

    const scoredResults = results.map((row) => {
        const visitCount = Number(row.visitCount) || 0
        const uniqueVisitors = Number(row.uniqueVisitors) || 0
        const reviewCount = Number(row.reviewCount) || 0
        const avgRating = row.avgRating ? Number(row.avgRating) : null
        const likesCount = Number(row.likesCount) || 0
        const pageViews = Number(row.pageViews) || 0

        const score =
            visitCount * 3 +
            uniqueVisitors * 2 +
            reviewCount * 5 +
            (avgRating ?? 0) * 10 +
            likesCount * 1 +
            pageViews * 0.5

        return {
            cafeId: row.cafeId,
            name: row.name,
            slug: row.slug,
            thumbnail: row.thumbnail,
            region: row.region,
            score: Math.round(score),
            visitCount,
            reviewCount,
            avgRating,
        }
    })

    scoredResults.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score
        return a.name.localeCompare(b.name)
    })

    return applyTieRanking(scoredResults.slice(0, limit), {
        scoreKey: "score",
    }).map((entry) => ({
        rank: entry.rank,
        cafeId: entry.cafeId as string,
        name: entry.name as string,
        slug: entry.slug as string,
        thumbnail: entry.thumbnail as string | null,
        region: entry.region as string,
        score: entry.score as number,
        visitCount: entry.visitCount as number,
        reviewCount: entry.reviewCount as number,
        avgRating: entry.avgRating as number | null,
    }))
}

function sliceKey(type: string, region: string | null): string {
    return `${type}:${region ?? "global"}`
}

export interface BackfillMonthResult {
    yearMonth: string
    year_month: string
    userCount: number
    user_count: number
    cafeCount: number
    cafe_count: number
    deletedCount: number
    deleted_count: number
    written: boolean
    skipped: boolean
    regions: string[]
}


async function activeCafeRegionsForMonth(
    yearMonth: string,
): Promise<Set<string>> {
    const window = getMonthWindow(yearMonth)
    if (!window) return new Set()

    const [visitRegions, reviewRegions, viewRegions] = await Promise.all([
        db
            .selectDistinct({ region: cafes.region })
            .from(cafeVisits)
            .innerJoin(cafes, eq(cafeVisits.cafeId, cafes.id))
            .where(
                and(
                    sql`${cafeVisits.visitedAt} >= ${window.startIso}`,
                    sql`${cafeVisits.visitedAt} < ${window.endIso}`,
                    ...publicCafeConditions(),
                ),
            ),
        db
            .selectDistinct({ region: cafes.region })
            .from(reviews)
            .innerJoin(cafes, eq(reviews.cafeId, cafes.id))
            .where(
                and(
                    eq(reviews.status, "published"),
                    sql`${reviews.createdAt} >= ${window.startIso}`,
                    sql`${reviews.createdAt} < ${window.endIso}`,
                    ...publicCafeConditions(),
                ),
            ),
        db
            .selectDistinct({ region: cafes.region })
            .from(cafePageViews)
            .innerJoin(cafes, eq(cafePageViews.cafeId, cafes.id))
            .where(
                and(
                    sql`${cafePageViews.viewedAt} >= ${window.startIso}`,
                    sql`${cafePageViews.viewedAt} < ${window.endIso}`,
                    ...publicCafeConditions(),
                ),
            ),
    ])

    const regions = new Set<string>()
    for (const row of [...visitRegions, ...reviewRegions, ...viewRegions]) {
        if (row.region) regions.add(row.region)
    }
    return regions
}

export async function backfillMissingLeaderboardSnapshots(input: {
    viewer: Viewer
    months: string[]
    force?: boolean
    dryRun?: boolean
    userAgent?: string | null
}): Promise<{
    success: true
    message: string
    processed: number
    userCount: number
    cafeCount: number
    deletedCount: number
    backfilled: string[]
    results: BackfillMonthResult[]
}> {
    const months = normalizeMonths(input.months)
    if (months.length === 0) {
        failValidation("months", "At least one month (YYYY-MM) is required.")
    }
    const force = input.force ?? false
    const dryRun = input.dryRun ?? false

    const backfilled: string[] = []
    const results: BackfillMonthResult[] = []
    let totalUser = 0
    let totalCafe = 0
    let totalDeleted = 0

    for (const yearMonth of months) {
        const parsed = parseYearMonth(yearMonth)
        if (!parsed) {
            failValidation("months", `Invalid month "${yearMonth}". Use YYYY-MM.`)
        }
        if (isFutureMonth(parsed)) {
            failValidation("months", `Cannot backfill future month ${yearMonth}.`)
        }

        const existingRows = await db
            .select({
                type: monthlyLeaderboardSnapshots.type,
                region: monthlyLeaderboardSnapshots.region,
            })
            .from(monthlyLeaderboardSnapshots)
            .where(eq(monthlyLeaderboardSnapshots.yearMonth, yearMonth))

        const existing = new Set(
            existingRows.map((row) => sliceKey(row.type, row.region)),
        )
        const activeRegions = await activeCafeRegionsForMonth(yearMonth)
        const regionsToSnapshot: (string | null)[] = [
            null,
            ...PH_REGIONS.filter((region) => activeRegions.has(region)),
        ]

        let userCount = 0
        let cafeCount = 0
        let deletedCount = 0
        let written = false
        const touchedRegions: string[] = []

        for (const region of regionsToSnapshot) {
            if (force || !existing.has(sliceKey("user", region))) {
                const entries = await computeUserLeaderboardLive(
                    yearMonth,
                    region,
                    SNAPSHOT_LIMIT,
                )
                if (entries.length > 0) {
                    const values = entries.map((entry) => ({
                        yearMonth,
                        type: "user" as const,
                        userId: entry.userId,
                        rank: entry.rank,
                        score: entry.score,
                        visitCount: entry.visitCount,
                        cafesVisited: entry.cafesVisited,
                        region,
                    }))
                    if (!dryRun) {
                        await replaceSlice({
                            yearMonth,
                            type: "user",
                            region,
                            values,
                            force,
                            onDeleted: (count) => {
                                deletedCount += count
                            },
                        })
                    }
                    userCount += values.length
                    written = true
                    const label = region ?? "global"
                    if (!touchedRegions.includes(label)) touchedRegions.push(label)
                }
            }

            if (force || !existing.has(sliceKey("cafe", region))) {
                const entries = await computeCafeLeaderboardLive(
                    yearMonth,
                    region,
                    SNAPSHOT_LIMIT,
                )
                if (entries.length > 0) {
                    const values = entries.map((entry) => ({
                        yearMonth,
                        type: "cafe" as const,
                        cafeId: entry.cafeId,
                        rank: entry.rank,
                        score: entry.score,
                        visitCount: entry.visitCount,
                        reviewCount: entry.reviewCount,
                        avgRating: entry.avgRating ?? null,
                        region,
                    }))
                    if (!dryRun) {
                        await replaceSlice({
                            yearMonth,
                            type: "cafe",
                            region,
                            values,
                            force,
                            onDeleted: (count) => {
                                deletedCount += count
                            },
                        })
                    }
                    cafeCount += values.length
                    written = true
                    const label = region ?? "global"
                    if (!touchedRegions.includes(label)) touchedRegions.push(label)
                }
            }
        }

        if (dryRun && written) {
            // Report the months that would be filled without touching rows.
            backfilled.push(yearMonth)
        } else if (written && !dryRun) {
            backfilled.push(yearMonth)
            totalUser += userCount
            totalCafe += cafeCount
            totalDeleted += deletedCount
            await writeAudit({
                userId: input.viewer.id,
                action: "create",
                entityType: "leaderboard_snapshot",
                entityId: stableEntityId(`leaderboard_snapshot:${yearMonth}`),
                before: { existingSlices: existing.size },
                after: {
                    userCount,
                    cafeCount,
                    deletedCount,
                    regions: touchedRegions,
                },
                metadata: { month: yearMonth, force, dryRun },
                userAgent: input.userAgent,
            })
        }

        results.push({
            yearMonth,
            year_month: yearMonth,
            userCount,
            user_count: userCount,
            cafeCount,
            cafe_count: cafeCount,
            deletedCount,
            deleted_count: deletedCount,
            written,
            skipped: !written,
            regions: touchedRegions,
        })
    }

    const processed = backfilled.length
    return {
        success: true,
        message:
            processed === 0
                ? "No missing leaderboard snapshots to backfill."
                : `Backfilled ${processed} month${processed === 1 ? "" : "s"}.`,
        processed,
        userCount: totalUser,
        cafeCount: totalCafe,
        deletedCount: totalDeleted,
        backfilled,
        results,
    }
}

async function replaceSlice(input: {
    yearMonth: string
    type: "user" | "cafe"
    region: string | null
    values: Array<Record<string, unknown>>
    force: boolean
    onDeleted: (count: number) => void
}): Promise<void> {
    await db.transaction(async (tx) => {
        if (input.force) {
            const removed = await tx
                .delete(monthlyLeaderboardSnapshots)
                .where(
                    and(
                        eq(monthlyLeaderboardSnapshots.yearMonth, input.yearMonth),
                        eq(monthlyLeaderboardSnapshots.type, input.type),
                        input.region
                            ? eq(monthlyLeaderboardSnapshots.region, input.region)
                            : isNull(monthlyLeaderboardSnapshots.region),
                    ),
                )
                .returning({ id: monthlyLeaderboardSnapshots.id })
            input.onDeleted(removed.length)
        }

        // The unique index on (type, month, region, subject) makes a re-run a
        // no-op instead of a duplicate set.
        await tx
            .insert(monthlyLeaderboardSnapshots)
            .values(
                input.values as Array<
                    typeof monthlyLeaderboardSnapshots.$inferInsert
                >,
            )
            .onConflictDoNothing()
    })
}

export async function deleteLeaderboardSnapshots(input: {
    viewer: Viewer
    months: string[]
    userAgent?: string | null
}): Promise<{
    success: true
    message: string
    deletedCount: number
    deleted_count: number
    yearMonth: string | null
    year_month: string | null
    months: Array<{
        yearMonth: string
        year_month: string
        deletedCount: number
        deleted_count: number
    }>
}> {
    const months = normalizeMonths(input.months)
    if (months.length === 0) {
        failValidation("months", "At least one month (YYYY-MM) is required.")
    }

    const rows = await db
        .select({
            yearMonth: monthlyLeaderboardSnapshots.yearMonth,
            count: sql<number>`count(*)::int`,
        })
        .from(monthlyLeaderboardSnapshots)
        .where(inArray(monthlyLeaderboardSnapshots.yearMonth, months))
        .groupBy(monthlyLeaderboardSnapshots.yearMonth)

    const countByMonth = new Map<string, number>()
    for (const row of rows) {
        countByMonth.set(row.yearMonth, Number(row.count ?? 0))
    }

    await db
        .delete(monthlyLeaderboardSnapshots)
        .where(inArray(monthlyLeaderboardSnapshots.yearMonth, months))

    const results = months.map((yearMonth) => {
        const count = countByMonth.get(yearMonth) ?? 0
        return {
            yearMonth,
            year_month: yearMonth,
            deletedCount: count,
            deleted_count: count,
        }
    })
    const deletedCount = results.reduce((sum, item) => sum + item.deletedCount, 0)
    const single = months.length === 1 ? months[0] : null

    for (const item of results) {
        await writeAudit({
            userId: input.viewer.id,
            action: "delete",
            entityType: "leaderboard_snapshot",
            entityId: stableEntityId(
                `leaderboard_snapshot:${item.yearMonth}`,
            ),
            before: { deletedCount: item.deletedCount },
            after: null,
            metadata: { month: item.yearMonth },
            userAgent: input.userAgent,
        })
    }

    return {
        success: true,
        message:
            months.length === 1
                ? `Deleted snapshots for ${months[0]}`
                : `Deleted snapshots for ${months.join(", ")}`,
        deletedCount,
        deleted_count: deletedCount,
        yearMonth: single,
        year_month: single,
        months: results,
    }
}
