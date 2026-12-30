/** Widget payload budget from the iOS requirements: at most 3 KB of JSON. */
export const WIDGET_PAYLOAD_MAX_BYTES = 3 * 1024

/** Convenience alias used by clients and reports. */
export const WIDGET_SIZE_CEILING_BYTES = WIDGET_PAYLOAD_MAX_BYTES

export const WIDGET_VERSION = 1

/** Responses are cached for 15 minutes — longer than WidgetKit's minimum reload gap. */
export const WIDGET_CACHE_MAX_AGE_SECONDS = 15 * 60
export const WIDGET_CACHE_CONTROL_PRIVATE = `private, max-age=${WIDGET_CACHE_MAX_AGE_SECONDS}`
export const WIDGET_CACHE_CONTROL_PUBLIC = `public, max-age=${WIDGET_CACHE_MAX_AGE_SECONDS}`

/** Materialised snapshots are refreshed by the scheduled job daily. */
export const WIDGET_SNAPSHOT_TTL_MS = 24 * 60 * 60 * 1000

export const WIDGET_SNAPSHOT_KINDS = ["home", "journey", "activity"] as const
export type WidgetSnapshotKind = (typeof WIDGET_SNAPSHOT_KINDS)[number]

export const WIDGET_MAX_DAYS = 14
export const WIDGET_DEFAULT_DAYS = 5

export const WIDGET_NEARBY_LIMIT = 3
export const WIDGET_ACTIVITY_LIMIT = 3
export const WIDGET_LEADERBOARD_LIMIT = 3
export const WIDGET_BLOG_LIMIT = 3
export const WIDGET_RECENT_VISITS_LIMIT = 3
export const WIDGET_BADGE_LIST_LIMIT = 5
export const WIDGET_REVIEW_EXCERPT_MAX_LENGTH = 80

/** Sizes (pixel widths) requested for widget image addresses on our CDN. */
export const WIDGET_IMAGE_WIDTHS = {
    thumbnail: 640,
    cover: 640,
    avatar: 128,
} as const

export function widgetResponseSizes(measured: Record<string, number>): {
    sizes: Record<string, number>
    max_bytes: number
    ceiling_bytes: number
    under_ceiling: boolean
} {
    const sizes = { ...measured }
    const maxBytes = Object.values(sizes).reduce(
        (max, value) => Math.max(max, value),
        0,
    )
    return {
        sizes,
        max_bytes: maxBytes,
        ceiling_bytes: WIDGET_PAYLOAD_MAX_BYTES,
        under_ceiling: maxBytes <= WIDGET_PAYLOAD_MAX_BYTES,
    }
}
