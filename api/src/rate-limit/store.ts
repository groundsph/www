import { Pool, type QueryResultRow } from "pg"
import type { RateLimitSubjectType } from "./subject"

export interface RateLimitConsumeInput {
    bucketKey: string
    scope: string
    subjectType: RateLimitSubjectType
    subjectId: string
    limit: number
    windowMs: number
}

export interface RateLimitConsumeResult {
    allowed: boolean
    limit: number
    count: number
    remaining: number
    resetAt: Date
    resetSeconds: number
}

export interface RateLimitStore {
    consume(input: RateLimitConsumeInput): Promise<RateLimitConsumeResult>
}

export interface DatabaseRateLimitStoreOptions {
    connectionString?: string
    pool?: Pool
}

interface ConsumeRow extends QueryResultRow {
    request_count: number | string
    reset_at: Date | string
    db_now: Date | string
}

function toDate(value: Date | string): Date {
    return value instanceof Date ? value : new Date(value)
}

/**
 * Fixed-window counter stored in PostgreSQL. The upsert is a single atomic
 * statement so every process serving the API draws from one allowance.
 */
export class DatabaseRateLimitStore implements RateLimitStore {
    private readonly connectionString?: string
    private readonly ownsPool: boolean
    private pool: Pool | null

    constructor(options: DatabaseRateLimitStoreOptions = {}) {
        this.connectionString = options.connectionString
        this.ownsPool = !options.pool
        this.pool = options.pool ?? null
    }

    private getPool(): Pool {
        if (this.pool) return this.pool
        const connectionString = this.connectionString ?? process.env.DATABASE_URL
        if (!connectionString) {
            throw new Error("DATABASE_URL is required for rate limiting")
        }
        this.pool = new Pool({
            connectionString,
            allowExitOnIdle: true,
            idleTimeoutMillis: 10_000,
            connectionTimeoutMillis: 5_000,
        })
        return this.pool
    }

    async consume(input: RateLimitConsumeInput): Promise<RateLimitConsumeResult> {
        if (!Number.isInteger(input.limit) || input.limit <= 0) {
            throw new Error("Rate limit must be a positive integer")
        }
        if (!Number.isFinite(input.windowMs) || input.windowMs <= 0) {
            throw new Error("Rate limit window must be positive")
        }

        const result = await this.getPool().query<ConsumeRow>(
            `INSERT INTO rate_limit_buckets (
                bucket_key,
                scope,
                subject_type,
                subject_id,
                window_started_at,
                request_count,
                updated_at
            )
            VALUES ($1, $2, $3, $4, now(), 1, now())
            ON CONFLICT (bucket_key) DO UPDATE SET
                scope = EXCLUDED.scope,
                subject_type = EXCLUDED.subject_type,
                subject_id = EXCLUDED.subject_id,
                request_count = CASE
                    WHEN rate_limit_buckets.window_started_at
                         + ($5::double precision * interval '1 millisecond') <= now()
                    THEN 1
                    ELSE rate_limit_buckets.request_count + 1
                END,
                window_started_at = CASE
                    WHEN rate_limit_buckets.window_started_at
                         + ($5::double precision * interval '1 millisecond') <= now()
                    THEN now()
                    ELSE rate_limit_buckets.window_started_at
                END,
                updated_at = now()
            RETURNING
                request_count,
                window_started_at
                    + ($5::double precision * interval '1 millisecond') AS reset_at,
                now() AS db_now`,
            [
                input.bucketKey,
                input.scope,
                input.subjectType,
                input.subjectId,
                input.windowMs,
            ],
        )

        const row = result.rows[0]
        if (!row) throw new Error("Rate limit increment returned no row")

        const count = Number(row.request_count)
        const resetAt = toDate(row.reset_at)
        const dbNow = toDate(row.db_now)
        const resetSeconds = Math.max(
            1,
            Math.ceil(Math.max(0, resetAt.getTime() - dbNow.getTime()) / 1000),
        )
        return {
            allowed: count <= input.limit,
            limit: input.limit,
            count,
            remaining: Math.max(0, input.limit - count),
            resetAt,
            resetSeconds,
        }
    }

    async close(): Promise<void> {
        if (this.ownsPool && this.pool) {
            const pool = this.pool
            this.pool = null
            await pool.end()
        }
    }
}
