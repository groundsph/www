import { randomInt } from "node:crypto"
import type { PoolClient } from "pg"
import { ApiError } from "../contract/errors"
import { isStaffRole, type Viewer } from "../identity/types"
import { failValidation } from "../query/validation"
import { withDiscountsTransaction } from "./repository"

export const CAMPAIGN_STATUSES = [
    "draft",
    "active",
    "paused",
    "expired",
    "archived",
] as const
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number]

export const UPDATE_CAMPAIGN_STATUSES = [
    "draft",
    "active",
    "paused",
    "archived",
] as const
export type UpdateCampaignStatus = (typeof UPDATE_CAMPAIGN_STATUSES)[number]

export const DISCOUNT_TYPES = [
    "percentage",
    "fixed_amount",
    "free_item",
] as const
export type DiscountType = (typeof DISCOUNT_TYPES)[number]

export const VOUCHER_STATUSES = [
    "available",
    "claimed",
    "redeemed",
    "expired",
    "cancelled",
] as const
export type VoucherStatus = (typeof VOUCHER_STATUSES)[number]

export interface OwnerCafe {
    id: string
    slug: string
    name: string
    thumbnail: string | null
}

export interface OwnerCampaign {
    id: string
    cafe_id: string
    name: string
    description: string | null
    discount_type: DiscountType
    discount_value: number
    free_item_name: string | null
    free_item_description: string | null
    max_redemptions: number
    current_redemptions: number
    max_per_user: number | null
    min_purchase_amount: number | null
    code_prefix: string
    start_date: string
    end_date: string
    status: CampaignStatus
    is_public: boolean
    qr_code_enabled: boolean
    terms_and_conditions: string | null
    image_url: string | null
    created_by: string
    created_at: string | null
    updated_at: string | null
    cafe_name: string
    cafe_slug: string
    cafe_thumbnail: string | null
}

export interface CampaignStats {
    total_vouchers: number
    claimed_vouchers: number
    redeemed_vouchers: number
    available_vouchers: number
    expired_vouchers: number
    cancelled_vouchers: number
}

export interface CreateCampaignValues {
    name: string
    description: string | null
    discount_type: DiscountType
    discount_value: number
    free_item_name: string | null
    free_item_description: string | null
    max_redemptions: number
    max_per_user: number
    min_purchase_amount: number | null
    code_prefix: string
    start_date: Date
    end_date: Date
    is_public: boolean
    qr_code_enabled: boolean
    terms_and_conditions: string | null
    image_url: string | null
}

export interface UpdateCampaignValues {
    name?: string
    description?: string | null
    discount_type?: DiscountType
    discount_value?: number
    free_item_name?: string | null
    free_item_description?: string | null
    max_redemptions?: number
    max_per_user?: number
    min_purchase_amount?: number | null
    code_prefix?: string
    start_date?: Date
    end_date?: Date
    status?: UpdateCampaignStatus
    is_public?: boolean
    qr_code_enabled?: boolean
    terms_and_conditions?: string | null
    image_url?: string | null
}

export interface OwnerVoucher {
    id: string
    campaign_id: string
    code: string
    user_id: string | null
    status: VoucherStatus
    claimed_at: string | null
    redeemed_at: string | null
    redeemed_by_cafe_id: string | null
    redemption_notes: string | null
    expires_at: string | null
    created_at: string | null
    updated_at: string | null
}

export interface RedeemableVoucher extends OwnerVoucher {
    campaign_name: string
    cafe_id: string
    cafe_name: string
    cafe_slug: string
    discount_type: DiscountType
    discount_value: number
    free_item_name: string | null
    description: string | null
    start_date: string
    end_date: string
    terms_and_conditions: string | null
    image_url: string | null
}

export interface RedeemedVoucher extends RedeemableVoucher {
    redemption_log_id: string
    redeemed_by: string
    redemption_method: string
    notes: string | null
}

export interface RedemptionLog {
    id: string
    voucher_id: string
    campaign_id: string
    user_id: string | null
    cafe_id: string
    redeemed_by: string
    code: string
    discount_type: DiscountType
    discount_value: number
    free_item_name: string | null
    redemption_method: string
    notes: string | null
    created_at: string
    redeemed_at: string
}

function iso(value: unknown): string | null {
    if (value === null || value === undefined) return null
    if (value instanceof Date) return value.toISOString()
    const parsed = new Date(String(value))
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}

function requiredIso(value: unknown): string {
    const result = iso(value)
    if (!result) throw new ApiError("internal_error")
    return result
}

function nullableString(value: unknown): string | null {
    return value === null || value === undefined ? null : String(value)
}

function nullableNumber(value: unknown): number | null {
    return value === null || value === undefined ? null : Number(value)
}

/**
 * The single ownership check for owner campaign and voucher operations. A
 * caller may act on a cafe when they are staff (admin or moderator) or their
 * id appears in the cafe's owner_ids. Every voucher operation resolves the
 * voucher to its campaign's cafe and calls this helper inside the same
 * transaction as the write.
 */
export async function assertCafeOwnership(
    client: PoolClient,
    cafeId: string,
    viewer: Viewer,
): Promise<void> {
    const result = await client.query<{ owner_ids: string[] | null }>(
        `SELECT owner_ids FROM cafes WHERE id = $1 LIMIT 1`,
        [cafeId],
    )
    const row = result.rows[0]
    if (!row) throw new ApiError("not_found")
    if (isStaffRole(viewer.role)) return
    const owners = Array.isArray(row.owner_ids) ? row.owner_ids : []
    if (!owners.includes(viewer.id)) {
        throw new ApiError("forbidden", {
            message: "You do not own this cafe.",
        })
    }
}

function mapCampaign(row: Record<string, unknown>): OwnerCampaign {
    return {
        id: String(row.id),
        cafe_id: String(row.cafe_id),
        name: String(row.name),
        description: nullableString(row.description),
        discount_type: String(row.discount_type) as DiscountType,
        discount_value: Number(row.discount_value),
        free_item_name: nullableString(row.free_item_name),
        free_item_description: nullableString(row.free_item_description),
        max_redemptions: Number(row.max_redemptions),
        current_redemptions: Number(row.current_redemptions ?? 0),
        max_per_user: nullableNumber(row.max_per_user),
        min_purchase_amount: nullableNumber(row.min_purchase_amount),
        code_prefix: String(row.code_prefix ?? "GROUNDS"),
        start_date: requiredIso(row.start_date),
        end_date: requiredIso(row.end_date),
        status: String(row.status ?? "draft") as CampaignStatus,
        is_public: row.is_public === null || row.is_public === undefined ? true : Boolean(row.is_public),
        qr_code_enabled:
            row.qr_code_enabled === null || row.qr_code_enabled === undefined
                ? true
                : Boolean(row.qr_code_enabled),
        terms_and_conditions: nullableString(row.terms_and_conditions),
        image_url: nullableString(row.image_url),
        created_by: String(row.created_by),
        created_at: iso(row.created_at),
        updated_at: iso(row.updated_at),
        cafe_name: String(row.cafe_name),
        cafe_slug: String(row.cafe_slug),
        cafe_thumbnail: nullableString(row.cafe_thumbnail),
    }
}

const OWNER_CAMPAIGN_SELECT = `
    SELECT
        c.id,
        c.cafe_id,
        c.name,
        c.description,
        c.discount_type,
        c.discount_value,
        c.free_item_name,
        c.free_item_description,
        c.max_redemptions,
        c.current_redemptions,
        c.max_per_user,
        c.min_purchase_amount,
        c.code_prefix,
        c.start_date,
        c.end_date,
        c.status,
        c.is_public,
        c.qr_code_enabled,
        c.terms_and_conditions,
        c.image_url,
        c.created_by,
        c.created_at,
        c.updated_at,
        cafes.name AS cafe_name,
        cafes.slug AS cafe_slug,
        cafes.thumbnail AS cafe_thumbnail
    FROM discount_campaigns c
    INNER JOIN cafes ON cafes.id = c.cafe_id
`

async function selectCampaignById(
    client: PoolClient,
    campaignId: string,
): Promise<OwnerCampaign | null> {
    const result = await client.query<Record<string, unknown>>(
        `${OWNER_CAMPAIGN_SELECT} WHERE c.id = $1 LIMIT 1`,
        [campaignId],
    )
    const row = result.rows[0]
    return row ? mapCampaign(row) : null
}

async function selectCampaignForUpdate(
    client: PoolClient,
    campaignId: string,
): Promise<Record<string, unknown> | null> {
    const result = await client.query<Record<string, unknown>>(
        `SELECT * FROM discount_campaigns WHERE id = $1 FOR UPDATE`,
        [campaignId],
    )
    return result.rows[0] ?? null
}

export async function getCafeForOwner(
    slug: string,
    viewer: Viewer,
): Promise<OwnerCafe> {
    return withDiscountsTransaction(async (client) => {
        const result = await client.query<Record<string, unknown>>(
            `SELECT id, slug, name, thumbnail FROM cafes WHERE slug = $1 LIMIT 1`,
            [slug],
        )
        const row = result.rows[0]
        if (!row) throw new ApiError("not_found")
        const cafeId = String(row.id)
        await assertCafeOwnership(client, cafeId, viewer)
        return {
            id: cafeId,
            slug: String(row.slug),
            name: String(row.name),
            thumbnail: nullableString(row.thumbnail),
        }
    })
}

export async function getCampaignsForOwner(
    slug: string,
    viewer: Viewer,
    filters: { status?: CampaignStatus; search?: string } = {},
): Promise<{ campaigns: OwnerCampaign[]; stats: CampaignStats }> {
    return withDiscountsTransaction(async (client) => {
        const cafeResult = await client.query<{ id: string }>(
            `SELECT id FROM cafes WHERE slug = $1 LIMIT 1`,
            [slug],
        )
        const cafe = cafeResult.rows[0]
        if (!cafe) throw new ApiError("not_found")
        await assertCafeOwnership(client, cafe.id, viewer)

        const conditions = ["c.cafe_id = $1"]
        const params: unknown[] = [cafe.id]
        if (filters.status) {
            params.push(filters.status)
            conditions.push(`c.status = $${params.length}`)
        }
        if (filters.search && filters.search.trim().length > 0) {
            params.push(`%${filters.search.trim()}%`)
            conditions.push(
                `(c.name ILIKE $${params.length} OR COALESCE(c.description, '') ILIKE $${params.length})`,
            )
        }

        const campaignsResult = await client.query<Record<string, unknown>>(
            `${OWNER_CAMPAIGN_SELECT}
             WHERE ${conditions.join(" AND ")}
             ORDER BY c.created_at DESC, c.id DESC`,
            params,
        )
        const campaigns = campaignsResult.rows.map(mapCampaign)

        const stats: CampaignStats = {
            total_vouchers: 0,
            claimed_vouchers: 0,
            redeemed_vouchers: 0,
            available_vouchers: 0,
            expired_vouchers: 0,
            cancelled_vouchers: 0,
        }
        if (campaigns.length > 0) {
            const statsResult = await client.query<Record<string, unknown>>(
                `SELECT
                    count(*)::int AS total,
                    count(*) FILTER (WHERE status = 'claimed')::int AS claimed,
                    count(*) FILTER (WHERE status = 'redeemed')::int AS redeemed,
                    count(*) FILTER (WHERE status = 'available')::int AS available,
                    count(*) FILTER (WHERE status = 'expired')::int AS expired,
                    count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled
                 FROM discount_vouchers
                 WHERE campaign_id = ANY($1::uuid[])`,
                [campaigns.map((campaign) => campaign.id)],
            )
            const row = statsResult.rows[0] ?? {}
            stats.total_vouchers = Number(row.total ?? 0)
            stats.claimed_vouchers = Number(row.claimed ?? 0)
            stats.redeemed_vouchers = Number(row.redeemed ?? 0)
            stats.available_vouchers = Number(row.available ?? 0)
            stats.expired_vouchers = Number(row.expired ?? 0)
            stats.cancelled_vouchers = Number(row.cancelled ?? 0)
        }

        return { campaigns, stats }
    })
}

export async function getCampaignForOwner(
    campaignId: string,
    viewer: Viewer,
): Promise<OwnerCampaign> {
    return withDiscountsTransaction(async (client) => {
        const campaign = await selectCampaignById(client, campaignId)
        if (!campaign) throw new ApiError("not_found")
        await assertCafeOwnership(client, campaign.cafe_id, viewer)
        return campaign
    })
}

export async function createCampaignForOwner(
    slug: string,
    viewer: Viewer,
    input: CreateCampaignValues,
): Promise<OwnerCampaign> {
    return withDiscountsTransaction(async (client) => {
        const cafeResult = await client.query<{ id: string }>(
            `SELECT id FROM cafes WHERE slug = $1 LIMIT 1`,
            [slug],
        )
        const cafe = cafeResult.rows[0]
        if (!cafe) throw new ApiError("not_found")
        await assertCafeOwnership(client, cafe.id, viewer)

        const inserted = await client.query<{ id: string }>(
            `INSERT INTO discount_campaigns
                (cafe_id, name, description, discount_type, discount_value,
                 free_item_name, free_item_description, max_redemptions,
                 max_per_user, min_purchase_amount, code_prefix, start_date,
                 end_date, status, is_public, qr_code_enabled,
                 terms_and_conditions, image_url, created_by)
             VALUES
                ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
                 'draft', $14, $15, $16, $17, $18)
             RETURNING id`,
            [
                cafe.id,
                input.name,
                input.description,
                input.discount_type,
                input.discount_value,
                input.free_item_name,
                input.free_item_description,
                input.max_redemptions,
                input.max_per_user,
                input.min_purchase_amount,
                input.code_prefix,
                input.start_date,
                input.end_date,
                input.is_public,
                input.qr_code_enabled,
                input.terms_and_conditions,
                input.image_url,
                viewer.id,
            ],
        )
        const campaignId = inserted.rows[0]?.id
        if (!campaignId) throw new ApiError("internal_error")
        const campaign = await selectCampaignById(client, campaignId)
        if (!campaign) throw new ApiError("internal_error")
        return campaign
    })
}

export async function updateCampaignForOwner(
    campaignId: string,
    viewer: Viewer,
    updates: UpdateCampaignValues,
): Promise<OwnerCampaign> {
    return withDiscountsTransaction(async (client) => {
        const existing = await selectCampaignForUpdate(client, campaignId)
        if (!existing) throw new ApiError("not_found")
        await assertCafeOwnership(client, String(existing.cafe_id), viewer)

        const assignments: string[] = []
        const params: unknown[] = []
        const set = (column: string, value: unknown) => {
            params.push(value)
            assignments.push(`${column} = $${params.length}`)
        }

        if (updates.name !== undefined) set("name", updates.name)
        if (updates.description !== undefined) set("description", updates.description)
        if (updates.discount_type !== undefined) set("discount_type", updates.discount_type)
        if (updates.discount_value !== undefined) set("discount_value", updates.discount_value)
        if (updates.free_item_name !== undefined) set("free_item_name", updates.free_item_name)
        if (updates.free_item_description !== undefined) {
            set("free_item_description", updates.free_item_description)
        }
        if (updates.max_redemptions !== undefined) set("max_redemptions", updates.max_redemptions)
        if (updates.max_per_user !== undefined) set("max_per_user", updates.max_per_user)
        if (updates.min_purchase_amount !== undefined) {
            set("min_purchase_amount", updates.min_purchase_amount)
        }
        if (updates.code_prefix !== undefined) set("code_prefix", updates.code_prefix)
        if (updates.start_date !== undefined) set("start_date", updates.start_date)
        if (updates.end_date !== undefined) set("end_date", updates.end_date)
        if (updates.status !== undefined) set("status", updates.status)
        if (updates.is_public !== undefined) set("is_public", updates.is_public)
        if (updates.qr_code_enabled !== undefined) set("qr_code_enabled", updates.qr_code_enabled)
        if (updates.terms_and_conditions !== undefined) {
            set("terms_and_conditions", updates.terms_and_conditions)
        }
        if (updates.image_url !== undefined) set("image_url", updates.image_url)

        if (assignments.length > 0) {
            params.push(campaignId)
            await client.query(
                `UPDATE discount_campaigns
                    SET ${assignments.join(", ")}, updated_at = now()
                  WHERE id = $${params.length}`,
                params,
            )
        }

        const campaign = await selectCampaignById(client, campaignId)
        if (!campaign) throw new ApiError("internal_error")
        return campaign
    })
}

export async function deleteCampaignForOwner(
    campaignId: string,
    viewer: Viewer,
): Promise<OwnerCampaign> {
    return withDiscountsTransaction(async (client) => {
        const existing = await selectCampaignForUpdate(client, campaignId)
        if (!existing) throw new ApiError("not_found")
        await assertCafeOwnership(client, String(existing.cafe_id), viewer)

        await client.query(
            `UPDATE discount_vouchers
                SET status = 'cancelled', updated_at = now()
              WHERE campaign_id = $1 AND status = 'available'`,
            [campaignId],
        )
        await client.query(
            `UPDATE discount_campaigns
                SET status = 'archived', updated_at = now()
              WHERE id = $1`,
            [campaignId],
        )
        const campaign = await selectCampaignById(client, campaignId)
        if (!campaign) throw new ApiError("internal_error")
        return campaign
    })
}

const CODE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"

function randomSegment(length: number): string {
    let segment = ""
    for (let index = 0; index < length; index += 1) {
        segment += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]
    }
    return segment
}

function generateVoucherCode(prefix: string): string {
    const normalized = prefix.trim() || "GROUNDS"
    return `${normalized}-${randomSegment(4)}-${randomSegment(4)}`
}

function mapVoucher(row: Record<string, unknown>, campaignId: string): OwnerVoucher {
    return {
        id: String(row.id),
        campaign_id: String(row.campaign_id ?? campaignId),
        code: String(row.code),
        user_id: nullableString(row.user_id),
        status: String(row.status ?? "available") as VoucherStatus,
        claimed_at: iso(row.claimed_at),
        redeemed_at: iso(row.redeemed_at),
        redeemed_by_cafe_id: nullableString(row.redeemed_by_cafe_id),
        redemption_notes: nullableString(row.redemption_notes),
        expires_at: iso(row.expires_at),
        created_at: iso(row.created_at),
        updated_at: iso(row.updated_at),
    }
}

export async function generateVouchersForOwner(
    campaignId: string,
    viewer: Viewer,
    count: number,
): Promise<{ vouchers: OwnerVoucher[]; campaign_status: CampaignStatus }> {
    return withDiscountsTransaction(async (client) => {
        const existing = await selectCampaignForUpdate(client, campaignId)
        if (!existing) throw new ApiError("not_found")
        await assertCafeOwnership(client, String(existing.cafe_id), viewer)

        const countResult = await client.query<{ count: number }>(
            `SELECT count(*)::int AS count
               FROM discount_vouchers
              WHERE campaign_id = $1`,
            [campaignId],
        )
        const existingCount = Number(countResult.rows[0]?.count ?? 0)
        const maxRedemptions = Number(existing.max_redemptions)
        if (existingCount + count > maxRedemptions) {
            const remaining = Math.max(0, maxRedemptions - existingCount)
            failValidation(
                "count",
                `Can only generate ${remaining} more vouchers (max: ${maxRedemptions})`,
            )
        }

        const prefix = String(existing.code_prefix ?? "GROUNDS")
        const expiresAt = existing.end_date
        const vouchers: OwnerVoucher[] = []
        const seen = new Set<string>()
        let attempts = 0
        const maxAttempts = Math.max(50, count * 20)
        while (vouchers.length < count && attempts < maxAttempts) {
            attempts += 1
            const code = generateVoucherCode(prefix)
            if (seen.has(code)) continue
            seen.add(code)
            const inserted = await client.query<Record<string, unknown>>(
                `INSERT INTO discount_vouchers
                    (campaign_id, code, status, expires_at)
                 VALUES ($1, $2, 'available', $3)
                 ON CONFLICT (code) DO NOTHING
                 RETURNING id, campaign_id, code, user_id, status, claimed_at,
                           redeemed_at, redeemed_by_cafe_id, redemption_notes,
                           expires_at, created_at, updated_at`,
                [campaignId, code, expiresAt],
            )
            const row = inserted.rows[0]
            if (row) vouchers.push(mapVoucher(row, campaignId))
        }
        if (vouchers.length < count) throw new ApiError("internal_error")

        let campaignStatus = String(existing.status ?? "draft") as CampaignStatus
        if (campaignStatus === "draft") {
            await client.query(
                `UPDATE discount_campaigns
                    SET status = 'active', updated_at = now()
                  WHERE id = $1`,
                [campaignId],
            )
            campaignStatus = "active"
        }

        return { vouchers, campaign_status: campaignStatus }
    })
}

export async function getCampaignVouchersForOwner(
    campaignId: string,
    viewer: Viewer,
    options: { limit?: number; offset?: number } = {},
): Promise<{ vouchers: OwnerVoucher[]; total: number }> {
    return withDiscountsTransaction(async (client) => {
        const campaign = await selectCampaignById(client, campaignId)
        if (!campaign) throw new ApiError("not_found")
        await assertCafeOwnership(client, campaign.cafe_id, viewer)

        const limit = options.limit ?? 100
        const offset = options.offset ?? 0
        const rows = await client.query<Record<string, unknown>>(
            `SELECT id, campaign_id, code, user_id, status, claimed_at,
                    redeemed_at, redeemed_by_cafe_id, redemption_notes,
                    expires_at, created_at, updated_at
               FROM discount_vouchers
              WHERE campaign_id = $1
              ORDER BY created_at DESC, id DESC
              LIMIT $2 OFFSET $3`,
            [campaignId, limit, offset],
        )
        const count = await client.query<{ count: number }>(
            `SELECT count(*)::int AS count FROM discount_vouchers WHERE campaign_id = $1`,
            [campaignId],
        )
        return {
            vouchers: rows.rows.map((row) => mapVoucher(row, campaignId)),
            total: Number(count.rows[0]?.count ?? 0),
        }
    })
}

function mapRedeemableVoucher(row: Record<string, unknown>): RedeemableVoucher {
    return {
        id: String(row.id),
        campaign_id: String(row.campaign_id),
        code: String(row.code),
        user_id: nullableString(row.user_id),
        status: String(row.status ?? "available") as VoucherStatus,
        claimed_at: iso(row.claimed_at),
        redeemed_at: iso(row.redeemed_at),
        redeemed_by_cafe_id: nullableString(row.redeemed_by_cafe_id),
        redemption_notes: nullableString(row.redemption_notes),
        expires_at: iso(row.expires_at),
        created_at: iso(row.created_at),
        updated_at: iso(row.updated_at),
        campaign_name: String(row.campaign_name),
        cafe_id: String(row.cafe_id),
        cafe_name: String(row.cafe_name),
        cafe_slug: String(row.cafe_slug),
        discount_type: String(row.discount_type) as DiscountType,
        discount_value: Number(row.discount_value),
        free_item_name: nullableString(row.free_item_name),
        description: nullableString(row.campaign_description),
        start_date: requiredIso(row.start_date),
        end_date: requiredIso(row.end_date),
        terms_and_conditions: nullableString(row.terms_and_conditions),
        image_url: nullableString(row.image_url),
    }
}

const REDEEMABLE_VOUCHER_SELECT = `
    SELECT
        v.id,
        v.campaign_id,
        v.code,
        v.user_id,
        v.status,
        v.claimed_at,
        v.redeemed_at,
        v.redeemed_by_cafe_id,
        v.redemption_notes,
        v.expires_at,
        v.created_at,
        v.updated_at,
        c.name AS campaign_name,
        c.description AS campaign_description,
        c.cafe_id,
        c.discount_type,
        c.discount_value,
        c.free_item_name,
        c.start_date,
        c.end_date,
        c.terms_and_conditions,
        c.image_url,
        cafes.name AS cafe_name,
        cafes.slug AS cafe_slug
    FROM discount_vouchers v
    INNER JOIN discount_campaigns c ON c.id = v.campaign_id
    INNER JOIN cafes ON cafes.id = c.cafe_id
`

export async function lookupVoucherForOwner(
    viewer: Viewer,
    rawCode: string,
): Promise<RedeemableVoucher> {
    const code = rawCode.trim().toUpperCase()
    return withDiscountsTransaction(async (client) => {
        const result = await client.query<Record<string, unknown>>(
            `${REDEEMABLE_VOUCHER_SELECT}
             WHERE v.code = $1
             LIMIT 1`,
            [code],
        )
        const row = result.rows[0]
        if (!row) throw new ApiError("not_found")
        await assertCafeOwnership(client, String(row.cafe_id), viewer)
        return mapRedeemableVoucher(row)
    })
}

export async function redeemVoucherForOwner(
    voucherId: string,
    viewer: Viewer,
    input: { redemptionMethod: string; notes: string | null },
): Promise<RedeemedVoucher> {
    return withDiscountsTransaction(async (client) => {
        const lookup = await client.query<Record<string, unknown>>(
            `${REDEEMABLE_VOUCHER_SELECT}
             WHERE v.id = $1
             LIMIT 1
             FOR UPDATE OF v`,
            [voucherId],
        )
        const row = lookup.rows[0]
        if (!row) throw new ApiError("not_found")
        const cafeId = String(row.cafe_id)
        await assertCafeOwnership(client, cafeId, viewer)

        const status = String(row.status)
        if (status !== "claimed") {
            if (status === "redeemed") {
                throw new ApiError("conflict", {
                    message: "Voucher has already been redeemed.",
                })
            }
            if (status === "cancelled") {
                throw new ApiError("conflict", {
                    message: "Voucher has been cancelled.",
                })
            }
            throw new ApiError("conflict", {
                message: `Voucher is ${status}, cannot be redeemed.`,
            })
        }

        const campaignEnd = new Date(String(row.end_date))
        if (!Number.isNaN(campaignEnd.getTime()) && Date.now() > campaignEnd.getTime()) {
            throw new ApiError("conflict", {
                message: "Campaign has expired.",
            })
        }

        const updatedVoucher = await client.query<Record<string, unknown>>(
            `UPDATE discount_vouchers
                SET status = 'redeemed',
                    redeemed_at = now(),
                    redeemed_by_cafe_id = $2,
                    redemption_notes = $3,
                    updated_at = now()
              WHERE id = $1 AND status = 'claimed'
              RETURNING id, campaign_id, code, user_id, status, claimed_at,
                        redeemed_at, redeemed_by_cafe_id, redemption_notes,
                        expires_at, created_at, updated_at`,
            [voucherId, cafeId, input.notes],
        )
        const redeemedRow = updatedVoucher.rows[0]
        if (!redeemedRow) {
            throw new ApiError("conflict", {
                message: "Voucher has already been redeemed.",
            })
        }

        const logResult = await client.query<Record<string, unknown>>(
            `INSERT INTO voucher_redemption_logs
                (voucher_id, campaign_id, user_id, cafe_id, redeemed_by, code,
                 discount_type, discount_value, free_item_name,
                 redemption_method, notes)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
             RETURNING id, created_at`,
            [
                voucherId,
                String(row.campaign_id),
                row.user_id === null || row.user_id === undefined ? null : String(row.user_id),
                cafeId,
                viewer.id,
                String(row.code),
                String(row.discount_type),
                Number(row.discount_value),
                row.free_item_name === null || row.free_item_name === undefined
                    ? null
                    : String(row.free_item_name),
                input.redemptionMethod,
                input.notes,
            ],
        )
        const logRow = logResult.rows[0]
        if (!logRow) throw new ApiError("internal_error")

        const merged = {
            ...row,
            ...redeemedRow,
            campaign_name: row.campaign_name,
            cafe_id: row.cafe_id,
            cafe_name: row.cafe_name,
            cafe_slug: row.cafe_slug,
            discount_type: row.discount_type,
            discount_value: row.discount_value,
            free_item_name: row.free_item_name,
            campaign_description: row.campaign_description,
            start_date: row.start_date,
            end_date: row.end_date,
            terms_and_conditions: row.terms_and_conditions,
            image_url: row.image_url,
        }
        return {
            ...mapRedeemableVoucher(merged),
            status: "redeemed",
            redeemed_at: iso(redeemedRow.redeemed_at),
            redeemed_by_cafe_id: nullableString(redeemedRow.redeemed_by_cafe_id),
            redemption_notes: nullableString(redeemedRow.redemption_notes),
            redemption_log_id: String(logRow.id),
            redeemed_by: viewer.id,
            redemption_method: input.redemptionMethod,
            notes: input.notes,
        }
    })
}

export async function cancelVoucherForOwner(
    voucherId: string,
    viewer: Viewer,
): Promise<OwnerVoucher & { campaign_name: string; cafe_id: string }> {
    return withDiscountsTransaction(async (client) => {
        const lookup = await client.query<Record<string, unknown>>(
            `SELECT v.id, v.campaign_id, v.code, v.user_id, v.status,
                    v.claimed_at, v.redeemed_at, v.redeemed_by_cafe_id,
                    v.redemption_notes, v.expires_at, v.created_at,
                    v.updated_at, c.cafe_id, c.name AS campaign_name
               FROM discount_vouchers v
               INNER JOIN discount_campaigns c ON c.id = v.campaign_id
              WHERE v.id = $1
              LIMIT 1
              FOR UPDATE OF v`,
            [voucherId],
        )
        const row = lookup.rows[0]
        if (!row) throw new ApiError("not_found")
        await assertCafeOwnership(client, String(row.cafe_id), viewer)

        const status = String(row.status)
        if (status === "redeemed") {
            throw new ApiError("conflict", {
                message: "Cannot cancel a redeemed voucher.",
            })
        }
        if (status !== "cancelled") {
            const updated = await client.query<Record<string, unknown>>(
                `UPDATE discount_vouchers
                    SET status = 'cancelled', updated_at = now()
                  WHERE id = $1
                  RETURNING id, campaign_id, code, user_id, status, claimed_at,
                            redeemed_at, redeemed_by_cafe_id, redemption_notes,
                            expires_at, created_at, updated_at`,
                [voucherId],
            )
            if (updated.rows[0]) Object.assign(row, updated.rows[0])
        }
        return {
            ...mapVoucher(row, String(row.campaign_id)),
            status: "cancelled",
            campaign_name: String(row.campaign_name),
            cafe_id: String(row.cafe_id),
        }
    })
}

export async function getRedemptionLogsForOwner(
    campaignId: string,
    viewer: Viewer,
    options: { limit?: number; offset?: number } = {},
): Promise<{ logs: RedemptionLog[]; total: number }> {
    return withDiscountsTransaction(async (client) => {
        const campaign = await selectCampaignById(client, campaignId)
        if (!campaign) throw new ApiError("not_found")
        await assertCafeOwnership(client, campaign.cafe_id, viewer)

        const limit = options.limit ?? 100
        const offset = options.offset ?? 0
        const rows = await client.query<Record<string, unknown>>(
            `SELECT id, voucher_id, campaign_id, user_id, cafe_id, redeemed_by,
                    code, discount_type, discount_value, free_item_name,
                    redemption_method, notes, created_at
               FROM voucher_redemption_logs
              WHERE campaign_id = $1
              ORDER BY created_at DESC, id DESC
              LIMIT $2 OFFSET $3`,
            [campaignId, limit, offset],
        )
        const count = await client.query<{ count: number }>(
            `SELECT count(*)::int AS count
               FROM voucher_redemption_logs
              WHERE campaign_id = $1`,
            [campaignId],
        )
        return {
            logs: rows.rows.map((row) => {
                const createdAt = requiredIso(row.created_at)
                return {
                    id: String(row.id),
                    voucher_id: String(row.voucher_id),
                    campaign_id: String(row.campaign_id),
                    user_id: nullableString(row.user_id),
                    cafe_id: String(row.cafe_id),
                    redeemed_by: String(row.redeemed_by),
                    code: String(row.code),
                    discount_type: String(row.discount_type) as DiscountType,
                    discount_value: Number(row.discount_value),
                    free_item_name: nullableString(row.free_item_name),
                    redemption_method: String(row.redemption_method),
                    notes: nullableString(row.notes),
                    created_at: createdAt,
                    redeemed_at: createdAt,
                }
            }),
            total: Number(count.rows[0]?.count ?? 0),
        }
    })
}
