import { closePgPools } from "../pg"
import { runDailyJobs } from "./run"

/**
 * Unified daily job entry point (`bun run --cwd api daily`).
 *
 * Runs as the `daily` Dokploy schedule job (`0 4 * * *` on the API
 * application). Exits 0 when every job succeeded or when another run holds
 * the advisory lock, 1 when any job failed.
 */
if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL is required to run the daily jobs")
    process.exit(1)
}

let exitCode = 0

try {
    const run = await runDailyJobs()

    if (run.skipped) {
        console.log(
            "GroundsPH daily: another run currently holds the lock; skipping this one",
        )
    } else {
        for (const job of run.jobs) {
            const status = job.ok ? "ok" : "FAILED"
            console.log(
                `GroundsPH daily [${status}] ${job.name}: ${job.summary} (${job.durationMs}ms)`,
            )
            for (const error of job.errors ?? []) {
                console.error(`  - ${error}`)
            }
        }

        const passed = run.jobs.filter((job) => job.ok).length
        console.log(
            `GroundsPH daily: ${passed}/${run.jobs.length} job(s) ok (started ${run.startedAt}, finished ${run.finishedAt})`,
        )

        if (!run.ok) exitCode = 1
    }
} catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    exitCode = 1
}

await closePgPools()
process.exit(exitCode)
