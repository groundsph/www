import type { RateLimitRule } from "../rate-limit"

/**
 * Search is an expensive fan-out over seven tables and is anonymous, so every
 * search endpoint draws from one shared bucket per client.
 */
export const SEARCH_RATE_LIMIT = {
    scope: "search",
    limit: 30,
    windowMs: 60_000,
    code: "rate_limited",
} as const satisfies RateLimitRule
