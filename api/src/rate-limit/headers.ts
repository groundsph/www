export interface RateLimitHeaderInput {
    limit: number
    remaining: number
    resetSeconds: number
}

/**
 * Emit the IETF draft RateLimit-* names and the X-RateLimit-* aliases older
 * clients look for. Values are decimal strings because the HTTP header layer
 * stringifies them anyway.
 */
export function buildRateLimitHeaders(input: RateLimitHeaderInput): Record<string, string> {
    const limit = String(Math.max(0, Math.trunc(input.limit)))
    const remaining = String(Math.max(0, Math.trunc(input.remaining)))
    const reset = String(Math.max(1, Math.ceil(input.resetSeconds)))
    return {
        "ratelimit-limit": limit,
        "ratelimit-remaining": remaining,
        "ratelimit-reset": reset,
        "x-ratelimit-limit": limit,
        "x-ratelimit-remaining": remaining,
        "x-ratelimit-reset": reset,
    }
}
