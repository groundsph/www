/**
 * Shared types for the API's daily scheduled jobs.
 *
 * The unified daily run (`runDailyJobs`) executes every job in a fixed order
 * inside a single Dokploy schedule invocation. Jobs never read the ambient
 * clock: the instant is passed in `DailyContext.now` so tests can pin absolute
 * instants and assert Manila-calendar behaviour.
 */

export interface DailyContext {
    /** The instant the run represents (see `api/src/manila.ts` for calendar math). */
    now: Date
    /** Overrides `HIDDEN_GEM_VISITOR_THRESHOLD` for the hidden-gem evaluator. */
    hiddenGemThreshold?: number
}

export interface DailyJobResult<TData = unknown> {
    ok: boolean
    summary: string
    errors?: string[]
    data?: TData
}

export interface DailyJob {
    name: string
    run(context: DailyContext): Promise<DailyJobResult>
}
