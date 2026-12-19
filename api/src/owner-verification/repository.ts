import { Pool } from "pg"
import { calculateSupporterExpiry } from "./supporter"

export const SUPPORTER_BADGE_NAME = "Grounds Supporter"

let pool: Pool | null = null

function getPool(): Pool {
    if (!pool) {
        const connectionString = process.env.DATABASE_URL
        if (!connectionString) {
            throw new Error("DATABASE_URL is required for owner verification")
        }
        pool = new Pool({
            connectionString,
            allowExitOnIdle: true,
            idleTimeoutMillis: 10_000,
        })
    }
    return pool
}

export interface CafeForClaim {
    id: string
    slug: string
    region: string | null
    isClaimed: boolean | null
    ownerIds: string[] | null
    isVerified: boolean | null
    isMallCafe: boolean | null
    mallVerificationStatus: string | null
}

export interface InsertedSubmission {
    id: string
    status: string
}

function mapCafe(row: Record<string, unknown>): CafeForClaim {
    return {
        id: String(row.id),
        slug: String(row.slug),
        region: row.region === null ? null : String(row.region),
        isClaimed:
            row.is_claimed === null ? null : Boolean(row.is_claimed),
        ownerIds:
            row.owner_ids === null
                ? null
                : (row.owner_ids as string[] | null),
        isVerified:
            row.is_verified === null ? null : Boolean(row.is_verified),
        isMallCafe:
            row.is_mall_cafe === null ? null : Boolean(row.is_mall_cafe),
        mallVerificationStatus:
            row.mall_verification_status === null
                ? null
                : String(row.mall_verification_status),
    }
}

export async function getCafeForTrustFlow(
    slug: string,
): Promise<CafeForClaim | null> {
    const result = await getPool().query(
        `SELECT id, slug, region, is_claimed, owner_ids, is_verified,
                is_mall_cafe, mall_verification_status
           FROM cafes
          WHERE slug = $1
          LIMIT 1`,
        [slug],
    )
    return result.rows[0] ? mapCafe(result.rows[0]) : null
}

export async function hasPendingClaim(
    cafeId: string,
    userId: string,
): Promise<boolean> {
    const result = await getPool().query(
        `SELECT id FROM cafe_claims
          WHERE cafe_id = $1 AND user_id = $2 AND status = 'pending'
          LIMIT 1`,
        [cafeId, userId],
    )
    return result.rows.length > 0
}

export async function insertCafeClaim(input: {
    cafeId: string
    userId: string
    proofText: string
    proofDocumentUrl: string | null
    proofDocumentUrls: string[] | null
}): Promise<InsertedSubmission> {
    const result = await getPool().query(
        `INSERT INTO cafe_claims
            (cafe_id, user_id, proof_text, proof_document_url,
             proof_document_urls, status)
         VALUES ($1, $2, $3, $4, $5, 'pending')
         RETURNING id, status`,
        [
            input.cafeId,
            input.userId,
            input.proofText,
            input.proofDocumentUrl,
            input.proofDocumentUrls === null
                ? null
                : JSON.stringify(input.proofDocumentUrls),
        ],
    )
    return {
        id: String(result.rows[0].id),
        status: String(result.rows[0].status ?? "pending"),
    }
}

export async function hasPendingVerification(
    cafeId: string,
    userId: string,
): Promise<boolean> {
    const result = await getPool().query(
        `SELECT id FROM owner_verification_requests
          WHERE cafe_id = $1 AND user_id = $2 AND status = 'pending'
          LIMIT 1`,
        [cafeId, userId],
    )
    return result.rows.length > 0
}

export async function insertOwnerVerification(input: {
    cafeId: string
    userId: string
    verificationType: string
    proofUrls: string[] | null
    notes: string | null
}): Promise<InsertedSubmission> {
    const result = await getPool().query(
        `INSERT INTO owner_verification_requests
            (cafe_id, user_id, verification_type, proof_urls, notes, status)
         VALUES ($1, $2, $3, $4, $5, 'pending')
         RETURNING id, status`,
        [
            input.cafeId,
            input.userId,
            input.verificationType,
            input.proofUrls,
            input.notes,
        ],
    )
    return {
        id: String(result.rows[0].id),
        status: String(result.rows[0].status ?? "pending"),
    }
}

export async function hasPendingMallVerification(
    cafeId: string,
): Promise<boolean> {
    const result = await getPool().query(
        `SELECT id FROM mall_cafe_verifications
          WHERE cafe_id = $1 AND status = 'pending'
          LIMIT 1`,
        [cafeId],
    )
    return result.rows.length > 0
}

export async function insertMallVerification(input: {
    cafeId: string
    submittedBy: string
    verificationType: string
    proofDocumentUrl: string | null
    proofDocumentUrls: string[] | null
    contractStartDate: Date | null
    contractEndDate: Date | null
    linkedBranchId: string | null
    notes: string | null
}): Promise<InsertedSubmission> {
    const result = await getPool().query(
        `INSERT INTO mall_cafe_verifications
            (cafe_id, submitted_by, verification_type, proof_document_url,
             proof_document_urls, contract_start_date, contract_end_date,
             linked_branch_id, notes, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending')
         RETURNING id, status`,
        [
            input.cafeId,
            input.submittedBy,
            input.verificationType,
            input.proofDocumentUrl,
            input.proofDocumentUrls === null
                ? null
                : JSON.stringify(input.proofDocumentUrls),
            input.contractStartDate,
            input.contractEndDate,
            input.linkedBranchId,
            input.notes,
        ],
    )
    return {
        id: String(result.rows[0].id),
        status: String(result.rows[0].status ?? "pending"),
    }
}

export async function linkedBranchExists(branchId: string): Promise<boolean> {
    const result = await getPool().query(
        "SELECT id FROM cafes WHERE id = $1 LIMIT 1",
        [branchId],
    )
    return result.rows.length > 0
}

export interface ProofRecord {
    proofDocumentUrl: string | null
    proofDocumentUrls: string[] | null
    cafeRegion: string | null
}

function mapProofRecord(row: Record<string, unknown>): ProofRecord {
    return {
        proofDocumentUrl:
            row.proof_document_url === null
                ? null
                : String(row.proof_document_url),
        proofDocumentUrls:
            row.proof_document_urls === null
                ? null
                : (row.proof_document_urls as string[] | null),
        cafeRegion: row.cafe_region === null ? null : String(row.cafe_region),
    }
}

export async function getClaimProofRecord(
    id: string,
): Promise<ProofRecord | null> {
    const result = await getPool().query(
        `SELECT cc.proof_document_url, cc.proof_document_urls, c.region AS cafe_region
           FROM cafe_claims cc
           LEFT JOIN cafes c ON c.id = cc.cafe_id
          WHERE cc.id = $1
          LIMIT 1`,
        [id],
    )
    return result.rows[0] ? mapProofRecord(result.rows[0]) : null
}

export async function getOwnerVerificationProofRecord(
    id: string,
): Promise<{ proofUrls: string[] | null; cafeRegion: string | null } | null> {
    const result = await getPool().query(
        `SELECT ovr.proof_urls, c.region AS cafe_region
           FROM owner_verification_requests ovr
           LEFT JOIN cafes c ON c.id = ovr.cafe_id
          WHERE ovr.id = $1
          LIMIT 1`,
        [id],
    )
    if (!result.rows[0]) return null
    const row = result.rows[0]
    return {
        proofUrls:
            row.proof_urls === null
                ? null
                : (row.proof_urls as string[] | null),
        cafeRegion: row.cafe_region === null ? null : String(row.cafe_region),
    }
}

export async function getMallVerificationProofRecord(
    id: string,
): Promise<ProofRecord | null> {
    const result = await getPool().query(
        `SELECT mcv.proof_document_url, mcv.proof_document_urls,
                c.region AS cafe_region
           FROM mall_cafe_verifications mcv
           LEFT JOIN cafes c ON c.id = mcv.cafe_id
          WHERE mcv.id = $1
          LIMIT 1`,
        [id],
    )
    return result.rows[0] ? mapProofRecord(result.rows[0]) : null
}

export async function getClaimRegion(
    id: string,
): Promise<string | null | undefined> {
    const record = await getClaimProofRecord(id)
    if (!record) return undefined
    return record.cafeRegion
}

export async function getOwnerVerificationRegion(
    id: string,
): Promise<string | null | undefined> {
    const record = await getOwnerVerificationProofRecord(id)
    if (!record) return undefined
    return record.cafeRegion
}

export async function getMallVerificationRegion(
    id: string,
): Promise<string | null | undefined> {
    const record = await getMallVerificationProofRecord(id)
    if (!record) return undefined
    return record.cafeRegion
}

export interface SupporterAccount {
    id: string
    email: string
    isSupporter: boolean | null
    supportSince: Date | null
    supporterExpiresAt: Date | null
}

function toNullableDate(value: unknown): Date | null {
    if (value === null || value === undefined) return null
    return new Date(value as string | Date)
}

export async function getSupporterAccount(
    userId: string,
): Promise<SupporterAccount | null> {
    const result = await getPool().query(
        `SELECT id, email, is_supporter, support_since, supporter_expires_at
           FROM "user"
          WHERE id = $1
          LIMIT 1`,
        [userId],
    )
    const row = result.rows[0]
    if (!row) return null
    return {
        id: String(row.id),
        email: String(row.email),
        isSupporter:
            row.is_supporter === null ? null : Boolean(row.is_supporter),
        supportSince: toNullableDate(row.support_since),
        supporterExpiresAt: toNullableDate(row.supporter_expires_at),
    }
}

export interface SupporterPayment {
    id: string
    amount: number
    currency: string | null
    isSubscription: boolean | null
}

export async function findUnclaimedSupporterPayment(
    email: string,
): Promise<SupporterPayment | null> {
    const result = await getPool().query(
        `SELECT id, amount, currency, is_subscription
           FROM supporter_subscriptions
          WHERE user_id IS NULL
            AND lower(email) = lower($1)
          ORDER BY created_at DESC
          LIMIT 1`,
        [email],
    )
    const row = result.rows[0]
    if (!row) return null
    return {
        id: String(row.id),
        amount: Number(row.amount),
        currency: row.currency === null ? null : String(row.currency),
        isSubscription:
            row.is_subscription === null ? null : Boolean(row.is_subscription),
    }
}

export interface SupporterClaimOutcome {
    linked: boolean
    supportSince: Date | null
    supporterExpiresAt: Date | null
    isLifetime: boolean
    badgeAwarded: boolean
}

export async function claimSupporterPayment(input: {
    userId: string
    payment: SupporterPayment
    now: Date
}): Promise<SupporterClaimOutcome> {
    const expiry = calculateSupporterExpiry(
        input.payment.amount,
        input.payment.currency ?? "USD",
        input.payment.isSubscription ?? false,
        input.now,
    )
    const client = await getPool().connect()
    try {
        await client.query("BEGIN")

        const linked = await client.query(
            `UPDATE supporter_subscriptions
                SET user_id = $1
              WHERE id = $2 AND user_id IS NULL
              RETURNING id`,
            [input.userId, input.payment.id],
        )
        if (linked.rows.length === 0) {
            await client.query("COMMIT")
            return {
                linked: false,
                supportSince: null,
                supporterExpiresAt: null,
                isLifetime: expiry === null,
                badgeAwarded: false,
            }
        }

        const updated = await client.query(
            `UPDATE "user"
                SET is_supporter = true,
                    supporter_expires_at = $2,
                    support_since = COALESCE(support_since, $3)
              WHERE id = $1
              RETURNING support_since, supporter_expires_at`,
            [input.userId, expiry, input.now],
        )
        if (updated.rows.length === 0) {
            throw new Error("Supporter account disappeared during claim")
        }

        const badgeResult = await client.query(
            `SELECT id FROM badge_definitions WHERE name = $1 LIMIT 1`,
            [SUPPORTER_BADGE_NAME],
        )
        let badgeAwarded = false
        if (badgeResult.rows[0]) {
            const awarded = await client.query(
                `INSERT INTO user_badges (user_id, badge_id, awarded_at)
                 VALUES ($1, $2, $3)
                 ON CONFLICT (user_id, badge_id) DO NOTHING
                 RETURNING id`,
                [input.userId, badgeResult.rows[0].id, input.now],
            )
            badgeAwarded = awarded.rows.length > 0
        }

        await client.query("COMMIT")

        const row = updated.rows[0]
        return {
            linked: true,
            supportSince: toNullableDate(row.support_since) ?? input.now,
            supporterExpiresAt:
                expiry === null
                    ? null
                    : (toNullableDate(row.supporter_expires_at) ?? expiry),
            isLifetime: expiry === null,
            badgeAwarded,
        }
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {})
        throw error
    } finally {
        client.release()
    }
}
