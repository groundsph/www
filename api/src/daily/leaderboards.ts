import { and, db, eq, isNull } from "@/db"
import { monthlyLeaderboardSnapshots } from "@/db/schema"
import { PH_REGIONS } from "@/utils/ph-regions"
import { currentMonthKey, getLastNMonths } from "../manila"
import {
    computeCafeLeaderboardLive,
    computeUserLeaderboardLive,
} from "../manage/system/leaderboards"
import type { DailyContext, DailyJobResult } from "./types"

const SNAPSHOT_LIMIT = 100

export interface SnapshotLeaderboardsData {
    yearMonth: string
    userCount: number
    cafeCount: number
    regionsSnapshotted: number
    regionNames: string[]
}

/**
 * The month a daily run snapshots: the one that just ended on the Manila
 * calendar. `getLastNMonths` is newest-first, so index 1 is the month before
 * this one.
 */
export function previousSnapshotMonth(now: Date): string {
    return getLastNMonths(2, now)[1] ?? currentMonthKey(now)
}

async function sliceExists(
    yearMonth: string,
    type: "user" | "cafe",
    region: string | null,
): Promise<boolean> {
    const existing = await db
        .select({ id: monthlyLeaderboardSnapshots.id })
        .from(monthlyLeaderboardSnapshots)
        .where(
            and(
                eq(monthlyLeaderboardSnapshots.yearMonth, yearMonth),
                eq(monthlyLeaderboardSnapshots.type, type),
                region
                    ? eq(monthlyLeaderboardSnapshots.region, region)
                    : isNull(monthlyLeaderboardSnapshots.region),
            ),
        )
        .limit(1)

    return existing.length > 0
}

/**
 * Snapshot the previous Manila month's user and cafe leaderboards for the
 * global board and every region.
 *
 * Idempotency is per (type, month, region): a slice that already exists is
 * skipped, and the unique index on (type, month, region, subject) plus
 * `onConflictDoNothing` makes a re-run a no-op. Reads compute live and never
 * insert, so this job is the only writer of the snapshot table — the same rule
 * the System's cron held.
 */
export async function snapshotLeaderboards(
    context: DailyContext,
): Promise<DailyJobResult<SnapshotLeaderboardsData>> {
    const yearMonth = previousSnapshotMonth(context.now)
    const regionsToSnapshot: (string | null)[] = [null, ...PH_REGIONS]
    const errors: string[] = []
    const snapshottedRegions: string[] = []
    let totalUserSnapshots = 0
    let totalCafeSnapshots = 0

    for (const region of regionsToSnapshot) {
        try {
            if (await sliceExists(yearMonth, "user", region)) continue

            const entries = await computeUserLeaderboardLive(
                yearMonth,
                region,
                SNAPSHOT_LIMIT,
            )
            if (entries.length === 0) continue

            await db
                .insert(monthlyLeaderboardSnapshots)
                .values(
                    entries.map((entry) => ({
                        yearMonth,
                        type: "user" as const,
                        userId: entry.userId,
                        rank: entry.rank,
                        score: entry.score,
                        visitCount: entry.visitCount,
                        cafesVisited: entry.cafesVisited,
                        region,
                    })),
                )
                .onConflictDoNothing()

            totalUserSnapshots += entries.length
            if (region && !snapshottedRegions.includes(region)) {
                snapshottedRegions.push(region)
            }
        } catch (error) {
            errors.push(
                `user slice ${region ?? "global"}: ${
                    error instanceof Error ? error.message : String(error)
                }`,
            )
        }
    }

    for (const region of regionsToSnapshot) {
        try {
            if (await sliceExists(yearMonth, "cafe", region)) continue

            const entries = await computeCafeLeaderboardLive(
                yearMonth,
                region,
                SNAPSHOT_LIMIT,
            )
            if (entries.length === 0) continue

            await db
                .insert(monthlyLeaderboardSnapshots)
                .values(
                    entries.map((entry) => ({
                        yearMonth,
                        type: "cafe" as const,
                        cafeId: entry.cafeId,
                        rank: entry.rank,
                        score: entry.score,
                        visitCount: entry.visitCount,
                        reviewCount: entry.reviewCount,
                        avgRating: entry.avgRating ?? null,
                        region,
                    })),
                )
                .onConflictDoNothing()

            totalCafeSnapshots += entries.length
            if (region && !snapshottedRegions.includes(region)) {
                snapshottedRegions.push(region)
            }
        } catch (error) {
            errors.push(
                `cafe slice ${region ?? "global"}: ${
                    error instanceof Error ? error.message : String(error)
                }`,
            )
        }
    }

    return {
        ok: errors.length === 0,
        summary: `${totalUserSnapshots} user and ${totalCafeSnapshots} cafe snapshot row(s) for ${yearMonth}`,
        errors: errors.length > 0 ? errors : undefined,
        data: {
            yearMonth,
            userCount: totalUserSnapshots,
            cafeCount: totalCafeSnapshots,
            regionsSnapshotted: snapshottedRegions.length,
            regionNames: snapshottedRegions,
        },
    }
}
