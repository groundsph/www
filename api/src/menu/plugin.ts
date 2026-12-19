import { Elysia, t } from "elysia"
import { ApiError } from "../contract/errors"
import type { Viewer } from "../identity"
import type { MediaObjectStorage } from "../media/storage"
import { searchMenuItemsForComparison } from "./comparison"
import type { ExtractMenuItems } from "./ocr"
import {
    acceptMenuScan,
    getScanJob,
    scanJobView,
    startMenuScan,
} from "./scans"
import {
    approveMenuSuggestionBatch,
    approveMenuItemSuggestion,
    getMenuItemSuggestionsForCafe,
    getPendingMenuItemSuggestions,
    getPendingMenuItemSuggestionsCount,
    rejectMenuSuggestionBatch,
    rejectMenuItemSuggestion,
    submitMenuItemSuggestion,
} from "./suggestions"

export interface MenuOptions {
    storage?: MediaObjectStorage
    extractMenuItems?: ExtractMenuItems
}

function recordOf(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {}
    return value as Record<string, unknown>
}

function stringField(record: Record<string, unknown>, ...keys: string[]): string | null {
    for (const key of keys) {
        const value = record[key]
        if (typeof value === "string" && value.trim() !== "") return value
    }
    return null
}

function queryOf(value: unknown): Record<string, unknown> {
    return recordOf(value)
}

function requireViewer(viewer: Viewer | null | undefined): Viewer {
    if (!viewer) throw new ApiError("unauthenticated")
    return viewer
}

function decisionResponse(result: {
    success: boolean
    error?: string
    data?: Record<string, unknown>
}) {
    if (!result.success) {
        if (result.error === "Suggestion not found" || result.error === "Nothing left to approve" || result.error === "Nothing left to reject") {
            throw new ApiError("not_found", {
                details: { reason: result.error },
            })
        }
        throw new ApiError("validation_failed", {
            details: { reason: result.error ?? "Request failed" },
        })
    }
    return { success: true, ...(result.data ?? {}), data: result.data ?? {} }
}

export function menuPlugin(options: MenuOptions = {}) {
    return new Elysia({ name: "grounds-menu" })
        .post(
            "/v1/menu/suggestions",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                const body = recordOf(context.body)
                const data =
                    body.suggested_data ??
                    body.data ??
                    body.item ??
                    (body.name !== undefined || body.category !== undefined || body.price !== undefined
                        ? body
                        : undefined)
                const suggestion = await submitMenuItemSuggestion(viewer.id, {
                    cafeId: stringField(body, "cafe_id", "cafeId"),
                    cafeSlug: stringField(body, "cafe_slug", "cafeSlug", "slug"),
                    type: stringField(body, "type") ?? "",
                    targetItemId: stringField(body, "target_item_id", "targetItemId"),
                    suggestedData: data,
                })
                context.set.status = 201
                return {
                    success: true,
                    suggestion_id: suggestion.id,
                    ...suggestion,
                }
            },
            {
                body: t.Any(),
                response: { 201: t.Any() },
                auth: "session",
                detail: { tags: ["menu"], summary: "Submit a menu item suggestion" },
            } as any,
        )
        .get(
            "/v1/menu/suggestions/pending/count",
            async (context: any) => {
                requireViewer(context.viewer)
                const query = queryOf(context.query)
                const count = await getPendingMenuItemSuggestionsCount({
                    cafeId: stringField(query, "cafe_id", "cafeId"),
                    cafeSlug: stringField(query, "cafe_slug", "cafeSlug", "slug"),
                })
                return { count, pending_count: count }
            },
            {
                query: t.Object({
                    cafe_id: t.Optional(t.String()),
                    cafeId: t.Optional(t.String()),
                    cafe_slug: t.Optional(t.String()),
                    cafeSlug: t.Optional(t.String()),
                    slug: t.Optional(t.String()),
                }),
                response: { 200: t.Any() },
                auth: "session",
                detail: { tags: ["menu"], summary: "Count pending menu suggestions" },
            } as any,
        )
        .get(
            "/v1/menu/suggestions/cafe/:slug",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                const slug = String(context.params?.slug ?? "")
                const suggestions = await getMenuItemSuggestionsForCafe(slug, viewer.id)
                return {
                    suggestions,
                    data: suggestions,
                    count: suggestions.length,
                }
            },
            {
                params: t.Object({ slug: t.String() }),
                response: { 200: t.Any() },
                auth: "session",
                detail: { tags: ["menu"], summary: "Menu suggestions for a cafe" },
            } as any,
        )
        .post(
            "/v1/menu/scans",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                const body = recordOf(context.body)
                const job = await startMenuScan(
                    viewer.id,
                    {
                        cafeId: stringField(body, "cafe_id", "cafeId"),
                        cafeSlug: stringField(body, "cafe_slug", "cafeSlug", "slug"),
                        uploadId: stringField(body, "upload_id", "uploadId", "media_upload_id"),
                        objectKey: stringField(body, "object_key", "objectKey", "key"),
                    },
                    options,
                )
                context.set.status = 202
                return {
                    scan_id: job.id,
                    id: job.id,
                    status: job.status,
                    cafe_id: job.cafeId,
                    cafe_slug: job.cafeSlug,
                }
            },
            {
                body: t.Any(),
                response: { 202: t.Any() },
                auth: "session",
                detail: { tags: ["menu"], summary: "Start a menu scan job" },
            } as any,
        )
        .get(
            "/v1/menu/scans/:id",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                const job = getScanJob(viewer.id, String(context.params?.id ?? ""))
                return scanJobView(job)
            },
            {
                params: t.Object({ id: t.String() }),
                response: { 200: t.Any() },
                auth: "session",
                detail: { tags: ["menu"], summary: "Read a menu scan job" },
            } as any,
        )
        .post(
            "/v1/menu/scans/:id/accept",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                const result = await acceptMenuScan(
                    viewer.id,
                    viewer.role,
                    String(context.params?.id ?? ""),
                    context.body,
                )
                return result
            },
            {
                params: t.Object({ id: t.String() }),
                body: t.Optional(t.Any()),
                response: { 200: t.Any() },
                auth: "session",
                detail: { tags: ["menu"], summary: "Accept a menu scan as items or a batch" },
            } as any,
        )
        .get(
            "/v1/menu/comparison",
            async (context: any) => {
                const query = queryOf(context.query)
                const q = stringField(query, "q", "query") ?? ""
                const rawLimit = stringField(query, "limit")
                const limit = rawLimit ? Number(rawLimit) : 10
                context.set.headers["cache-control"] = "public, max-age=60"
                return searchMenuItemsForComparison(q, limit)
            },
            {
                query: t.Object({
                    q: t.Optional(t.String()),
                    query: t.Optional(t.String()),
                    limit: t.Optional(t.String()),
                }),
                response: { 200: t.Any() },
                auth: "public",
                detail: { tags: ["menu"], summary: "Compare menu item prices across cafes" },
            } as any,
        )
        .get(
            "/v1/manage/menu-suggestions",
            async (context: any) => {
                requireViewer(context.viewer)
                const suggestions = await getPendingMenuItemSuggestions()
                return { suggestions, data: suggestions, count: suggestions.length }
            },
            {
                response: { 200: t.Any() },
                auth: { staff: true },
                detail: { tags: ["manage"], summary: "Pending menu suggestions" },
            } as any,
        )
        .post(
            "/v1/manage/menu-suggestions/batches/:id/approve",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                const result = await approveMenuSuggestionBatch(
                    String(context.params?.id ?? ""),
                    viewer.id,
                )
                return decisionResponse(result)
            },
            {
                params: t.Object({ id: t.String() }),
                response: { 200: t.Any() },
                auth: { staff: true },
                detail: { tags: ["manage"], summary: "Approve a menu suggestion batch" },
            } as any,
        )
        .post(
            "/v1/manage/menu-suggestions/batches/:id/reject",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                const body = recordOf(context.body)
                const notes = stringField(body, "admin_notes", "notes", "reason")
                const result = await rejectMenuSuggestionBatch(
                    String(context.params?.id ?? ""),
                    viewer.id,
                    notes ?? undefined,
                )
                return decisionResponse(result)
            },
            {
                params: t.Object({ id: t.String() }),
                body: t.Optional(t.Any()),
                response: { 200: t.Any() },
                auth: { staff: true },
                detail: { tags: ["manage"], summary: "Reject a menu suggestion batch" },
            } as any,
        )
        .post(
            "/v1/manage/menu-suggestions/:id/approve",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                const result = await approveMenuItemSuggestion(
                    String(context.params?.id ?? ""),
                    viewer.id,
                )
                return decisionResponse(result)
            },
            {
                params: t.Object({ id: t.String() }),
                response: { 200: t.Any() },
                auth: { staff: true },
                detail: { tags: ["manage"], summary: "Approve a menu suggestion" },
            } as any,
        )
        .post(
            "/v1/manage/menu-suggestions/:id/reject",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                const body = recordOf(context.body)
                const notes = stringField(body, "admin_notes", "notes", "reason")
                const result = await rejectMenuItemSuggestion(
                    String(context.params?.id ?? ""),
                    viewer.id,
                    notes ?? undefined,
                )
                return decisionResponse(result)
            },
            {
                params: t.Object({ id: t.String() }),
                body: t.Optional(t.Any()),
                response: { 200: t.Any() },
                auth: { staff: true },
                detail: { tags: ["manage"], summary: "Reject a menu suggestion" },
            } as any,
        )
}
