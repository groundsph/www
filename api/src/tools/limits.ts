/**
 * Budgets for the on-device grounding tools.
 *
 * The on-device model has a small context window, so every tool caps both the
 * number of results it returns and the byte length of its response. A compact
 * cafe summary is additionally capped at 200 tokens, measured conservatively at
 * four UTF-8 bytes per token, which is 800 bytes of JSON.
 */
export const TOOL_MAX_RESULTS = 10

export const CAFE_SUMMARY_TOKEN_CEILING = 200
export const CAFE_SUMMARY_MAX_BYTES = CAFE_SUMMARY_TOKEN_CEILING * 4

export const TOOL_RESPONSE_CEILINGS = {
    cafe_search: 4096,
    cafe_summary: CAFE_SUMMARY_MAX_BYTES,
    menu_search: 2048,
    nearby: 2048,
    blog_search: 4096,
    cafe_menu: 4096,
    cafe_reviews: 4096,
    cafe_hours: 1024,
    events: 4096,
    hidden_gems: 4096,
    feature_search: 4096,
    top_rated: 4096,
    cities: 2048,
    cafe_stats: 1024,
    compare_cafes: 4096,
    compare_menu_items: 4096,
    grounds_info: 4096,
} as const

export type ToolEndpoint = keyof typeof TOOL_RESPONSE_CEILINGS

export const TOOL_DEFAULT_LIMITS = {
    cafe_search: 8,
    menu_search: 10,
    nearby: 10,
    blog_search: 5,
    cafe_menu: 10,
    cafe_reviews: 5,
    events: 10,
    hidden_gems: 10,
    feature_search: 10,
    top_rated: 10,
    cities: 10,
} as const

/** Conservative token estimate: one token per four UTF-8 bytes. */
export function estimateTokens(text: string): number {
    return Math.ceil(Buffer.byteLength(text, "utf8") / 4)
}
