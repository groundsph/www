import { Elysia } from "elysia"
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

function asRecord(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {}
    return value as Record<string, unknown>
}

function requireViewer(viewer: Viewer | null | undefined): Viewer {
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
            async (context: any) => {
                requireViewer(context.viewer)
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
                auth: { role: "admin" },
                detail: {
                    tags: ["manage"],
                    summary: "List feature flags",
                },
            } as any,
        )
        .patch(
            "/v1/manage/feature-flags/:key",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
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
                auth: { role: "admin" },
                detail: {
                    tags: ["manage"],
                    summary: "Toggle or update a feature flag",
                },
            } as any,
        )
        .get(
            "/v1/manage/leaderboards/snapshots",
            async (context: any) => {
                requireViewer(context.viewer)
                const months = parseMonthsInput([context.query], {
                    allowDefault: true,
                })
                return await getLeaderboardSnapshotStatus(months)
            },
            {
                auth: { role: "admin" },
                detail: {
                    tags: ["manage"],
                    summary: "Leaderboard snapshot coverage and missing months",
                },
            } as any,
        )
        .post(
            "/v1/manage/leaderboards/snapshots/backfill",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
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
                auth: { role: "admin" },
                detail: {
                    tags: ["manage"],
                    summary: "Backfill missing leaderboard snapshots",
                },
            } as any,
        )
        .delete(
            "/v1/manage/leaderboards/snapshots",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                const months = parseMonthsInput([context.query, context.body])
                return await deleteLeaderboardSnapshots({
                    viewer,
                    months,
                    userAgent: userAgentOf(context.request),
                })
            },
            {
                auth: { role: "admin" },
                detail: {
                    tags: ["manage"],
                    summary: "Delete leaderboard snapshots for a month",
                },
            } as any,
        )
        .post(
            "/v1/manage/system/cleanup-orphaned-images",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                const storage = await resolveStorage()
                return await cleanupOrphanedImages({
                    storage,
                    viewer,
                    userAgent: userAgentOf(context.request),
                })
            },
            {
                auth: { role: "admin" },
                detail: {
                    tags: ["manage"],
                    summary: "Delete stored images no database row references",
                },
            } as any,
        )
        .post(
            "/v1/manage/system/process-avatar-queue",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                const storage = await resolveStorage()
                return await processAvatarDeletionQueue({
                    storage,
                    viewer,
                    userAgent: userAgentOf(context.request),
                })
            },
            {
                auth: { role: "admin" },
                detail: {
                    tags: ["manage"],
                    summary: "Process the avatar deletion queue",
                },
            } as any,
        )
}
