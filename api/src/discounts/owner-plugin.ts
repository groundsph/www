import { Elysia, t } from "elysia"
import { ApiError } from "../contract/errors"
import type { Viewer } from "../identity/types"
import { failValidation } from "../query/validation"
import {
    CAMPAIGN_STATUSES,
    DISCOUNT_TYPES,
    UPDATE_CAMPAIGN_STATUSES,
    cancelVoucherForOwner,
    createCampaignForOwner,
    deleteCampaignForOwner,
    generateVouchersForOwner,
    getCampaignForOwner,
    getCampaignVouchersForOwner,
    getCampaignsForOwner,
    getCafeForOwner,
    getRedemptionLogsForOwner,
    lookupVoucherForOwner,
    redeemVoucherForOwner,
    updateCampaignForOwner,
    type CampaignStatus,
    type CreateCampaignValues,
    type DiscountType,
    type UpdateCampaignValues,
    type UpdateCampaignStatus,
} from "./owner-repository"

const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const nullableString = t.Union([t.String(), t.Null()])
const nullableNumber = t.Union([t.Number(), t.Null()])
const discountTypeSchema = t.Union([
    t.Literal("percentage"),
    t.Literal("fixed_amount"),
    t.Literal("free_item"),
])
const campaignStatusSchema = t.Union([
    t.Literal("draft"),
    t.Literal("active"),
    t.Literal("paused"),
    t.Literal("expired"),
    t.Literal("archived"),
])
const voucherStatusSchema = t.Union([
    t.Literal("available"),
    t.Literal("claimed"),
    t.Literal("redeemed"),
    t.Literal("expired"),
    t.Literal("cancelled"),
])

const campaignSchema = t.Object({
    id: t.String(),
    cafe_id: t.String(),
    name: t.String(),
    description: nullableString,
    discount_type: discountTypeSchema,
    discount_value: t.Number(),
    free_item_name: nullableString,
    free_item_description: nullableString,
    max_redemptions: t.Number(),
    current_redemptions: t.Number(),
    max_per_user: nullableNumber,
    min_purchase_amount: nullableNumber,
    code_prefix: t.String(),
    start_date: t.String(),
    end_date: t.String(),
    status: campaignStatusSchema,
    is_public: t.Boolean(),
    qr_code_enabled: t.Boolean(),
    terms_and_conditions: nullableString,
    image_url: nullableString,
    created_by: t.String(),
    created_at: nullableString,
    updated_at: nullableString,
    cafe_name: t.String(),
    cafe_slug: t.String(),
    cafe_thumbnail: nullableString,
})

const campaignStatsSchema = t.Object({
    total_vouchers: t.Number(),
    claimed_vouchers: t.Number(),
    redeemed_vouchers: t.Number(),
    available_vouchers: t.Number(),
    expired_vouchers: t.Number(),
    cancelled_vouchers: t.Number(),
})

const campaignListResponseSchema = t.Object({
    campaigns: t.Array(campaignSchema),
    data: t.Array(campaignSchema),
    stats: campaignStatsSchema,
})

const campaignEnvelopeSchema = t.Object({
    success: t.Boolean(),
    id: t.String(),
    cafe_id: t.String(),
    name: t.String(),
    description: nullableString,
    discount_type: discountTypeSchema,
    discount_value: t.Number(),
    free_item_name: nullableString,
    free_item_description: nullableString,
    max_redemptions: t.Number(),
    current_redemptions: t.Number(),
    max_per_user: nullableNumber,
    min_purchase_amount: nullableNumber,
    code_prefix: t.String(),
    start_date: t.String(),
    end_date: t.String(),
    status: campaignStatusSchema,
    is_public: t.Boolean(),
    qr_code_enabled: t.Boolean(),
    terms_and_conditions: nullableString,
    image_url: nullableString,
    created_by: t.String(),
    created_at: nullableString,
    updated_at: nullableString,
    cafe_name: t.String(),
    cafe_slug: t.String(),
    cafe_thumbnail: nullableString,
    campaign: campaignSchema,
    data: t.Object({
        id: t.String(),
        cafe_id: t.String(),
        name: t.String(),
        description: nullableString,
        discount_type: discountTypeSchema,
        discount_value: t.Number(),
        free_item_name: nullableString,
        free_item_description: nullableString,
        max_redemptions: t.Number(),
        current_redemptions: t.Number(),
        max_per_user: nullableNumber,
        min_purchase_amount: nullableNumber,
        code_prefix: t.String(),
        start_date: t.String(),
        end_date: t.String(),
        status: campaignStatusSchema,
        is_public: t.Boolean(),
        qr_code_enabled: t.Boolean(),
        terms_and_conditions: nullableString,
        image_url: nullableString,
        created_by: t.String(),
        created_at: nullableString,
        updated_at: nullableString,
        cafe_name: t.String(),
        cafe_slug: t.String(),
        cafe_thumbnail: nullableString,
        campaign: campaignSchema,
    }),
})

const deleteCampaignResponseSchema = t.Object({
    success: t.Boolean(),
    deleted: t.Boolean(),
    id: t.String(),
    cafe_id: t.String(),
    name: t.String(),
    description: nullableString,
    discount_type: discountTypeSchema,
    discount_value: t.Number(),
    free_item_name: nullableString,
    free_item_description: nullableString,
    max_redemptions: t.Number(),
    current_redemptions: t.Number(),
    max_per_user: nullableNumber,
    min_purchase_amount: nullableNumber,
    code_prefix: t.String(),
    start_date: t.String(),
    end_date: t.String(),
    status: campaignStatusSchema,
    is_public: t.Boolean(),
    qr_code_enabled: t.Boolean(),
    terms_and_conditions: nullableString,
    image_url: nullableString,
    created_by: t.String(),
    created_at: nullableString,
    updated_at: nullableString,
    cafe_name: t.String(),
    cafe_slug: t.String(),
    cafe_thumbnail: nullableString,
    campaign: campaignSchema,
    data: t.Object({
        id: t.String(),
        cafe_id: t.String(),
        name: t.String(),
        description: nullableString,
        discount_type: discountTypeSchema,
        discount_value: t.Number(),
        free_item_name: nullableString,
        free_item_description: nullableString,
        max_redemptions: t.Number(),
        current_redemptions: t.Number(),
        max_per_user: nullableNumber,
        min_purchase_amount: nullableNumber,
        code_prefix: t.String(),
        start_date: t.String(),
        end_date: t.String(),
        status: campaignStatusSchema,
        is_public: t.Boolean(),
        qr_code_enabled: t.Boolean(),
        terms_and_conditions: nullableString,
        image_url: nullableString,
        created_by: t.String(),
        created_at: nullableString,
        updated_at: nullableString,
        cafe_name: t.String(),
        cafe_slug: t.String(),
        cafe_thumbnail: nullableString,
        campaign: campaignSchema,
        deleted: t.Boolean(),
    }),
})

const voucherSchema = t.Object({
    id: t.String(),
    campaign_id: t.String(),
    code: t.String(),
    user_id: nullableString,
    status: voucherStatusSchema,
    claimed_at: nullableString,
    redeemed_at: nullableString,
    redeemed_by_cafe_id: nullableString,
    redemption_notes: nullableString,
    expires_at: nullableString,
    created_at: nullableString,
    updated_at: nullableString,
})

const voucherListResponseSchema = t.Object({
    vouchers: t.Array(voucherSchema),
    data: t.Array(voucherSchema),
    total: t.Number(),
    count: t.Number(),
})

const generateVouchersResponseSchema = t.Object({
    success: t.Boolean(),
    campaign_id: t.String(),
    campaign_status: campaignStatusSchema,
    count: t.Number(),
    vouchers: t.Array(voucherSchema),
    data: t.Object({
        vouchers: t.Array(voucherSchema),
        data: t.Array(voucherSchema),
        campaign_id: t.String(),
        campaign_status: campaignStatusSchema,
        count: t.Number(),
    }),
})

const redeemableVoucherSchema = t.Object({
    id: t.String(),
    campaign_id: t.String(),
    code: t.String(),
    user_id: nullableString,
    status: voucherStatusSchema,
    claimed_at: nullableString,
    redeemed_at: nullableString,
    redeemed_by_cafe_id: nullableString,
    redemption_notes: nullableString,
    expires_at: nullableString,
    created_at: nullableString,
    updated_at: nullableString,
    campaign_name: t.String(),
    cafe_id: t.String(),
    cafe_name: t.String(),
    cafe_slug: t.String(),
    discount_type: discountTypeSchema,
    discount_value: t.Number(),
    free_item_name: nullableString,
    description: nullableString,
    start_date: t.String(),
    end_date: t.String(),
    terms_and_conditions: nullableString,
    image_url: nullableString,
})

const redeemedVoucherSchema = t.Object({
    id: t.String(),
    campaign_id: t.String(),
    code: t.String(),
    user_id: nullableString,
    status: voucherStatusSchema,
    claimed_at: nullableString,
    redeemed_at: nullableString,
    redeemed_by_cafe_id: nullableString,
    redemption_notes: nullableString,
    expires_at: nullableString,
    created_at: nullableString,
    updated_at: nullableString,
    campaign_name: t.String(),
    cafe_id: t.String(),
    cafe_name: t.String(),
    cafe_slug: t.String(),
    discount_type: discountTypeSchema,
    discount_value: t.Number(),
    free_item_name: nullableString,
    description: nullableString,
    start_date: t.String(),
    end_date: t.String(),
    terms_and_conditions: nullableString,
    image_url: nullableString,
    redemption_log_id: t.String(),
    redeemed_by: t.String(),
    redemption_method: t.String(),
    notes: nullableString,
})

const lookupVoucherResponseSchema = t.Object({
    success: t.Boolean(),
    id: t.String(),
    campaign_id: t.String(),
    code: t.String(),
    user_id: nullableString,
    status: voucherStatusSchema,
    claimed_at: nullableString,
    redeemed_at: nullableString,
    redeemed_by_cafe_id: nullableString,
    redemption_notes: nullableString,
    expires_at: nullableString,
    created_at: nullableString,
    updated_at: nullableString,
    campaign_name: t.String(),
    cafe_id: t.String(),
    cafe_name: t.String(),
    cafe_slug: t.String(),
    discount_type: discountTypeSchema,
    discount_value: t.Number(),
    free_item_name: nullableString,
    description: nullableString,
    start_date: t.String(),
    end_date: t.String(),
    terms_and_conditions: nullableString,
    image_url: nullableString,
    voucher: redeemableVoucherSchema,
    data: t.Object({
        id: t.String(),
        campaign_id: t.String(),
        code: t.String(),
        user_id: nullableString,
        status: voucherStatusSchema,
        claimed_at: nullableString,
        redeemed_at: nullableString,
        redeemed_by_cafe_id: nullableString,
        redemption_notes: nullableString,
        expires_at: nullableString,
        created_at: nullableString,
        updated_at: nullableString,
        campaign_name: t.String(),
        cafe_id: t.String(),
        cafe_name: t.String(),
        cafe_slug: t.String(),
        discount_type: discountTypeSchema,
        discount_value: t.Number(),
        free_item_name: nullableString,
        description: nullableString,
        start_date: t.String(),
        end_date: t.String(),
        terms_and_conditions: nullableString,
        image_url: nullableString,
        voucher: redeemableVoucherSchema,
    }),
})

const redeemVoucherResponseSchema = t.Object({
    success: t.Boolean(),
    id: t.String(),
    campaign_id: t.String(),
    code: t.String(),
    user_id: nullableString,
    status: voucherStatusSchema,
    claimed_at: nullableString,
    redeemed_at: nullableString,
    redeemed_by_cafe_id: nullableString,
    redemption_notes: nullableString,
    expires_at: nullableString,
    created_at: nullableString,
    updated_at: nullableString,
    campaign_name: t.String(),
    cafe_id: t.String(),
    cafe_name: t.String(),
    cafe_slug: t.String(),
    discount_type: discountTypeSchema,
    discount_value: t.Number(),
    free_item_name: nullableString,
    description: nullableString,
    start_date: t.String(),
    end_date: t.String(),
    terms_and_conditions: nullableString,
    image_url: nullableString,
    redemption_log_id: t.String(),
    redeemed_by: t.String(),
    redemption_method: t.String(),
    notes: nullableString,
    voucher: redeemedVoucherSchema,
    data: t.Object({
        id: t.String(),
        campaign_id: t.String(),
        code: t.String(),
        user_id: nullableString,
        status: voucherStatusSchema,
        claimed_at: nullableString,
        redeemed_at: nullableString,
        redeemed_by_cafe_id: nullableString,
        redemption_notes: nullableString,
        expires_at: nullableString,
        created_at: nullableString,
        updated_at: nullableString,
        campaign_name: t.String(),
        cafe_id: t.String(),
        cafe_name: t.String(),
        cafe_slug: t.String(),
        discount_type: discountTypeSchema,
        discount_value: t.Number(),
        free_item_name: nullableString,
        description: nullableString,
        start_date: t.String(),
        end_date: t.String(),
        terms_and_conditions: nullableString,
        image_url: nullableString,
        redemption_log_id: t.String(),
        redeemed_by: t.String(),
        redemption_method: t.String(),
        notes: nullableString,
        voucher: redeemedVoucherSchema,
    }),
})

const cancelVoucherSchema = t.Object({
    id: t.String(),
    campaign_id: t.String(),
    code: t.String(),
    user_id: nullableString,
    status: voucherStatusSchema,
    claimed_at: nullableString,
    redeemed_at: nullableString,
    redeemed_by_cafe_id: nullableString,
    redemption_notes: nullableString,
    expires_at: nullableString,
    created_at: nullableString,
    updated_at: nullableString,
    campaign_name: t.String(),
    cafe_id: t.String(),
})

const cancelVoucherResponseSchema = t.Object({
    success: t.Boolean(),
    cancelled: t.Boolean(),
    id: t.String(),
    campaign_id: t.String(),
    code: t.String(),
    user_id: nullableString,
    status: voucherStatusSchema,
    claimed_at: nullableString,
    redeemed_at: nullableString,
    redeemed_by_cafe_id: nullableString,
    redemption_notes: nullableString,
    expires_at: nullableString,
    created_at: nullableString,
    updated_at: nullableString,
    campaign_name: t.String(),
    cafe_id: t.String(),
    voucher: cancelVoucherSchema,
    data: t.Object({
        id: t.String(),
        campaign_id: t.String(),
        code: t.String(),
        user_id: nullableString,
        status: voucherStatusSchema,
        claimed_at: nullableString,
        redeemed_at: nullableString,
        redeemed_by_cafe_id: nullableString,
        redemption_notes: nullableString,
        expires_at: nullableString,
        created_at: nullableString,
        updated_at: nullableString,
        campaign_name: t.String(),
        cafe_id: t.String(),
        voucher: cancelVoucherSchema,
    }),
})

const redemptionLogSchema = t.Object({
    id: t.String(),
    voucher_id: t.String(),
    campaign_id: t.String(),
    user_id: nullableString,
    cafe_id: t.String(),
    redeemed_by: t.String(),
    code: t.String(),
    discount_type: discountTypeSchema,
    discount_value: t.Number(),
    free_item_name: nullableString,
    redemption_method: t.String(),
    notes: nullableString,
    created_at: t.String(),
    redeemed_at: t.String(),
})

const redemptionLogListResponseSchema = t.Object({
    logs: t.Array(redemptionLogSchema),
    data: t.Array(redemptionLogSchema),
    total: t.Number(),
    count: t.Number(),
})

type JsonRecord = Record<string, unknown>

function recordOf(value: unknown): JsonRecord {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        failValidation("body", "A JSON object body is required.")
    }
    return value as JsonRecord
}

function pick(record: JsonRecord, ...keys: string[]): unknown {
    for (const key of keys) {
        if (Object.hasOwn(record, key) && record[key] !== undefined) {
            return record[key]
        }
    }
    return undefined
}

function pickOptional(
    record: JsonRecord,
    keys: string[],
): { present: boolean; value: unknown } {
    for (const key of keys) {
        if (Object.hasOwn(record, key) && record[key] !== undefined) {
            return { present: true, value: record[key] }
        }
    }
    return { present: false, value: undefined }
}

function requireViewer(context: unknown): Viewer {
    const viewer = (context as { viewer?: Viewer | null }).viewer
    if (!viewer) throw new ApiError("unauthenticated")
    return viewer
}

function requireUuid(value: string | undefined, field = "id"): string {
    if (!value || !UUID_RE.test(value)) throw new ApiError("not_found")
    return value
}

function requireString(
    value: unknown,
    field: string,
    options: { min?: number; max?: number; trim?: boolean } = {},
): string {
    if (typeof value !== "string") failValidation(field, `${field} must be a string.`)
    const result = options.trim ? value.trim() : value
    const min = options.min ?? 1
    if (result.length < min) {
        failValidation(field, `${field} must be at least ${min} characters.`)
    }
    if (options.max !== undefined && result.length > options.max) {
        failValidation(field, `${field} must be at most ${options.max} characters.`)
    }
    return result
}

function optionalNullableString(
    value: unknown,
    field: string,
    options: { min?: number; max?: number; trim?: boolean } = {},
): string | null {
    if (value === null) return null
    if (value === undefined) return null
    return requireString(value, field, options)
}

function requireNumber(
    value: unknown,
    field: string,
    options: { min?: number; max?: number; integer?: boolean } = {},
): number {
    if (typeof value !== "number" || !Number.isFinite(value)) {
        failValidation(field, `${field} must be a number.`)
    }
    if (options.integer && !Number.isInteger(value)) {
        failValidation(field, `${field} must be an integer.`)
    }
    if (options.min !== undefined && value < options.min) {
        failValidation(field, `${field} must be at least ${options.min}.`)
    }
    if (options.max !== undefined && value > options.max) {
        failValidation(field, `${field} must be at most ${options.max}.`)
    }
    return value
}

function optionalNullableNumber(
    value: unknown,
    field: string,
    options: { min?: number; max?: number; integer?: boolean } = {},
): number | null {
    if (value === null || value === undefined) return null
    return requireNumber(value, field, options)
}

function optionalBoolean(value: unknown, field: string, fallback: boolean): boolean {
    if (value === undefined) return fallback
    if (typeof value !== "boolean") failValidation(field, `${field} must be a boolean.`)
    return value
}

function requireEnum<T extends string>(
    value: unknown,
    field: string,
    allowed: readonly T[],
): T {
    if (typeof value !== "string" || !allowed.includes(value as T)) {
        failValidation(field, `${field} must be one of: ${allowed.join(", ")}.`)
    }
    return value as T
}

function requireDate(value: unknown, field: string): Date {
    if (typeof value !== "string" || value.trim().length === 0) {
        failValidation(field, `${field} must be an ISO date-time string.`)
    }
    const parsed = new Date(value)
    if (Number.isNaN(parsed.getTime())) {
        failValidation(field, `${field} must be a valid date-time.`)
    }
    return parsed
}

function parseCreateCampaign(body: unknown): CreateCampaignValues {
    const record = recordOf(body)
    const name = requireString(pick(record, "name"), "name", {
        max: 100,
        trim: true,
    })
    const description = optionalNullableString(
        pick(record, "description"),
        "description",
        { max: 500 },
    )
    const discountType = requireEnum(
        pick(record, "discount_type", "discountType"),
        "discount_type",
        DISCOUNT_TYPES,
    )
    const discountValue = requireNumber(
        pick(record, "discount_value", "discountValue"),
        "discount_value",
        { min: 0 },
    )
    const freeItemName = optionalNullableString(
        pick(record, "free_item_name", "freeItemName"),
        "free_item_name",
        { max: 100 },
    )
    const freeItemDescription = optionalNullableString(
        pick(record, "free_item_description", "freeItemDescription"),
        "free_item_description",
        { max: 300 },
    )
    const maxRedemptions = requireNumber(
        pick(record, "max_redemptions", "maxRedemptions"),
        "max_redemptions",
        { min: 1, integer: true },
    )
    const maxPerUserValue = pick(record, "max_per_user", "maxPerUser")
    const maxPerUser =
        maxPerUserValue === undefined || maxPerUserValue === null
            ? 1
            : requireNumber(maxPerUserValue, "max_per_user", {
                  min: 1,
                  integer: true,
              })
    const minPurchaseAmount = optionalNullableNumber(
        pick(record, "min_purchase_amount", "minPurchaseAmount"),
        "min_purchase_amount",
        { min: 0 },
    )
    const codePrefixValue = pick(record, "code_prefix", "codePrefix")
    const codePrefix =
        codePrefixValue === undefined || codePrefixValue === null
            ? "GROUNDS"
            : requireString(codePrefixValue, "code_prefix", {
                  min: 2,
                  max: 20,
                  trim: true,
              })
    const startDate = requireDate(
        pick(record, "start_date", "startDate"),
        "start_date",
    )
    const endDate = requireDate(pick(record, "end_date", "endDate"), "end_date")
    if (endDate.getTime() <= startDate.getTime()) {
        failValidation("end_date", "End date must be after start date.")
    }
    if (discountType === "percentage" && (discountValue <= 0 || discountValue > 100)) {
        failValidation(
            "discount_value",
            "Percentage must be between 1 and 100.",
        )
    }
    if (
        discountType === "free_item" &&
        (!freeItemName || freeItemName.trim().length === 0)
    ) {
        failValidation(
            "free_item_name",
            "Free item name is required for free item discounts.",
        )
    }
    const isPublic = optionalBoolean(
        pick(record, "is_public", "isPublic"),
        "is_public",
        true,
    )
    const qrCodeEnabled = optionalBoolean(
        pick(record, "qr_code_enabled", "qrCodeEnabled"),
        "qr_code_enabled",
        true,
    )
    const termsAndConditions = optionalNullableString(
        pick(record, "terms_and_conditions", "termsAndConditions"),
        "terms_and_conditions",
        { max: 1000 },
    )
    const imageUrl = optionalNullableString(
        pick(record, "image_url", "imageUrl"),
        "image_url",
        { max: 2048 },
    )

    return {
        name,
        description,
        discount_type: discountType,
        discount_value: discountValue,
        free_item_name: freeItemName,
        free_item_description: freeItemDescription,
        max_redemptions: maxRedemptions,
        max_per_user: maxPerUser,
        min_purchase_amount: minPurchaseAmount,
        code_prefix: codePrefix,
        start_date: startDate,
        end_date: endDate,
        is_public: isPublic,
        qr_code_enabled: qrCodeEnabled,
        terms_and_conditions: termsAndConditions,
        image_url: imageUrl,
    }
}

function parseUpdateCampaign(
    body: unknown,
    existing: {
        discount_type: DiscountType
        discount_value: number
        free_item_name: string | null
        start_date: string
        end_date: string
    },
): UpdateCampaignValues {
    const record = recordOf(body)
    const updates: UpdateCampaignValues = {}

    const name = pickOptional(record, ["name"])
    if (name.present) {
        updates.name = requireString(name.value, "name", { max: 100, trim: true })
    }
    const description = pickOptional(record, ["description"])
    if (description.present) {
        updates.description =
            description.value === null
                ? null
                : requireString(description.value, "description", { max: 500 })
    }
    const discountType = pickOptional(record, ["discount_type", "discountType"])
    if (discountType.present) {
        updates.discount_type = requireEnum(
            discountType.value,
            "discount_type",
            DISCOUNT_TYPES,
        )
    }
    const discountValue = pickOptional(record, ["discount_value", "discountValue"])
    if (discountValue.present) {
        updates.discount_value = requireNumber(
            discountValue.value,
            "discount_value",
            { min: 0 },
        )
    }
    const freeItemName = pickOptional(record, ["free_item_name", "freeItemName"])
    if (freeItemName.present) {
        updates.free_item_name =
            freeItemName.value === null
                ? null
                : requireString(freeItemName.value, "free_item_name", { max: 100 })
    }
    const freeItemDescription = pickOptional(record, [
        "free_item_description",
        "freeItemDescription",
    ])
    if (freeItemDescription.present) {
        updates.free_item_description =
            freeItemDescription.value === null
                ? null
                : requireString(
                      freeItemDescription.value,
                      "free_item_description",
                      { max: 300 },
                  )
    }
    const maxRedemptions = pickOptional(record, ["max_redemptions", "maxRedemptions"])
    if (maxRedemptions.present) {
        updates.max_redemptions = requireNumber(
            maxRedemptions.value,
            "max_redemptions",
            { min: 1, integer: true },
        )
    }
    const maxPerUser = pickOptional(record, ["max_per_user", "maxPerUser"])
    if (maxPerUser.present) {
        updates.max_per_user = requireNumber(maxPerUser.value, "max_per_user", {
            min: 1,
            integer: true,
        })
    }
    const minPurchaseAmount = pickOptional(record, [
        "min_purchase_amount",
        "minPurchaseAmount",
    ])
    if (minPurchaseAmount.present) {
        updates.min_purchase_amount =
            minPurchaseAmount.value === null
                ? null
                : requireNumber(
                      minPurchaseAmount.value,
                      "min_purchase_amount",
                      { min: 0 },
                  )
    }
    const codePrefix = pickOptional(record, ["code_prefix", "codePrefix"])
    if (codePrefix.present) {
        updates.code_prefix = requireString(codePrefix.value, "code_prefix", {
            min: 2,
            max: 20,
            trim: true,
        })
    }
    const startDate = pickOptional(record, ["start_date", "startDate"])
    if (startDate.present) {
        updates.start_date = requireDate(startDate.value, "start_date")
    }
    const endDate = pickOptional(record, ["end_date", "endDate"])
    if (endDate.present) {
        updates.end_date = requireDate(endDate.value, "end_date")
    }
    const status = pickOptional(record, ["status"])
    if (status.present) {
        updates.status = requireEnum(
            status.value,
            "status",
            UPDATE_CAMPAIGN_STATUSES,
        ) as UpdateCampaignStatus
    }
    const isPublic = pickOptional(record, ["is_public", "isPublic"])
    if (isPublic.present) {
        if (typeof isPublic.value !== "boolean") {
            failValidation("is_public", "is_public must be a boolean.")
        }
        updates.is_public = isPublic.value
    }
    const qrCodeEnabled = pickOptional(record, ["qr_code_enabled", "qrCodeEnabled"])
    if (qrCodeEnabled.present) {
        if (typeof qrCodeEnabled.value !== "boolean") {
            failValidation("qr_code_enabled", "qr_code_enabled must be a boolean.")
        }
        updates.qr_code_enabled = qrCodeEnabled.value
    }
    const terms = pickOptional(record, ["terms_and_conditions", "termsAndConditions"])
    if (terms.present) {
        updates.terms_and_conditions =
            terms.value === null
                ? null
                : requireString(terms.value, "terms_and_conditions", {
                      max: 1000,
                  })
    }
    const imageUrl = pickOptional(record, ["image_url", "imageUrl"])
    if (imageUrl.present) {
        updates.image_url =
            imageUrl.value === null
                ? null
                : requireString(imageUrl.value, "image_url", { max: 2048 })
    }

    const effectiveType = updates.discount_type ?? existing.discount_type
    const effectiveValue = updates.discount_value ?? existing.discount_value
    if (effectiveType === "percentage" && (effectiveValue <= 0 || effectiveValue > 100)) {
        failValidation("discount_value", "Percentage must be between 1 and 100.")
    }
    const effectiveFreeItem =
        updates.free_item_name !== undefined
            ? updates.free_item_name
            : existing.free_item_name
    if (
        effectiveType === "free_item" &&
        (!effectiveFreeItem || effectiveFreeItem.trim().length === 0)
    ) {
        failValidation(
            "free_item_name",
            "Free item name is required for free item discounts.",
        )
    }
    const effectiveStart = updates.start_date ?? new Date(existing.start_date)
    const effectiveEnd = updates.end_date ?? new Date(existing.end_date)
    if (effectiveEnd.getTime() <= effectiveStart.getTime()) {
        failValidation("end_date", "End date must be after start date.")
    }

    return updates
}

function parseGenerateCount(body: unknown): number {
    const record = recordOf(body ?? {})
    const count = pick(record, "count")
    if (count === undefined) {
        failValidation("count", "count is required.")
    }
    return requireNumber(count, "count", { min: 1, max: 1000, integer: true })
}

function parseRedemptionInput(body: unknown): {
    redemptionMethod: string
    notes: string | null
} {
    const record =
        body && typeof body === "object" && !Array.isArray(body)
            ? (body as JsonRecord)
            : {}
    const methodValue = pick(record, "redemption_method", "redemptionMethod")
    const method =
        methodValue === undefined
            ? "manual_entry"
            : requireEnum(methodValue, "redemption_method", [
                  "qr_scan",
                  "manual_entry",
              ] as const)
    const notesValue = pick(record, "notes")
    const notes =
        notesValue === undefined || notesValue === null
            ? null
            : requireString(notesValue, "notes", { max: 500 })
    return { redemptionMethod: method, notes }
}

function parseListOptions(query: JsonRecord): { limit?: number; offset?: number } {
    const limitValue = pick(query, "limit", "page_size", "pageSize")
    const pageValue = pick(query, "page")
    let limit: number | undefined
    if (limitValue !== undefined && limitValue !== "") {
        const parsed = Number(limitValue)
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 1000) {
            failValidation("limit", "limit must be an integer between 1 and 1000.")
        }
        limit = parsed
    }
    let offset: number | undefined
    if (pageValue !== undefined && pageValue !== "") {
        const page = Number(pageValue)
        const pageSize =
            limit ??
            (pick(query, "page_size", "pageSize") !== undefined
                ? Number(pick(query, "page_size", "pageSize"))
                : 20)
        if (!Number.isInteger(page) || page < 1) {
            failValidation("page", "page must be a positive integer.")
        }
        if (!Number.isInteger(pageSize) || pageSize < 1) {
            failValidation("page_size", "page_size must be a positive integer.")
        }
        limit = pageSize
        offset = (page - 1) * pageSize
    }
    return { limit, offset }
}

function campaignEnvelope<T extends object>(campaign: T) {
    return {
        success: true,
        ...campaign,
        campaign,
        data: { ...campaign, campaign },
    }
}

function redeemableEnvelope<T extends object>(voucher: T) {
    return {
        success: true,
        ...voucher,
        voucher,
        data: { ...voucher, voucher },
    }
}

const queryStringsSchema = t.Object({
    status: t.Optional(t.String()),
    search: t.Optional(t.String()),
    limit: t.Optional(t.String()),
    page: t.Optional(t.String()),
    page_size: t.Optional(t.String()),
    pageSize: t.Optional(t.String()),
})

const idParamsSchema = t.Object({ id: t.String() })
const slugParamsSchema = t.Object({ slug: t.String() })
const lookupQuerySchema = t.Object({
    code: t.Optional(t.String()),
})

export function ownerDiscountsPlugin() {
    return new Elysia({ name: "grounds-owner-discounts" })
        .get(
            "/v1/cafes/:slug/campaigns",
            async (context: any) => {
                const viewer = requireViewer(context)
                const slug = String(context.params?.slug ?? "")
                const query = (context.query ?? {}) as JsonRecord
                const cafe = await getCafeForOwner(slug, viewer)
                const rawStatus = pick(query, "status")
                const status =
                    rawStatus === undefined || rawStatus === ""
                        ? undefined
                        : (requireEnum(
                              rawStatus,
                              "status",
                              CAMPAIGN_STATUSES,
                          ) as CampaignStatus)
                const searchValue = pick(query, "search")
                const search =
                    typeof searchValue === "string" ? searchValue : undefined
                const result = await getCampaignsForOwner(cafe.slug, viewer, {
                    status,
                    search,
                })
                return {
                    campaigns: result.campaigns,
                    data: result.campaigns,
                    stats: result.stats,
                }
            },
            {
                params: slugParamsSchema,
                query: queryStringsSchema,
                response: { 200: campaignListResponseSchema },
                auth: "session",
                detail: {
                    tags: ["discounts"],
                    summary: "List a cafe's campaigns for its owner or staff",
                },
            } as any,
        )
        .post(
            "/v1/cafes/:slug/campaigns",
            async (context: any) => {
                const viewer = requireViewer(context)
                const slug = String(context.params?.slug ?? "")
                await getCafeForOwner(slug, viewer)
                const input = parseCreateCampaign(context.body)
                const campaign = await createCampaignForOwner(slug, viewer, input)
                context.set.status = 201
                return campaignEnvelope(campaign)
            },
            {
                params: slugParamsSchema,
                body: t.Optional(t.Any()),
                response: { 201: campaignEnvelopeSchema },
                auth: "session",
                detail: {
                    tags: ["discounts"],
                    summary: "Create a discount campaign for a cafe",
                },
            } as any,
        )
        .patch(
            "/v1/discounts/campaigns/:id",
            async (context: any) => {
                const viewer = requireViewer(context)
                const id = requireUuid(context.params?.id)
                const existing = await getCampaignForOwner(id, viewer)
                const updates = parseUpdateCampaign(context.body, existing)
                const campaign = await updateCampaignForOwner(id, viewer, updates)
                return campaignEnvelope(campaign)
            },
            {
                params: idParamsSchema,
                body: t.Optional(t.Any()),
                response: { 200: campaignEnvelopeSchema },
                auth: "session",
                detail: {
                    tags: ["discounts"],
                    summary: "Edit a discount campaign",
                },
            } as any,
        )
        .delete(
            "/v1/discounts/campaigns/:id",
            async (context: any) => {
                const viewer = requireViewer(context)
                const id = requireUuid(context.params?.id)
                const campaign = await deleteCampaignForOwner(id, viewer)
                return {
                    success: true,
                    deleted: true,
                    ...campaign,
                    campaign,
                    data: { ...campaign, campaign, deleted: true },
                }
            },
            {
                params: idParamsSchema,
                response: { 200: deleteCampaignResponseSchema },
                auth: "session",
                detail: {
                    tags: ["discounts"],
                    summary: "Archive a discount campaign and cancel its available vouchers",
                },
            } as any,
        )
        .post(
            "/v1/discounts/campaigns/:id/vouchers",
            async (context: any) => {
                const viewer = requireViewer(context)
                const id = requireUuid(context.params?.id)
                await getCampaignForOwner(id, viewer)
                const count = parseGenerateCount(context.body)
                const result = await generateVouchersForOwner(id, viewer, count)
                context.set.status = 201
                return {
                    success: true,
                    campaign_id: id,
                    campaign_status: result.campaign_status,
                    count: result.vouchers.length,
                    vouchers: result.vouchers,
                    data: {
                        vouchers: result.vouchers,
                        data: result.vouchers,
                        campaign_id: id,
                        campaign_status: result.campaign_status,
                        count: result.vouchers.length,
                    },
                }
            },
            {
                params: idParamsSchema,
                body: t.Optional(t.Any()),
                response: { 201: generateVouchersResponseSchema },
                auth: "session",
                detail: {
                    tags: ["discounts"],
                    summary: "Generate vouchers for a campaign up to its redemption limit",
                },
            } as any,
        )
        .get(
            "/v1/discounts/campaigns/:id/vouchers",
            async (context: any) => {
                const viewer = requireViewer(context)
                const id = requireUuid(context.params?.id)
                await getCampaignForOwner(id, viewer)
                const query = (context.query ?? {}) as JsonRecord
                const { limit, offset } = parseListOptions(query)
                const result = await getCampaignVouchersForOwner(id, viewer, {
                    limit,
                    offset,
                })
                return {
                    vouchers: result.vouchers,
                    data: result.vouchers,
                    total: result.total,
                    count: result.total,
                }
            },
            {
                params: idParamsSchema,
                query: queryStringsSchema,
                response: { 200: voucherListResponseSchema },
                auth: "session",
                detail: {
                    tags: ["discounts"],
                    summary: "List a campaign's vouchers",
                },
            } as any,
        )
        .get(
            "/v1/discounts/campaigns/:id/redemptions",
            async (context: any) => {
                const viewer = requireViewer(context)
                const id = requireUuid(context.params?.id)
                await getCampaignForOwner(id, viewer)
                const query = (context.query ?? {}) as JsonRecord
                const { limit, offset } = parseListOptions(query)
                const result = await getRedemptionLogsForOwner(id, viewer, {
                    limit,
                    offset,
                })
                return {
                    logs: result.logs,
                    data: result.logs,
                    total: result.total,
                    count: result.total,
                }
            },
            {
                params: idParamsSchema,
                query: queryStringsSchema,
                response: { 200: redemptionLogListResponseSchema },
                auth: "session",
                detail: {
                    tags: ["discounts"],
                    summary: "Read a campaign's redemption log",
                },
            } as any,
        )
        .get(
            "/v1/discounts/vouchers/lookup",
            async (context: any) => {
                const viewer = requireViewer(context)
                const query = (context.query ?? {}) as JsonRecord
                const rawCode = pick(query, "code")
                if (typeof rawCode !== "string" || rawCode.trim().length === 0) {
                    failValidation("code", "code is required.")
                }
                const voucher = await lookupVoucherForOwner(viewer, rawCode)
                return redeemableEnvelope(voucher)
            },
            {
                query: lookupQuerySchema,
                response: { 200: lookupVoucherResponseSchema },
                auth: "session",
                detail: {
                    tags: ["discounts"],
                    summary: "Look up a voucher by its code",
                },
            } as any,
        )
        .post(
            "/v1/discounts/vouchers/:id/redeem",
            async (context: any) => {
                const viewer = requireViewer(context)
                const id = requireUuid(context.params?.id)
                const input = parseRedemptionInput(context.body)
                const redeemed = await redeemVoucherForOwner(id, viewer, input)
                return {
                    success: true,
                    ...redeemed,
                    voucher: redeemed,
                    data: { ...redeemed, voucher: redeemed },
                }
            },
            {
                params: idParamsSchema,
                body: t.Optional(t.Any()),
                response: { 200: redeemVoucherResponseSchema },
                auth: "session",
                detail: {
                    tags: ["discounts"],
                    summary: "Redeem a customer's claimed voucher once",
                },
            } as any,
        )
        .post(
            "/v1/discounts/vouchers/:id/cancel",
            async (context: any) => {
                const viewer = requireViewer(context)
                const id = requireUuid(context.params?.id)
                const voucher = await cancelVoucherForOwner(id, viewer)
                return {
                    success: true,
                    cancelled: true,
                    ...voucher,
                    voucher,
                    data: { ...voucher, voucher },
                }
            },
            {
                params: idParamsSchema,
                body: t.Optional(t.Any()),
                response: { 200: cancelVoucherResponseSchema },
                auth: "session",
                detail: {
                    tags: ["discounts"],
                    summary: "Cancel a voucher so it can no longer be redeemed",
                },
            } as any,
        )
}
