import { Elysia, t } from "elysia"
import { ApiError } from "../contract/errors"
import { failValidation } from "../query/validation"
import {
    claimVoucherByCode,
    claimVoucherFromCampaign,
    getPublicCampaign,
    listPublicCampaigns,
    type ClaimFailureReason,
    type ClaimResponse,
} from "./repository"

const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const nullableNumber = t.Union([t.Number(), t.Null()])
const nullableString = t.Union([t.String(), t.Null()])

const publicCampaignSchema = t.Object({
    id: t.String(),
    cafe_id: t.String(),
    cafe_name: t.String(),
    cafe_slug: t.String(),
    name: t.String(),
    description: nullableString,
    discount_type: t.Union([
        t.Literal("percentage"),
        t.Literal("fixed_amount"),
        t.Literal("free_item"),
    ]),
    discount_value: t.Number(),
    free_item_name: nullableString,
    free_item_description: nullableString,
    max_per_user: nullableNumber,
    min_purchase_amount: nullableNumber,
    start_date: t.String(),
    end_date: t.String(),
    terms_and_conditions: nullableString,
    image_url: nullableString,
})

const claimResponseSchema = t.Object({
    voucher: t.Object({
        id: t.String(),
        code: t.String(),
        campaign_id: t.String(),
        campaign_name: t.String(),
        cafe_id: t.String(),
        cafe_name: t.String(),
        status: t.Literal("claimed"),
        claimed_at: t.String(),
        expires_at: nullableString,
    }),
})

// Validation lives inside the handler so the auth guard answers 401 before a
// malformed or missing body can produce 422 for an anonymous caller.
const claimCodeBody = t.Optional(
    t.Object({
        code: t.Optional(t.String()),
    }),
)

function readIdempotencyKey(request: Request): string | null {
    const raw = request.headers.get("idempotency-key")
    if (raw === null) return null
    const key = raw.trim()
    if (key.length === 0 || key.length > 255) {
        failValidation(
            "idempotency-key",
            "Idempotency key must be between 1 and 255 characters",
        )
    }
    return key
}

function throwClaimFailure(
    reason: ClaimFailureReason,
    field: string,
): never {
    switch (reason) {
        case "campaign_not_found":
            throw new ApiError("not_found", { message: "Campaign not found." })
        case "campaign_inactive":
            throw new ApiError("validation_failed", {
                message: "Campaign is not currently active.",
                details: {
                    issues: [
                        {
                            path: field,
                            message: "Campaign is not currently active.",
                        },
                    ],
                },
            })
        case "claim_limit_reached":
            throw new ApiError("validation_failed", {
                message:
                    "You have reached the maximum vouchers for this campaign.",
                details: {
                    issues: [
                        {
                            path: field,
                            message:
                                "You have reached the maximum vouchers for this campaign.",
                        },
                    ],
                },
            })
        case "no_vouchers_available":
            throw new ApiError("validation_failed", {
                message: "No vouchers available for this campaign.",
                details: {
                    issues: [
                        {
                            path: field,
                            message: "No vouchers available for this campaign.",
                        },
                    ],
                },
            })
        case "voucher_not_found":
            throw new ApiError("not_found", {
                message: "Voucher not found or already claimed.",
            })
    }
}

export interface DiscountsOptions {
    // Reserved for dependency injection in tests; the repository reads
    // DATABASE_URL by default, matching the media module.
}

export function discountsPlugin(_options: DiscountsOptions = {}) {
    return new Elysia({ name: "grounds-discounts" })
        .get(
            "/v1/discounts/campaigns",
            async ({ query }) => {
                const cafe =
                    query.cafe_id ?? query.cafeId ?? query.cafe ?? undefined
                return { campaigns: await listPublicCampaigns(cafe) }
            },
            {
                query: t.Object({
                    cafe_id: t.Optional(t.String()),
                    cafeId: t.Optional(t.String()),
                    cafe: t.Optional(t.String()),
                }),
                response: {
                    200: t.Object({ campaigns: t.Array(publicCampaignSchema) }),
                },
                auth: "public",
                detail: {
                    tags: ["discounts"],
                    summary: "List a cafe's public campaigns",
                },
            },
        )
        .get(
            "/v1/discounts/campaigns/:id",
            async ({ params }) => {
                if (!UUID_RE.test(params.id)) throw new ApiError("not_found")
                const campaign = await getPublicCampaign(params.id)
                if (!campaign) throw new ApiError("not_found")
                return campaign
            },
            {
                params: t.Object({ id: t.String() }),
                response: { 200: publicCampaignSchema },
                auth: "public",
                detail: {
                    tags: ["discounts"],
                    summary: "Read one public campaign's public fields",
                },
            },
        )
        .post(
            "/v1/discounts/campaigns/:id/claim",
            async (context) => {
                const { params, request } = context
                const viewer = (
                    context as typeof context & {
                        viewer?: { id: string } | null
                    }
                ).viewer
                if (!viewer) throw new ApiError("unauthenticated")
                if (!UUID_RE.test(params.id)) throw new ApiError("not_found")
                const result = await claimVoucherFromCampaign({
                    userId: viewer.id,
                    campaignId: params.id,
                    idempotencyKey: readIdempotencyKey(request),
                })
                if (!result.ok) {
                    throwClaimFailure(result.reason, "campaign_id")
                }
                return result.body as ClaimResponse
            },
            {
                params: t.Object({ id: t.String() }),
                response: { 200: claimResponseSchema },
                auth: "session",
                detail: {
                    tags: ["discounts"],
                    summary: "Claim a voucher from a campaign",
                },
            },
        )
        .post(
            "/v1/discounts/vouchers/claim",
            async (context) => {
                const { body, request } = context
                const viewer = (
                    context as typeof context & {
                        viewer?: { id: string } | null
                    }
                ).viewer
                if (!viewer) throw new ApiError("unauthenticated")
                const code = body?.code?.trim()
                if (!code || code.length > 100) {
                    failValidation(
                        "code",
                        "Code must be between 1 and 100 characters",
                    )
                }
                const result = await claimVoucherByCode({
                    userId: viewer.id,
                    code,
                    idempotencyKey: readIdempotencyKey(request),
                })
                if (!result.ok) {
                    throwClaimFailure(result.reason, "code")
                }
                return result.body as ClaimResponse
            },
            {
                body: claimCodeBody,
                response: { 200: claimResponseSchema },
                auth: "session",
                detail: {
                    tags: ["discounts"],
                    summary: "Claim a voucher by code",
                },
            },
        )
}
