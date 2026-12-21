import { getPgPool } from "../pg"
import { evaluateHiddenGems } from "./hidden-gems"
import { snapshotLeaderboards } from "./leaderboards"
import { cleanupSystemLogs } from "./logs"
import { expireSubscriptions } from "./subscriptions"
import type { DailyJob, DailyJobResult } from "./types"
import { expireVouchers } from "./vouchers"
import { snapshotWidgets } from "./widgets"

/**
 * Session-level advisory lock key for the unified daily run. Distinct from the
 * migration runner's key (`api/src/migrations.ts`), so a slow daily run never
 * blocks a migration or vice versa.
 */
export const DAILY_ADVISORY_LOCK_KEY = 2026122101

export interface DailyJobOutcome {
    name: string
    ok: boolean
    summary: string
    errors?: string[]
    durationMs: number
}

export interface DailyRunResult {
    /** True when another run already held the lock and this run did nothing. */
    skipped: boolean
    ok: boolean
    jobs: DailyJobOutcome[]
    startedAt: string
    finishedAt: string
}

export interface RunDailyJobsOptions {
    now?: Date
    jobs?: DailyJob[]
    /** Defaults to true. Tests that exercise the lock itself pass false. */
    lock?: boolean
    hiddenGemThreshold?: number
}

/** The unified daily job order. Widget snapshots run last. */
export function dailyJobs(): DailyJob[] {
    return [
        { name: "expire-subscriptions", run: expireSubscriptions },
        { name: "expire-vouchers", run: expireVouchers },
        { name: "evaluate-hidden-gems", run: evaluateHiddenGems },
        { name: "snapshot-leaderboards", run: snapshotLeaderboards },
        { name: "cleanup-system-logs", run: cleanupSystemLogs },
        { name: "widget-snapshots", run: snapshotWidgets },
    ]
}

function toOutcome(
    name: string,
    result: DailyJobResult,
    durationMs: number,
): DailyJobOutcome {
    return {
        name,
        ok: result.ok,
        summary: result.summary,
        errors: result.errors,
        durationMs,
    }
}

/**
 * Run every daily job sequentially, guarding against overlapping invocations
 * with a PostgreSQL session advisory lock.
 *
 * Each job is isolated: a thrown error becomes a failed outcome and the run
 * continues, so one broken job never starves the rest. The returned `ok` is
 * false when any job failed, which is what the CLI turns into exit code 1.
 * When the lock is already held the run is skipped and `ok` stays true — a
 * skipped run is a healthy run, not a failure.
 */
export async function runDailyJobs(
    options: RunDailyJobsOptions = {},
): Promise<DailyRunResult> {
    const now = options.now ?? new Date()
    const jobs = options.jobs ?? dailyJobs()
    const useLock = options.lock ?? true
    const startedAt = now.toISOString()

    const client = await getPgPool().connect()
    let locked = false

    try {
        if (useLock) {
            const acquired = await client.query<{ acquired: boolean }>(
                "SELECT pg_try_advisory_lock($1::bigint) AS acquired",
                [DAILY_ADVISORY_LOCK_KEY],
            )
            locked = acquired.rows[0]?.acquired === true
            if (!locked) {
                return {
                    skipped: true,
                    ok: true,
                    jobs: [],
                    startedAt,
                    finishedAt: new Date().toISOString(),
                }
            }
        }

        const outcomes: DailyJobOutcome[] = []
        for (const job of jobs) {
            const started = Date.now()
            try {
                const result = await job.run({
                    now,
                    hiddenGemThreshold: options.hiddenGemThreshold,
                })
                outcomes.push(toOutcome(job.name, result, Date.now() - started))
            } catch (error) {
                outcomes.push({
                    name: job.name,
                    ok: false,
                    summary: "failed",
                    errors: [
                        error instanceof Error ? error.message : String(error),
                    ],
                    durationMs: Date.now() - started,
                })
            }
        }

        return {
            skipped: false,
            ok: outcomes.every((outcome) => outcome.ok),
            jobs: outcomes,
            startedAt,
            finishedAt: new Date().toISOString(),
        }
    } finally {
        if (locked) {
            await client
                .query("SELECT pg_advisory_unlock($1::bigint)", [
                    DAILY_ADVISORY_LOCK_KEY,
                ])
                .catch(() => {})
        }
        client.release()
    }
}
