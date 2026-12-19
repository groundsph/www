import { Pool, type PoolClient } from "pg"

export type DiscountType = "percentage" | "fixed_amount" | "free_item"

/**
 * The campaign fields a visitor may see. Owner-only configuration and
 * analytics (created_by, code_prefix, qr_code_enabled, max_redemptions,
 * current_redemptions, is_public, status, created_at, updated_at) are
 * deliberately absent from this projection.
 */
export interface PublicCampaign {
    id: string
    cafe_id: string
    cafe_name: string
    cafe_slug: string
    name: string
    description: string | null
    discount_type: DiscountType
    discount_value: number
    free_item_name: string | null
    free_item_description: string | null
    max_per_user: number | null
    min_purchase_amount: number | null
    start_date: string
    end_date: string
    terms_and_conditions: string | null
    image_url: string | null
}

let pool: Pool | null = null

function getPool(): Pool {
    if (!pool) {
        const connectionString = process.env.DATABASE_URL
        if (!connectionString) {
            throw new Error("DATABASE_URL is required for discounts")
        }
        pool = new Pool({
            connectionString,
            allowExitOnIdle: true,
            idleTimeoutMillis: 10_000,
        })
    }
    return pool
}

const PUBLIC_CAMPAIGN_SELECT = `
    SELECT
        c.id,
        c.cafe_id,
        cafes.name AS cafe_name,
        cafes.slug AS cafe_slug,
        c.name,
        c.description,
        c.discount_type,
        c.discount_value,
        c.free_item_name,
        c.free_item_description,
        c.max_per_user,
        c.min_purchase_amount,
        c.start_date,
        c.end_date,
        c.terms_and_conditions,
        c.image_url
    FROM discount_campaigns c
    INNER JOIN cafes ON cafes.id = c.cafe_id
`

function publicCafePredicate(): string {
    // Mirrors ADR 0002: a test cafe is hidden unless this is a development build.
    const testCafe = process.env.NODE_ENV === "development"
        ? ""
        : "AND cafes.is_test = false"
    return `
        cafes.is_published = true
        AND cafes.is_active = true
        ${testCafe}
    `
}

function publicCampaignPredicate(): string {
    return `
        c.is_public = true
        AND c.status = 'active'
        AND c.start_date < now()
        AND c.end_date > now()
        AND ${publicCafePredicate()}
    `
}

function iso(value: unknown): string {
    if (value instanceof Date) return value.toISOString()
    return new Date(String(value)).toISOString()
}

function mapPublicCampaign(row: Record<string, unknown>): PublicCampaign {
    return {
        id: String(row.id),
        cafe_id: String(row.cafe_id),
        cafe_name: String(row.cafe_name),
        cafe_slug: String(row.cafe_slug),
        name: String(row.name),
        description: row.description === null ? null : String(row.description),
        discount_type: String(row.discount_type) as DiscountType,
        discount_value: Number(row.discount_value),
        free_item_name:
            row.free_item_name === null ? null : String(row.free_item_name),
        free_item_description:
            row.free_item_description === null
                ? null
                : String(row.free_item_description),
        max_per_user:
            row.max_per_user === null || row.max_per_user === undefined
                ? null
                : Number(row.max_per_user),
        min_purchase_amount:
            row.min_purchase_amount === null ||
            row.min_purchase_amount === undefined
                ? null
                : Number(row.min_purchase_amount),
        start_date: iso(row.start_date),
        end_date: iso(row.end_date),
        terms_and_conditions:
            row.terms_and_conditions === null
                ? null
                : String(row.terms_and_conditions),
        image_url: row.image_url === null ? null : String(row.image_url),
    }
}

export async function listPublicCampaigns(cafe?: string): Promise<PublicCampaign[]> {
    const result = cafe
        ? await getPool().query(
              `${PUBLIC_CAMPAIGN_SELECT}
               WHERE ${publicCampaignPredicate()}
                 AND (c.cafe_id::text = $1 OR cafes.slug = $1)
               ORDER BY c.created_at DESC, c.id DESC`,
              [cafe],
          )
        : await getPool().query(
              `${PUBLIC_CAMPAIGN_SELECT}
               WHERE ${publicCampaignPredicate()}
               ORDER BY c.created_at DESC, c.id DESC`,
          )
    return result.rows.map((row) => mapPublicCampaign(row))
}

export async function getPublicCampaign(
    campaignId: string,
): Promise<PublicCampaign | null> {
    const result = await getPool().query(
        `${PUBLIC_CAMPAIGN_SELECT}
         WHERE c.id = $1 AND ${publicCampaignPredicate()}
         LIMIT 1`,
        [campaignId],
    )
    return result.rows[0] ? mapPublicCampaign(result.rows[0]) : null
}

export interface ClaimedVoucher {
    id: string
    code: string
    campaign_id: string
    campaign_name: string
    cafe_id: string
    cafe_name: string
    status: "claimed"
    claimed_at: string
    expires_at: string | null
}

export interface ClaimResponse {
    voucher: ClaimedVoucher
}

export type ClaimFailureReason =
    | "campaign_not_found"
    | "campaign_inactive"
    | "claim_limit_reached"
    | "no_vouchers_available"
    | "voucher_not_found"

export type ClaimResult =
    | { ok: true; body: ClaimResponse; replayed: boolean }
    | { ok: false; reason: ClaimFailureReason }

interface CampaignForClaim {
    id: string
    cafeId: string
    campaignName: string
    cafeName: string
    status: string
    startDate: Date
    endDate: Date
    maxRedemptions: number
    maxPerUser: number | null
    dbNow: Date
}

export async function withDiscountsTransaction<T>(
    fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
    const client = await getPool().connect()
    try {
        await client.query("BEGIN")
        const result = await fn(client)
        await client.query("COMMIT")
        return result
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {})
        throw error
    } finally {
        client.release()
    }
}

function toIso(value: unknown): string {
    return value instanceof Date
        ? value.toISOString()
        : new Date(String(value)).toISOString()
}

async function lockIdempotencyKey(
    client: PoolClient,
    userId: string,
    operation: string,
    idempotencyKey: string | null,
): Promise<ClaimResponse | null> {
    if (!idempotencyKey) return null
    await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
        [`discounts:${userId}:${operation}:${idempotencyKey}`],
    )
    const existing = await client.query<{ response_body: unknown }>(
        `SELECT response_body
           FROM discount_claim_idempotency_keys
          WHERE user_id = $1 AND operation = $2 AND idempotency_key = $3
          LIMIT 1`,
        [userId, operation, idempotencyKey],
    )
    const row = existing.rows[0]
    if (!row) return null
    const body = row.response_body
    return (typeof body === "string"
        ? JSON.parse(body)
        : body) as ClaimResponse
}

async function storeIdempotencyResponse(
    client: PoolClient,
    userId: string,
    operation: string,
    idempotencyKey: string | null,
    body: ClaimResponse,
): Promise<void> {
    if (!idempotencyKey) return
    await client.query(
        `INSERT INTO discount_claim_idempotency_keys
            (user_id, operation, idempotency_key, response_status, response_body)
         VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [userId, operation, idempotencyKey, 200, JSON.stringify(body)],
    )
}

async function lockCampaignForClaim(
    client: PoolClient,
    campaignId: string,
): Promise<CampaignForClaim | null> {
    const result = await client.query<Record<string, unknown>>(
        `SELECT
            c.id,
            c.cafe_id,
            c.name AS campaign_name,
            cafes.name AS cafe_name,
            c.status,
            c.start_date,
            c.end_date,
            c.max_redemptions,
            c.max_per_user,
            now() AS db_now
         FROM discount_campaigns c
         INNER JOIN cafes ON cafes.id = c.cafe_id
         WHERE c.id = $1
           AND ${publicCafePredicate()}
         FOR UPDATE OF c`,
        [campaignId],
    )
    const row = result.rows[0]
    if (!row) return null
    return {
        id: String(row.id),
        cafeId: String(row.cafe_id),
        campaignName: String(row.campaign_name),
        cafeName: String(row.cafe_name),
        status: String(row.status),
        startDate: new Date(row.start_date as string | Date),
        endDate: new Date(row.end_date as string | Date),
        maxRedemptions: Number(row.max_redemptions),
        maxPerUser:
            row.max_per_user === null || row.max_per_user === undefined
                ? null
                : Number(row.max_per_user),
        dbNow: new Date(row.db_now as string | Date),
    }
}

function campaignIsClaimable(campaign: CampaignForClaim): boolean {
    return (
        campaign.status === "active" &&
        campaign.dbNow >= campaign.startDate &&
        campaign.dbNow <= campaign.endDate
    )
}

async function campaignReachedMaxRedemptions(
    client: PoolClient,
    campaign: CampaignForClaim,
): Promise<boolean> {
    const result = await client.query<{ count: number }>(
        `SELECT count(*)::int AS count
           FROM discount_vouchers
          WHERE campaign_id = $1
            AND status IN ('claimed', 'redeemed')`,
        [campaign.id],
    )
    return (result.rows[0]?.count ?? 0) >= campaign.maxRedemptions
}

async function userReachedClaimLimit(
    client: PoolClient,
    campaign: CampaignForClaim,
    userId: string,
): Promise<boolean> {
    if (!campaign.maxPerUser) return false
    const result = await client.query<{ count: number }>(
        `SELECT count(*)::int AS count
           FROM discount_vouchers
          WHERE campaign_id = $1
            AND user_id = $2
            AND status IN ('claimed', 'available')`,
        [campaign.id, userId],
    )
    return (result.rows[0]?.count ?? 0) >= campaign.maxPerUser
}

function buildClaimResponse(input: {
    voucherId: string
    code: string
    campaign: CampaignForClaim
    claimedAt: unknown
    expiresAt: unknown
}): ClaimResponse {
    return {
        voucher: {
            id: input.voucherId,
            code: input.code,
            campaign_id: input.campaign.id,
            campaign_name: input.campaign.campaignName,
            cafe_id: input.campaign.cafeId,
            cafe_name: input.campaign.cafeName,
            status: "claimed",
            claimed_at: toIso(input.claimedAt),
            expires_at:
                input.expiresAt === null || input.expiresAt === undefined
                    ? null
                    : toIso(input.expiresAt),
        },
    }
}

export async function claimVoucherFromCampaign(input: {
    userId: string
    campaignId: string
    idempotencyKey: string | null
}): Promise<ClaimResult> {
    const operation = `claim_campaign:${input.campaignId}`
    return withDiscountsTransaction(async (client) => {
        const replay = await lockIdempotencyKey(
            client,
            input.userId,
            operation,
            input.idempotencyKey,
        )
        if (replay) return { ok: true, body: replay, replayed: true }

        const campaign = await lockCampaignForClaim(client, input.campaignId)
        if (!campaign) return { ok: false, reason: "campaign_not_found" }
        if (!campaignIsClaimable(campaign)) {
            return { ok: false, reason: "campaign_inactive" }
        }
        if (await campaignReachedMaxRedemptions(client, campaign)) {
            return { ok: false, reason: "claim_limit_reached" }
        }
        if (await userReachedClaimLimit(client, campaign, input.userId)) {
            return { ok: false, reason: "claim_limit_reached" }
        }

        const voucherResult = await client.query<Record<string, unknown>>(
            `SELECT id, code, expires_at
               FROM discount_vouchers
              WHERE campaign_id = $1 AND status = 'available'
              ORDER BY created_at ASC NULLS FIRST, id ASC
              LIMIT 1
              FOR UPDATE`,
            [campaign.id],
        )
        const voucher = voucherResult.rows[0]
        if (!voucher) return { ok: false, reason: "no_vouchers_available" }

        const updated = await client.query<Record<string, unknown>>(
            `UPDATE discount_vouchers
                SET user_id = $2,
                    status = 'claimed',
                    claimed_at = $3,
                    updated_at = $3
              WHERE id = $1 AND status = 'available'
              RETURNING id, code, claimed_at, expires_at`,
            [voucher.id, input.userId, campaign.dbNow],
        )
        const claimed = updated.rows[0]
        if (!claimed) return { ok: false, reason: "no_vouchers_available" }

        const body = buildClaimResponse({
            voucherId: String(claimed.id),
            code: String(claimed.code),
            campaign,
            claimedAt: claimed.claimed_at,
            expiresAt: claimed.expires_at,
        })
        await storeIdempotencyResponse(
            client,
            input.userId,
            operation,
            input.idempotencyKey,
            body,
        )
        return { ok: true, body, replayed: false }
    })
}

export async function claimVoucherByCode(input: {
    userId: string
    code: string
    idempotencyKey: string | null
}): Promise<ClaimResult> {
    const code = input.code.trim().toUpperCase()
    const operation = "claim_code"
    return withDiscountsTransaction(async (client) => {
        const replay = await lockIdempotencyKey(
            client,
            input.userId,
            operation,
            input.idempotencyKey,
        )
        if (replay) return { ok: true, body: replay, replayed: true }

        const voucherLookup = await client.query<Record<string, unknown>>(
            `SELECT id, campaign_id, code, status
               FROM discount_vouchers
              WHERE code = $1
              LIMIT 1`,
            [code],
        )
        const candidate = voucherLookup.rows[0]
        if (!candidate || String(candidate.status) !== "available") {
            return { ok: false, reason: "voucher_not_found" }
        }

        const campaign = await lockCampaignForClaim(
            client,
            String(candidate.campaign_id),
        )
        if (!campaign) return { ok: false, reason: "campaign_not_found" }
        if (!campaignIsClaimable(campaign)) {
            return { ok: false, reason: "campaign_inactive" }
        }

        const locked = await client.query<Record<string, unknown>>(
            `SELECT id, code, status, expires_at
               FROM discount_vouchers
              WHERE id = $1
              FOR UPDATE`,
            [candidate.id],
        )
        const voucher = locked.rows[0]
        if (!voucher || String(voucher.status) !== "available") {
            return { ok: false, reason: "voucher_not_found" }
        }

        if (await campaignReachedMaxRedemptions(client, campaign)) {
            return { ok: false, reason: "claim_limit_reached" }
        }
        if (await userReachedClaimLimit(client, campaign, input.userId)) {
            return { ok: false, reason: "claim_limit_reached" }
        }

        const updated = await client.query<Record<string, unknown>>(
            `UPDATE discount_vouchers
                SET user_id = $2,
                    status = 'claimed',
                    claimed_at = $3,
                    updated_at = $3
              WHERE id = $1 AND status = 'available'
              RETURNING id, code, claimed_at, expires_at`,
            [voucher.id, input.userId, campaign.dbNow],
        )
        const claimed = updated.rows[0]
        if (!claimed) return { ok: false, reason: "voucher_not_found" }

        const body = buildClaimResponse({
            voucherId: String(claimed.id),
            code: String(claimed.code),
            campaign,
            claimedAt: claimed.claimed_at,
            expiresAt: claimed.expires_at,
        })
        await storeIdempotencyResponse(
            client,
            input.userId,
            operation,
            input.idempotencyKey,
            body,
        )
        return { ok: true, body, replayed: false }
    })
}

export async function closeDiscountsPool(): Promise<void> {
    if (!pool) return
    const current = pool
    pool = null
    await current.end().catch(() => {})
}
