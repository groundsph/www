import type { RateLimitRule } from "../rate-limit"

/**
 * View increments are anonymous by design, so the bucket is per device/IP.
 * A visitor refreshing a post a few times is normal; scripted inflation is not.
 */
export const BLOG_VIEW_RATE_LIMIT = {
    scope: "blog:view",
    limit: 10,
    windowMs: 60_000,
    code: "rate_limited",
} as const satisfies RateLimitRule

/** Reports are per signed-in reporter, generous enough for a moderation sweep. */
export const BLOG_REPORT_RATE_LIMIT = {
    scope: "blog:report",
    limit: 5,
    windowMs: 10 * 60_000,
    code: "rate_limited",
} as const satisfies RateLimitRule

export const BLOG_RATE_LIMIT_SCOPES = [
    BLOG_VIEW_RATE_LIMIT.scope,
    BLOG_REPORT_RATE_LIMIT.scope,
] as const
