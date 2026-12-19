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
}
