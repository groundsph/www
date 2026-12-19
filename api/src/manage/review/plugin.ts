import { Elysia, t } from "elysia"
import { ApiError } from "../../contract/errors"
import type { Viewer } from "../../identity/types"
import {
    approveMenuSuggestionBatch,
    approveMenuItemSuggestion,
    getPendingMenuItemSuggestions,
    rejectMenuSuggestionBatch,
    rejectMenuItemSuggestion,
} from "../../menu/suggestions"
import {
    approveClaim,
    approveEditSuggestion,
    approveMallVerification,
    approveVerification,
    getClaimRegion,
    getEditSuggestionRegion,
    getMallVerificationRegion,
    getMenuSuggestionBatchRegion,
    getMenuSuggestionRegion,
    getVerificationRegion,
    listEditSuggestions,
    listMallVerifications,
    listPendingClaims,
    listVerifications,
    rejectClaim,
    rejectEditSuggestion,
    rejectMallVerification,
    rejectVerification,
    sendVerificationEmail,
} from "./repository"

const nullableString = t.Union([t.String(), t.Null()])

const idParamsSchema = t.Object({ id: t.String() })

const reasonBodySchema = t.Optional(
    t.Object({
        admin_notes: t.Optional(t.Union([t.String(), t.Null()])),
        adminNotes: t.Optional(t.Union([t.String(), t.Null()])),
        notes: t.Optional(t.Union([t.String(), t.Null()])),
        reason: t.Optional(t.Union([t.String(), t.Null()])),
    }),
)

const flexibleBodySchema = t.Optional(t.Any())

const cafeSummarySchema = t.Object({
    id: t.String(),
    name: t.String(),
    slug: t.String(),
    thumbnail: nullableString,
})

const userSummarySchema = t.Object({
    id: t.String(),
    username: t.String(),
    display_name: t.String(),
    avatar_url: nullableString,
})

const claimSchema = t.Object({
    id: t.String(),
    cafe_id: t.String(),
    user_id: t.String(),
    status: t.String(),
    proof_text: t.String(),
    admin_notes: nullableString,
    reviewed_by: nullableString,
    reviewed_at: nullableString,
    created_at: nullableString,
    cafe: t.Union([cafeSummarySchema, t.Null()]),
    user: t.Union([userSummarySchema, t.Null()]),
})

const claimListResponseSchema = t.Object({
    data: t.Array(claimSchema),
    claims: t.Array(claimSchema),
    total: t.Number(),
})

const claimDecisionResponseSchema = t.Object({
    success: t.Boolean(),
    id: t.String(),
    claim_id: t.String(),
    status: t.String(),
    cafe_id: t.String(),
    user_id: t.String(),
    owner_ids: t.Optional(t.Array(t.String())),
    is_claimed: t.Optional(t.Boolean()),
})

const verificationCafeSchema = t.Object({
    id: t.String(),
    name: t.String(),
    slug: t.String(),
    thumbnail: nullableString,
    email: nullableString,
})

const verificationSchema = t.Object({
    id: t.String(),
    cafe_id: t.String(),
    user_id: t.String(),
    verification_type: t.String(),
    notes: nullableString,
    status: t.String(),
    admin_notes: nullableString,
    reviewed_by: nullableString,
    reviewed_at: nullableString,
    created_at: nullableString,
    cafe: t.Union([verificationCafeSchema, t.Null()]),
    user: t.Union([userSummarySchema, t.Null()]),
})

const verificationListResponseSchema = t.Object({
    data: t.Array(verificationSchema),
    verifications: t.Array(verificationSchema),
    total: t.Number(),
})

const verificationDecisionResponseSchema = t.Object({
    success: t.Boolean(),
    id: t.String(),
    verification_id: t.String(),
    status: t.String(),
    cafe_id: t.String(),
    user_id: t.String(),
})

const verificationEmailResponseSchema = t.Object({
    success: t.Boolean(),
    id: t.String(),
    verification_id: t.String(),
    sent: t.Boolean(),
})

const mallCafeSchema = t.Object({
    id: t.String(),
    name: t.String(),
    slug: t.String(),
    thumbnail: nullableString,
    address_display: nullableString,
    city_municipality: nullableString,
    province: nullableString,
    is_mall_cafe: t.Boolean(),
    mall_verification_status: nullableString,
})

const mallVerificationSchema = t.Object({
    id: t.String(),
    cafe_id: t.String(),
    submitted_by: t.String(),
    verification_type: t.String(),
    contract_start_date: nullableString,
    contract_end_date: nullableString,
    linked_branch_id: nullableString,
    notes: nullableString,
    status: t.String(),
    admin_notes: nullableString,
    reviewed_by: nullableString,
    reviewed_at: nullableString,
    created_at: nullableString,
    updated_at: nullableString,
    cafe: t.Union([mallCafeSchema, t.Null()]),
    user: t.Union([userSummarySchema, t.Null()]),
})

const mallVerificationListResponseSchema = t.Object({
    data: t.Array(mallVerificationSchema),
    verifications: t.Array(mallVerificationSchema),
    total: t.Number(),
})

const suggestionSchema = t.Object({
    id: t.String(),
    cafe_id: t.String(),
    user_id: t.String(),
    status: t.String(),
    suggested_changes: t.Any(),
    suggested_images: t.Any(),
    admin_notes: nullableString,
    reviewed_by: nullableString,
    reviewed_at: nullableString,
    created_at: nullableString,
    updated_at: nullableString,
    cafe: t.Union([cafeSummarySchema, t.Null()]),
    author: t.Union([userSummarySchema, t.Null()]),
    user: t.Union([userSummarySchema, t.Null()]),
})

const suggestionListResponseSchema = t.Object({
    data: t.Array(suggestionSchema),
    suggestions: t.Array(suggestionSchema),
    total: t.Number(),
})

const suggestionDecisionResponseSchema = t.Object({
    success: t.Boolean(),
    id: t.String(),
    suggestion_id: t.String(),
    status: t.String(),
    cafe_id: t.String(),
    user_id: t.String(),
    applied_fields: t.Optional(t.Array(t.String())),
})

const menuSuggestionSchema = t.Object({
    id: t.String(),
    cafe_id: t.String(),
    user_id: t.String(),
    type: t.String(),
    target_item_id: nullableString,
    suggested_data: t.Any(),
    status: nullableString,
    batch_id: nullableString,
    admin_notes: nullableString,
    reviewed_by: nullableString,
    reviewed_at: nullableString,
    created_at: nullableString,
    updated_at: nullableString,
    cafe_name: nullableString,
})

const menuSuggestionListResponseSchema = t.Object({
    data: t.Array(menuSuggestionSchema),
    suggestions: t.Array(menuSuggestionSchema),
    count: t.Number(),
})

const menuSuggestionDecisionDataSchema = t.Object({
    approved: t.Optional(t.Number()),
    rejected: t.Optional(t.Number()),
    cafeId: t.Optional(t.String()),
    batchId: t.Optional(t.String()),
})

const menuSuggestionDecisionResponseSchema = t.Object({
    success: t.Boolean(),
    approved: t.Optional(t.Number()),
    rejected: t.Optional(t.Number()),
    cafeId: t.Optional(t.String()),
    batchId: t.Optional(t.String()),
    data: menuSuggestionDecisionDataSchema,
})

function requireViewer(viewer: Viewer | null | undefined): Viewer {
    if (!viewer) throw new ApiError("unauthenticated")
    return viewer
}

function userAgentOf(request: Request): string | null {
    return request.headers.get("user-agent")
}

function isoOrNull(value: unknown): string | null {
    if (value instanceof Date) return value.toISOString()
    if (typeof value === "string") return value
    return null
}

function menuDecisionResponse(result: {
    success: boolean
    error?: string
    data?: Record<string, unknown>
}) {
    if (!result.success) {
        if (
            result.error === "Suggestion not found" ||
            result.error === "Nothing left to approve" ||
            result.error === "Nothing left to reject"
        ) {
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

export function manageReviewPlugin() {
    return new Elysia({ name: "grounds-manage-review" })
        .get(
            "/v1/manage/claims",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                const claims = await listPendingClaims(viewer)
                return { data: claims, claims, total: claims.length }
            },
            {
                response: { 200: claimListResponseSchema },
                auth: { staff: true },
                detail: {
                    tags: ["manage"],
                    summary: "Pending ownership claims, region-scoped for moderators",
                },
            } as any,
        )
        .post(
            "/v1/manage/claims/:id/approve",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                return approveClaim(
                    viewer,
                    String(context.params?.id ?? ""),
                    context.body,
                    userAgentOf(context.request),
                )
            },
            {
                params: idParamsSchema,
                body: reasonBodySchema,
                response: { 200: claimDecisionResponseSchema },
                auth: {
                    staff: true,
                    region: ({ params }: { params: { id?: string } }) =>
                        getClaimRegion(String(params.id ?? "")),
                },
                detail: {
                    tags: ["manage"],
                    summary: "Approve an ownership claim and transfer cafe ownership",
                },
            } as any,
        )
        .post(
            "/v1/manage/claims/:id/reject",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                return rejectClaim(
                    viewer,
                    String(context.params?.id ?? ""),
                    context.body,
                    userAgentOf(context.request),
                )
            },
            {
                params: idParamsSchema,
                body: reasonBodySchema,
                response: { 200: claimDecisionResponseSchema },
                auth: {
                    staff: true,
                    region: ({ params }: { params: { id?: string } }) =>
                        getClaimRegion(String(params.id ?? "")),
                },
                detail: {
                    tags: ["manage"],
                    summary: "Reject an ownership claim",
                },
            } as any,
        )
        .get(
            "/v1/manage/verifications",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                const rawStatus = context.query?.status
                const status = typeof rawStatus === "string" && rawStatus.trim() !== ""
                    ? rawStatus.trim()
                    : undefined
                if (
                    status !== undefined &&
                    !["pending", "approved", "rejected", "all"].includes(status)
                ) {
                    throw new ApiError("validation_failed", {
                        details: {
                            issues: [
                                {
                                    path: "status",
                                    message: "Status must be one of: pending, approved, rejected, all.",
                                },
                            ],
                        },
                    })
                }
                const verifications = await listVerifications(viewer, status)
                return {
                    data: verifications,
                    verifications,
                    total: verifications.length,
                }
            },
            {
                query: t.Object({
                    status: t.Optional(
                        t.Union([
                            t.Literal("pending"),
                            t.Literal("approved"),
                            t.Literal("rejected"),
                            t.Literal("all"),
                        ]),
                    ),
                }),
                response: { 200: verificationListResponseSchema },
                auth: { staff: true },
                detail: {
                    tags: ["manage"],
                    summary: "Ownership verification requests, region-scoped for moderators",
                },
            } as any,
        )
        .post(
            "/v1/manage/verifications/:id/approve",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                return approveVerification(
                    viewer,
                    String(context.params?.id ?? ""),
                    context.body,
                    userAgentOf(context.request),
                )
            },
            {
                params: idParamsSchema,
                body: reasonBodySchema,
                response: { 200: verificationDecisionResponseSchema },
                auth: {
                    staff: true,
                    region: ({ params }: { params: { id?: string } }) =>
                        getVerificationRegion(String(params.id ?? "")),
                },
                detail: {
                    tags: ["manage"],
                    summary: "Approve an ownership verification request",
                },
            } as any,
        )
        .post(
            "/v1/manage/verifications/:id/reject",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                return rejectVerification(
                    viewer,
                    String(context.params?.id ?? ""),
                    context.body,
                    userAgentOf(context.request),
                )
            },
            {
                params: idParamsSchema,
                body: reasonBodySchema,
                response: { 200: verificationDecisionResponseSchema },
                auth: {
                    staff: true,
                    region: ({ params }: { params: { id?: string } }) =>
                        getVerificationRegion(String(params.id ?? "")),
                },
                detail: {
                    tags: ["manage"],
                    summary: "Reject an ownership verification request",
                },
            } as any,
        )
        .post(
            "/v1/manage/verifications/:id/email",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                return sendVerificationEmail(
                    viewer,
                    String(context.params?.id ?? ""),
                    userAgentOf(context.request),
                )
            },
            {
                params: idParamsSchema,
                response: { 200: verificationEmailResponseSchema },
                auth: {
                    staff: true,
                    region: ({ params }: { params: { id?: string } }) =>
                        getVerificationRegion(String(params.id ?? "")),
                },
                detail: {
                    tags: ["manage"],
                    summary: "Notify the requester that their verification was approved",
                },
            } as any,
        )
        .get(
            "/v1/manage/mall-verifications",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                const verifications = await listMallVerifications(viewer)
                return {
                    data: verifications,
                    verifications,
                    total: verifications.length,
                }
            },
            {
                response: { 200: mallVerificationListResponseSchema },
                auth: { staff: true },
                detail: {
                    tags: ["manage"],
                    summary: "Pending mall verifications, region-scoped for moderators",
                },
            } as any,
        )
        .post(
            "/v1/manage/mall-verifications/:id/approve",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                return approveMallVerification(
                    viewer,
                    String(context.params?.id ?? ""),
                    context.body,
                    userAgentOf(context.request),
                )
            },
            {
                params: idParamsSchema,
                body: reasonBodySchema,
                response: { 200: verificationDecisionResponseSchema },
                auth: {
                    staff: true,
                    region: ({ params }: { params: { id?: string } }) =>
                        getMallVerificationRegion(String(params.id ?? "")),
                },
                detail: {
                    tags: ["manage"],
                    summary: "Approve a mall verification and mark the cafe as in a mall",
                },
            } as any,
        )
        .post(
            "/v1/manage/mall-verifications/:id/reject",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                return rejectMallVerification(
                    viewer,
                    String(context.params?.id ?? ""),
                    context.body,
                    userAgentOf(context.request),
                )
            },
            {
                params: idParamsSchema,
                body: reasonBodySchema,
                response: { 200: verificationDecisionResponseSchema },
                auth: {
                    staff: true,
                    region: ({ params }: { params: { id?: string } }) =>
                        getMallVerificationRegion(String(params.id ?? "")),
                },
                detail: {
                    tags: ["manage"],
                    summary: "Reject a mall verification",
                },
            } as any,
        )
        .get(
            "/v1/manage/suggestions",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                const rawStatus = context.query?.status
                const status = typeof rawStatus === "string" && rawStatus.trim() !== ""
                    ? rawStatus.trim()
                    : undefined
                if (
                    status !== undefined &&
                    !["pending", "approved", "rejected", "all"].includes(status)
                ) {
                    throw new ApiError("validation_failed", {
                        details: {
                            issues: [
                                {
                                    path: "status",
                                    message: "Status must be one of: pending, approved, rejected, all.",
                                },
                            ],
                        },
                    })
                }
                const suggestions = await listEditSuggestions(viewer, status)
                return {
                    data: suggestions,
                    suggestions,
                    total: suggestions.length,
                }
            },
            {
                query: t.Object({
                    status: t.Optional(
                        t.Union([
                            t.Literal("pending"),
                            t.Literal("approved"),
                            t.Literal("rejected"),
                            t.Literal("all"),
                        ]),
                    ),
                }),
                response: { 200: suggestionListResponseSchema },
                auth: { staff: true },
                detail: {
                    tags: ["manage"],
                    summary: "Pending cafe edit suggestions, region-scoped for moderators",
                },
            } as any,
        )
        .post(
            "/v1/manage/suggestions/:id/approve",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                return approveEditSuggestion(
                    viewer,
                    String(context.params?.id ?? ""),
                    context.body,
                    userAgentOf(context.request),
                )
            },
            {
                params: idParamsSchema,
                body: flexibleBodySchema,
                response: { 200: suggestionDecisionResponseSchema },
                auth: {
                    staff: true,
                    region: ({ params }: { params: { id?: string } }) =>
                        getEditSuggestionRegion(String(params.id ?? "")),
                },
                detail: {
                    tags: ["manage"],
                    summary:
                        "Approve a cafe edit suggestion, applying only allowlisted fields",
                },
            } as any,
        )
        .post(
            "/v1/manage/suggestions/:id/reject",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                return rejectEditSuggestion(
                    viewer,
                    String(context.params?.id ?? ""),
                    context.body,
                    userAgentOf(context.request),
                )
            },
            {
                params: idParamsSchema,
                body: reasonBodySchema,
                response: { 200: suggestionDecisionResponseSchema },
                auth: {
                    staff: true,
                    region: ({ params }: { params: { id?: string } }) =>
                        getEditSuggestionRegion(String(params.id ?? "")),
                },
                detail: {
                    tags: ["manage"],
                    summary: "Reject a cafe edit suggestion",
                },
            } as any,
        )
        .get(
            "/v1/manage/menu-suggestions",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                const rows = await getPendingMenuItemSuggestions(viewer)
                const suggestions = rows.map((row) => ({
                    ...row,
                    reviewed_at: isoOrNull(row.reviewed_at),
                    created_at: isoOrNull(row.created_at),
                    updated_at: isoOrNull(row.updated_at),
                }))
                return {
                    data: suggestions,
                    suggestions,
                    count: suggestions.length,
                }
            },
            {
                response: { 200: menuSuggestionListResponseSchema },
                auth: { staff: true },
                detail: {
                    tags: ["manage"],
                    summary: "Pending menu suggestions, region-scoped for moderators",
                },
            } as any,
        )
        .post(
            "/v1/manage/menu-suggestions/batches/:id/approve",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                const result = await approveMenuSuggestionBatch(
                    String(context.params?.id ?? ""),
                    viewer.id,
                    { viewer, userAgent: userAgentOf(context.request) },
                )
                return menuDecisionResponse(result)
            },
            {
                params: idParamsSchema,
                response: { 200: menuSuggestionDecisionResponseSchema },
                auth: {
                    staff: true,
                    region: ({ params }: { params: { id?: string } }) =>
                        getMenuSuggestionBatchRegion(String(params.id ?? "")),
                },
                detail: {
                    tags: ["manage"],
                    summary: "Approve a whole menu suggestion batch as one decision",
                },
            } as any,
        )
        .post(
            "/v1/manage/menu-suggestions/batches/:id/reject",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                const body = context.body ?? {}
                const record =
                    body && typeof body === "object" && !Array.isArray(body)
                        ? (body as Record<string, unknown>)
                        : {}
                const notes = [record.admin_notes, record.notes, record.reason].find(
                    (value): value is string => typeof value === "string" && value.trim() !== "",
                )
                const result = await rejectMenuSuggestionBatch(
                    String(context.params?.id ?? ""),
                    viewer.id,
                    notes?.trim(),
                    { viewer, userAgent: userAgentOf(context.request) },
                )
                return menuDecisionResponse(result)
            },
            {
                params: idParamsSchema,
                body: flexibleBodySchema,
                response: { 200: menuSuggestionDecisionResponseSchema },
                auth: {
                    staff: true,
                    region: ({ params }: { params: { id?: string } }) =>
                        getMenuSuggestionBatchRegion(String(params.id ?? "")),
                },
                detail: {
                    tags: ["manage"],
                    summary: "Reject a whole menu suggestion batch as one decision",
                },
            } as any,
        )
        .post(
            "/v1/manage/menu-suggestions/:id/approve",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                const result = await approveMenuItemSuggestion(
                    String(context.params?.id ?? ""),
                    viewer.id,
                    { viewer, userAgent: userAgentOf(context.request) },
                )
                return menuDecisionResponse(result)
            },
            {
                params: idParamsSchema,
                body: flexibleBodySchema,
                response: { 200: menuSuggestionDecisionResponseSchema },
                auth: {
                    staff: true,
                    region: ({ params }: { params: { id?: string } }) =>
                        getMenuSuggestionRegion(String(params.id ?? "")),
                },
                detail: {
                    tags: ["manage"],
                    summary: "Approve one menu suggestion",
                },
            } as any,
        )
        .post(
            "/v1/manage/menu-suggestions/:id/reject",
            async (context: any) => {
                const viewer = requireViewer(context.viewer)
                const body = context.body ?? {}
                const record =
                    body && typeof body === "object" && !Array.isArray(body)
                        ? (body as Record<string, unknown>)
                        : {}
                const notes = [record.admin_notes, record.notes, record.reason].find(
                    (value): value is string => typeof value === "string" && value.trim() !== "",
                )
                const result = await rejectMenuItemSuggestion(
                    String(context.params?.id ?? ""),
                    viewer.id,
                    notes?.trim(),
                    { viewer, userAgent: userAgentOf(context.request) },
                )
                return menuDecisionResponse(result)
            },
            {
                params: idParamsSchema,
                body: flexibleBodySchema,
                response: { 200: menuSuggestionDecisionResponseSchema },
                auth: {
                    staff: true,
                    region: ({ params }: { params: { id?: string } }) =>
                        getMenuSuggestionRegion(String(params.id ?? "")),
                },
                detail: {
                    tags: ["manage"],
                    summary: "Reject one menu suggestion",
                },
            } as any,
        )
}
