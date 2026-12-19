import { Elysia, t } from "elysia"
import { getStorageProvider } from "@/utils/storage/factory"
import { ApiError } from "../../contract/errors"
import type { Viewer } from "../../identity/types"
import {
    listFeatureFlags,
    updateFeatureFlag,
} from "./flags"
import {
    backfillMissingLeaderboardSnapshots,
    deleteLeaderboardSnapshots,
    getLeaderboardSnapshotStatus,
    parseMonthsInput,
    parseOptionalBoolean,
} from "./leaderboards"
import {
    cleanupOrphanedImages,
    processAvatarDeletionQueue,
    type HousekeepingStorage,
} from "./housekeeping"
import {
    exportSystemLogsCsv,
    getSystemLogStats,
    listSystemLogs,
    LOGS_LIST,
    parseLogFilters,
    parseSystemLogListParams,
} from "./logs"
import {
    getCafeAnalyticsSummary,
    getSiteAnalytics,
} from "./analytics"
import { getSystemStats, type StatsStorage } from "./stats"
import { listQuerySchema } from "../../query"

export interface ManageSystemOptions {
    storage?: HousekeepingStorage
    onFlagChanged?: (key: string, enabled: boolean) => void
}

const nullableString = t.Union([t.String(), t.Null()])
const nullableStringList = t.Union([t.String(), t.Array(t.String())])
const booleanOrString = t.Union([t.Boolean(), t.String()])

const featureFlagSchema = t.Object({
    key: t.String(),
    enabled: t.Boolean(),
    platform: nullableString,
    min_version: nullableString,
    rollout_pct: t.Number(),
    updated_at: nullableString,
})

const featureFlagListResponseSchema = t.Object({
    data: t.Array(featureFlagSchema),
    flags: t.Array(featureFlagSchema),
    feature_flags: t.Array(featureFlagSchema),
    chat_enabled: t.Boolean(),
    enabled: t.Boolean(),
})

const featureFlagUpdateBody = t.Object({
    enabled: t.Optional(t.Boolean()),
    platform: t.Optional(nullableString),
    min_version: t.Optional(nullableString),
    minVersion: t.Optional(nullableString),
    rollout_pct: t.Optional(t.Number()),
    rolloutPct: t.Optional(t.Number()),
})

const featureFlagUpdateResponseSchema = t.Object({
    success: t.Boolean(),
    data: featureFlagSchema,
    key: t.String(),
    enabled: t.Boolean(),
    platform: nullableString,
    min_version: nullableString,
    rollout_pct: t.Number(),
    updated_at: nullableString,
})

const monthFields = {
    months: t.Optional(nullableStringList),
    month: t.Optional(t.String()),
    year_month: t.Optional(t.String()),
    yearMonth: t.Optional(t.String()),
    from: t.Optional(t.String()),
    to: t.Optional(t.String()),
}

const monthQuerySchema = t.Object({ ...monthFields })

const optionalBooleanField = t.Optional(booleanOrString)

const backfillQuerySchema = t.Object({
    ...monthFields,
    force: optionalBooleanField,
    dry_run: optionalBooleanField,
    dryRun: optionalBooleanField,
})

const backfillBodySchema = t.Object({
    ...monthFields,
    force: optionalBooleanField,
    dry_run: optionalBooleanField,
    dryRun: optionalBooleanField,
})

const snapshotStatusItemSchema = t.Object({
    yearMonth: t.String(),
    year_month: t.String(),
    userCount: t.Number(),
    user_count: t.Number(),
    cafeCount: t.Number(),
    cafe_count: t.Number(),
    hasMissing: t.Boolean(),
    has_missing: t.Boolean(),
    missing: t.Boolean(),
})

const snapshotStatusResponseSchema = t.Object({
    data: t.Array(snapshotStatusItemSchema),
    months: t.Array(snapshotStatusItemSchema),
    missing: t.Array(t.String()),
})

const backfillMonthResultSchema = t.Object({
    yearMonth: t.String(),
    year_month: t.String(),
    userCount: t.Number(),
    user_count: t.Number(),
    cafeCount: t.Number(),
    cafe_count: t.Number(),
    deletedCount: t.Number(),
    deleted_count: t.Number(),
    written: t.Boolean(),
    skipped: t.Boolean(),
    regions: t.Array(t.String()),
})

const backfillResponseSchema = t.Object({
    success: t.Boolean(),
    message: t.String(),
    processed: t.Number(),
    userCount: t.Number(),
    cafeCount: t.Number(),
    deletedCount: t.Number(),
    backfilled: t.Array(t.String()),
    results: t.Array(backfillMonthResultSchema),
})

const deleteSnapshotMonthSchema = t.Object({
    yearMonth: t.String(),
    year_month: t.String(),
    deletedCount: t.Number(),
    deleted_count: t.Number(),
})

const deleteSnapshotsResponseSchema = t.Object({
    success: t.Boolean(),
    message: t.String(),
    deletedCount: t.Number(),
    deleted_count: t.Number(),
    yearMonth: nullableString,
    year_month: nullableString,
    months: t.Array(deleteSnapshotMonthSchema),
})

const cleanupStatsSchema = t.Object({
    cafes: t.Number(),
    reviews: t.Number(),
    avatars: t.Number(),
    blogs: t.Number(),
    events: t.Number(),
    menuPhotos: t.Number(),
    badges: t.Number(),
    ownershipProofs: t.Number(),
    collections: t.Number(),
    crawls: t.Number(),
})

const cleanupResponseSchema = t.Object({
    success: t.Boolean(),
    deleted: cleanupStatsSchema,
})

const avatarQueueResponseSchema = t.Object({
    success: t.Boolean(),
    processed: t.Number(),
})

const nullableRecord = t.Union([t.Record(t.String(), t.Any()), t.Null()])

const pageSchema = t.Object({
    next_cursor: nullableString,
    has_more: t.Boolean(),
    limit: t.Number(),
})

const logUserSchema = t.Object({
    username: nullableString,
    display_name: nullableString,
    displayName: nullableString,
    avatar_url: nullableString,
    avatarUrl: nullableString,
})

const systemLogSchema = t.Object({
    id: t.String(),
    user_id: t.String(),
    userId: t.String(),
    action: t.String(),
    entity_type: t.String(),
    entityType: t.String(),
    entity_id: t.String(),
    entityId: t.String(),
    before_value: nullableRecord,
    beforeValue: nullableRecord,
    after_value: nullableRecord,
    afterValue: nullableRecord,
    user_agent: nullableString,
    userAgent: nullableString,
    metadata: nullableRecord,
    created_at: nullableString,
    createdAt: nullableString,
    user: t.Union([logUserSchema, t.Null()]),
})

const systemLogListResponseSchema = t.Object({
    data: t.Array(systemLogSchema),
    logs: t.Array(systemLogSchema),
    total: t.Number(),
    page: pageSchema,
})

const logCountActionSchema = t.Object({
    action: t.String(),
    count: t.Number(),
})

const logCountEntityTypeSchema = t.Object({
    entityType: t.String(),
    count: t.Number(),
})

const logCountEntityTypeSnakeSchema = t.Object({
    entity_type: t.String(),
    count: t.Number(),
})

const logCountUserSchema = t.Object({
    userId: t.String(),
    username: nullableString,
    count: t.Number(),
})

const logCountUserSnakeSchema = t.Object({
    user_id: t.String(),
    username: nullableString,
    count: t.Number(),
})

const logDailyTrendSchema = t.Object({
    date: t.String(),
    count: t.Number(),
})

const systemLogStatsResponseSchema = t.Object({
    totalLogs: t.Number(),
    total_logs: t.Number(),
    logsByAction: t.Array(logCountActionSchema),
    logs_by_action: t.Array(logCountActionSchema),
    logsByEntityType: t.Array(logCountEntityTypeSchema),
    logs_by_entity_type: t.Array(logCountEntityTypeSnakeSchema),
    logsByUser: t.Array(logCountUserSchema),
    logs_by_user: t.Array(logCountUserSnakeSchema),
    dailyTrend: t.Array(logDailyTrendSchema),
    daily_trend: t.Array(logDailyTrendSchema),
})

const logFilterFields = {
    action: t.Optional(t.String()),
    entityType: t.Optional(t.String()),
    entity_type: t.Optional(t.String()),
    userId: t.Optional(t.String()),
    user_id: t.Optional(t.String()),
    startDate: t.Optional(t.String()),
    start_date: t.Optional(t.String()),
    start: t.Optional(t.String()),
    from: t.Optional(t.String()),
    endDate: t.Optional(t.String()),
    end_date: t.Optional(t.String()),
    end: t.Optional(t.String()),
    to: t.Optional(t.String()),
    search: t.Optional(t.String()),
}

const logsListQuerySchema = listQuerySchema({
    list: LOGS_LIST,
    access: "admin",
    filters: logFilterFields,
})

const logsExportQuerySchema = t.Object(logFilterFields)

const logsStatsQuerySchema = t.Object({
    days: t.Optional(t.Numeric({ minimum: 1, maximum: 3650 })),
})

const analyticsDaysQuerySchema = t.Object({
    days: t.Optional(t.Numeric({ minimum: 1, maximum: 3650 })),
})

const viewsByDaySchema = t.Object({
    date: t.String(),
    views: t.Number(),
    uniqueVisitors: t.Number(),
})

const deviceBreakdownSchema = t.Object({
    mobile: t.Number(),
    desktop: t.Number(),
    tablet: t.Number(),
})

const topReferrerSchema = t.Object({
    referrer: t.String(),
    count: t.Number(),
})

const topCafeSchema = t.Object({
    cafeId: t.String(),
    cafeName: t.String(),
    cafeSlug: t.String(),
    views: t.Number(),
    uniqueVisitors: t.Number(),
})

const siteAnalyticsSchema = t.Object({
    totalViews: t.Number(),
    uniqueVisitors: t.Number(),
    avgViewsPerDay: t.Number(),
    periodStart: t.String(),
    periodEnd: t.String(),
    viewsByDay: t.Array(viewsByDaySchema),
    deviceBreakdown: deviceBreakdownSchema,
    topReferrers: t.Array(topReferrerSchema),
    topCafes: t.Array(topCafeSchema),
})

const siteAnalyticsResponseSchema = t.Object({
    totalViews: t.Number(),
    uniqueVisitors: t.Number(),
    avgViewsPerDay: t.Number(),
    periodStart: t.String(),
    periodEnd: t.String(),
    viewsByDay: t.Array(viewsByDaySchema),
    deviceBreakdown: deviceBreakdownSchema,
    topReferrers: t.Array(topReferrerSchema),
    topCafes: t.Array(topCafeSchema),
    data: siteAnalyticsSchema,
})

const cafeAnalyticsSummarySchema = t.Object({
    cafeId: t.String(),
    cafeName: t.String(),
    cafeSlug: t.String(),
    thumbnail: nullableString,
    region: t.String(),
    totalViews: t.Number(),
    uniqueVisitors: t.Number(),
    viewsLastWeek: t.Number(),
    trend: t.Union([t.Literal("up"), t.Literal("down"), t.Literal("stable")]),
    isChain: t.Boolean(),
})

const cafeAnalyticsSummaryResponseSchema = t.Object({
    data: t.Array(cafeAnalyticsSummarySchema),
    cafes: t.Array(cafeAnalyticsSummarySchema),
    total: t.Number(),
})

const storageBucketsSchema = t.Object({
    cafes: t.Number(),
    reviews: t.Number(),
    avatars: t.Number(),
    blogs: t.Number(),
    badges: t.Number(),
    menu_photos: t.Number(),
    events: t.Number(),
    ownership_proofs: t.Number(),
    collections: t.Number(),
    crawls: t.Number(),
})

const systemStatsSchema = t.Object({
    system: t.Object({
        users_count: t.Number(),
        db_size_bytes: t.Number(),
    }),
    storage: t.Object({
        total_bytes: t.Number(),
        buckets: storageBucketsSchema,
        storage_limit_bytes: t.Number(),
        storage_left_bytes: t.Number(),
        provider: t.String(),
    }),
    business: t.Object({
        cafes_total: t.Number(),
        cafes_verified: t.Number(),
        cafes_published: t.Number(),
        reviews_total: t.Number(),
        blog_posts_total: t.Number(),
        pending_claims: t.Number(),
    }),
})

const systemStatsResponseSchema = t.Object({
    success: t.Boolean(),
    data: systemStatsSchema,
    system: t.Object({
        users_count: t.Number(),
        db_size_bytes: t.Number(),
    }),
    storage: t.Object({
        total_bytes: t.Number(),
        buckets: storageBucketsSchema,
        storage_limit_bytes: t.Number(),
        storage_left_bytes: t.Number(),
        provider: t.String(),
    }),
    business: t.Object({
        cafes_total: t.Number(),
        cafes_verified: t.Number(),
        cafes_published: t.Number(),
        reviews_total: t.Number(),
        blog_posts_total: t.Number(),
        pending_claims: t.Number(),
    }),
})

function asRecord(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {}
    return value as Record<string, unknown>
}

function requireViewer(context: unknown): Viewer {
    const viewer = (context as { viewer?: Viewer | null }).viewer ?? null
    if (!viewer) throw new ApiError("unauthenticated")
    return viewer
}

function userAgentOf(request: Request): string | null {
    return request.headers.get("user-agent")
}

export function manageSystemPlugin(options: ManageSystemOptions = {}) {
    const resolveStorage = async (): Promise<HousekeepingStorage> => {
        if (
            options.storage &&
            typeof options.storage.list === "function" &&
            typeof options.storage.delete === "function" &&
            typeof options.storage.getPublicUrl === "function"
        ) {
            return options.storage
        }
        return (await getStorageProvider()) as HousekeepingStorage
    }

    return new Elysia({ name: "grounds-manage-system" })
        .get(
            "/v1/manage/feature-flags",
            async (context) => {
                requireViewer(context)
                const result = await listFeatureFlags()
                return {
                    data: result.flags,
                    flags: result.flags,
                    feature_flags: result.flags,
                    chat_enabled: result.chat_enabled,
                    enabled: result.chat_enabled,
                }
            },
            {
                response: { 200: featureFlagListResponseSchema },
                auth: { role: "admin" },
                detail: {
                    tags: ["manage"],
                    summary: "List feature flags",
                },
            },
        )
        .patch(
            "/v1/manage/feature-flags/:key",
            async (context) => {
                const viewer = requireViewer(context)
                const updated = await updateFeatureFlag({
                    viewer,
                    key: String(context.params?.key ?? ""),
                    body: context.body,
                    userAgent: userAgentOf(context.request),
                })
                options.onFlagChanged?.(updated.key, updated.enabled)
                return {
                    success: true,
                    data: updated,
                    ...updated,
                }
            },
            {
                params: t.Object({ key: t.String() }),
                body: featureFlagUpdateBody,
                response: { 200: featureFlagUpdateResponseSchema },
                auth: { role: "admin" },
                detail: {
                    tags: ["manage"],
                    summary: "Toggle or update a feature flag",
                },
            },
        )
        .get(
            "/v1/manage/leaderboards/snapshots",
            async (context) => {
                requireViewer(context)
                const months = parseMonthsInput([context.query], {
                    allowDefault: true,
                })
                return await getLeaderboardSnapshotStatus(months)
            },
            {
                query: monthQuerySchema,
                response: { 200: snapshotStatusResponseSchema },
                auth: { role: "admin" },
                detail: {
                    tags: ["manage"],
                    summary: "Leaderboard snapshot coverage and missing months",
                },
            },
        )
        .post(
            "/v1/manage/leaderboards/snapshots/backfill",
            async (context) => {
                const viewer = requireViewer(context)
                const months = parseMonthsInput([context.body, context.query])
                const force = parseOptionalBoolean(
                    [context.body, context.query],
                    "force",
                )
                const dryRun =
                    parseOptionalBoolean(
                        [context.body, context.query],
                        "dry_run",
                    ) ??
                    parseOptionalBoolean(
                        [context.body, context.query],
                        "dryRun",
                    )
                return await backfillMissingLeaderboardSnapshots({
                    viewer,
                    months,
                    force,
                    dryRun,
                    userAgent: userAgentOf(context.request),
                })
            },
            {
                query: backfillQuerySchema,
                body: backfillBodySchema,
                response: { 200: backfillResponseSchema },
                auth: { role: "admin" },
                detail: {
                    tags: ["manage"],
                    summary: "Backfill missing leaderboard snapshots",
                },
            },
        )
        .delete(
            "/v1/manage/leaderboards/snapshots",
            async (context) => {
                const viewer = requireViewer(context)
                const months = parseMonthsInput([context.query, context.body])
                return await deleteLeaderboardSnapshots({
                    viewer,
                    months,
                    userAgent: userAgentOf(context.request),
                })
            },
            {
                query: monthQuerySchema,
                body: t.Optional(monthQuerySchema),
                response: { 200: deleteSnapshotsResponseSchema },
                auth: { role: "admin" },
                detail: {
                    tags: ["manage"],
                    summary: "Delete leaderboard snapshots for a month",
                },
            },
        )
        .post(
            "/v1/manage/system/cleanup-orphaned-images",
            async (context) => {
                const viewer = requireViewer(context)
                const storage = await resolveStorage()
                return await cleanupOrphanedImages({
                    storage,
                    viewer,
                    userAgent: userAgentOf(context.request),
                })
            },
            {
                response: { 200: cleanupResponseSchema },
                auth: { role: "admin" },
                detail: {
                    tags: ["manage"],
                    summary: "Delete stored images no database row references",
                },
            },
        )
        .post(
            "/v1/manage/system/process-avatar-queue",
            async (context) => {
                const viewer = requireViewer(context)
                const storage = await resolveStorage()
                return await processAvatarDeletionQueue({
                    storage,
                    viewer,
                    userAgent: userAgentOf(context.request),
                })
            },
            {
                response: { 200: avatarQueueResponseSchema },
                auth: { role: "admin" },
                detail: {
                    tags: ["manage"],
                    summary: "Process the avatar deletion queue",
                },
            },
        )
        .get(
            "/v1/manage/logs",
            async ({ query }) => {
                return await listSystemLogs(
                    parseSystemLogListParams(query as Record<string, unknown>),
                )
            },
            {
                query: logsListQuerySchema,
                response: { 200: systemLogListResponseSchema },
                auth: { role: "admin" },
                detail: {
                    tags: ["manage"],
                    summary: "Read the system audit log with keyset pagination",
                },
            },
        )
        .get(
            "/v1/manage/logs/stats",
            async ({ query }) => {
                const days =
                    query.days === undefined ? 30 : Number(query.days)
                return await getSystemLogStats(days)
            },
            {
                query: logsStatsQuerySchema,
                response: { 200: systemLogStatsResponseSchema },
                auth: { role: "admin" },
                detail: {
                    tags: ["manage"],
                    summary: "Audit log statistics for the recent period",
                },
            },
        )
        .get(
            "/v1/manage/logs/export",
            async ({ query, set }) => {
                set.headers["content-type"] = "text/csv; charset=utf-8"
                return await exportSystemLogsCsv(
                    parseLogFilters(query as Record<string, unknown>),
                )
            },
            {
                query: logsExportQuerySchema,
                response: { 200: t.String() },
                auth: { role: "admin" },
                detail: {
                    tags: ["manage"],
                    summary: "Export matching audit log entries as CSV",
                },
            },
        )
        .get(
            "/v1/manage/analytics/site",
            async ({ query }) => {
                const days =
                    query.days === undefined ? 30 : Number(query.days)
                const analytics = await getSiteAnalytics(days)
                return { ...analytics, data: analytics }
            },
            {
                query: analyticsDaysQuerySchema,
                response: { 200: siteAnalyticsResponseSchema },
                auth: { role: "admin" },
                detail: {
                    tags: ["manage"],
                    summary: "Site-wide page view analytics",
                },
            },
        )
        .get(
            "/v1/manage/analytics/cafes",
            async () => {
                const summary = await getCafeAnalyticsSummary()
                return {
                    data: summary,
                    cafes: summary,
                    total: summary.length,
                }
            },
            {
                response: { 200: cafeAnalyticsSummaryResponseSchema },
                auth: { role: "admin" },
                detail: {
                    tags: ["manage"],
                    summary: "Per-cafe analytics summary",
                },
            },
        )
        .get(
            "/v1/manage/system/stats",
            async (context) => {
                requireViewer(context)
                const storage = (await resolveStorage()) as StatsStorage
                const stats = await getSystemStats(storage)
                return { success: true, data: stats, ...stats }
            },
            {
                response: { 200: systemStatsResponseSchema },
                auth: { role: "admin" },
                detail: {
                    tags: ["manage"],
                    summary: "System, storage and business statistics",
                },
            },
        )
}
