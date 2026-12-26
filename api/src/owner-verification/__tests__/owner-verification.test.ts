import { afterEach, describe, expect, spyOn, test } from "bun:test"
import crypto from "node:crypto"
import { Client } from "pg"
import { localDatabaseUrl } from "../../__tests__/support"

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

async function reachable(url: string | null): Promise<string | null> {
    if (!url) return null
    try {
        const database = new URL(url).pathname.replace(/^\//, "")
        // Never run fixtures against the live production database.
        if (database === "groundsph") return null
    } catch {
        return null
    }
    const client = new Client({
        connectionString: url,
        connectionTimeoutMillis: 2000,
    })
    try {
        await client.connect()
        await client.query(
            "SELECT id FROM cafes LIMIT 0",
        )
        return url
    } catch {
        return null
    } finally {
        await client.end().catch(() => {})
    }
}

const liveDatabaseUrl = await reachable(localDatabaseUrl())
if (liveDatabaseUrl && !process.env.DATABASE_URL) {
    process.env.DATABASE_URL = liveDatabaseUrl
}

const { createApp } = await import("../../app")
const { PROOF_URL_TTL_SECONDS } = await import("../index")
const { getPgPool } = await import("../../pg")

type ErrorEnvelope = {
    error: {
        code: string
        message: string
        details: Record<string, unknown>
        retryable: boolean
    }
    request_id: string
    server_time: string
}

const OWNERSHIP_PROOFS_BUCKET = "ownership-proofs"

class MemoryStorage {
    readonly signedCalls: Array<{
        bucket: string
        path: string
        expiresIn: number
    }> = []

    async createPresignedUploadUrl() {
        return { success: false, error: "not used in this suite" }
    }

    async head() {
        return { success: true, exists: false }
    }

    async readPrefix() {
        return { success: false, error: "not used in this suite" }
    }

    async upload() {
        return { success: false, error: "not used in this suite" }
    }

    async delete() {
        return { success: true, deleted: 0 }
    }

    getPublicUrl(bucket: string, path: string): string {
        return `https://cdn.test/${bucket}/${path}`
    }

    async createSignedUrl(bucket: string, path: string, expiresIn: number) {
        this.signedCalls.push({ bucket, path, expiresIn })
        return {
            success: true,
            signedUrl: `https://signed.test/${bucket}/${path}?X-Amz-Expires=${expiresIn}&X-Amz-Signature=test`,
            expiresAt: new Date(Date.now() + expiresIn * 1000),
        }
    }
}

function buildApp(storage: MemoryStorage) {
    return createApp({
        allowedOrigins: ["https://grounds.ph"],
        resolveSession: async (request: Request) => {
            const id = request.headers.get("x-test-user")
            if (!id) return null
            return {
                id,
                userId: id,
                expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                user: {
                    id,
                    email: `${id}@example.test`,
                    name: id,
                    image: null,
                },
            }
        },
        storage,
    })
}

function authHeaders(userId?: string): Record<string, string> {
    const headers: Record<string, string> = {
        "content-type": "application/json",
    }
    if (userId) headers["x-test-user"] = userId
    return headers
}

async function postJson(
    app: ReturnType<typeof createApp>,
    path: string,
    userId: string | undefined,
    body: unknown,
) {
    const response = await app.handle(
        new Request(`http://localhost${path}`, {
            method: "POST",
            headers: authHeaders(userId),
            body: JSON.stringify(body),
        }),
    )
    const json = (await response.json()) as Record<string, unknown>
    return { response, json }
}

async function getJson(
    app: ReturnType<typeof createApp>,
    path: string,
    userId?: string,
) {
    const response = await app.handle(
        new Request(`http://localhost${path}`, {
            headers: userId ? { "x-test-user": userId } : undefined,
        }),
    )
    const json = (await response.json()) as Record<string, unknown>
    return { response, json }
}

function errorOf(json: Record<string, unknown>): ErrorEnvelope["error"] {
    return (json as unknown as ErrorEnvelope).error
}

const createdUserIds: string[] = []
const createdCafeIds: string[] = []
const createdExternalTransactionIds: string[] = []
const createdBadgeIds: string[] = []

async function withClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({ connectionString: liveDatabaseUrl! })
    await client.connect()
    try {
        return await fn(client)
    } finally {
        await client.end().catch(() => {})
    }
}

async function createUser(options: {
    role?: "user" | "writer" | "moderator" | "admin"
    email?: string
    moderatorRegions?: string[]
} = {}): Promise<{ id: string; email: string }> {
    const id = crypto.randomUUID()
    const email = options.email ?? `${id}@example.test`
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO "user"
                (id, name, email, username, role, moderator_regions)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
                id,
                `Test ${id.slice(0, 8)}`,
                email,
                `test_${id.replace(/-/g, "").slice(-12)}`,
                options.role ?? "user",
                options.moderatorRegions ?? null,
            ],
        )
    })
    createdUserIds.push(id)
    return { id, email }
}

async function createCafe(options: {
    ownerIds?: string[]
    isClaimed?: boolean
    isVerified?: boolean
    isMallCafe?: boolean
    mallStatus?: "pending" | "verified" | "rejected"
    region?: string
} = {}): Promise<{ id: string; slug: string }> {
    const id = crypto.randomUUID()
    const slug = `test-cafe-${id}`
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafes
                (id, name, slug, address_display, city_municipality,
                 province, region, price_level, owner_ids,
                 is_claimed, is_verified, is_mall_cafe, mall_verification_status)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
            [
                id,
                `Test Cafe ${id.slice(0, 8)}`,
                slug,
                "123 Test Street",
                "Test City",
                "Test Province",
                options.region ?? "Metro Manila",
                "mid",
                options.ownerIds ?? null,
                options.isClaimed ?? false,
                options.isVerified ?? false,
                options.isMallCafe ?? false,
                options.mallStatus ?? "pending",
            ],
        )
    })
    createdCafeIds.push(id)
    return { id, slug }
}

async function createProofUpload(
    userId: string,
    options: {
        status?: "pending" | "ready"
        purpose?: string
        bucket?: string
        objectPath?: string
    } = {},
): Promise<{ id: string; objectPath: string }> {
    const id = crypto.randomUUID()
    const objectPath =
        options.objectPath ?? `${userId}/${crypto.randomUUID()}.pdf`
    const status = options.status ?? "ready"
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO media_uploads
                (id, user_id, purpose, bucket, object_path, filename,
                 declared_content_type, declared_size, actual_content_type,
                 actual_size, status, expires_at, completed_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
            [
                id,
                userId,
                options.purpose ?? "claim_proof",
                options.bucket ?? OWNERSHIP_PROOFS_BUCKET,
                objectPath,
                "permit.pdf",
                "application/pdf",
                15,
                status === "ready" ? "application/pdf" : null,
                status === "ready" ? 15 : null,
                status,
                new Date(Date.now() + 60 * 60 * 1000),
                status === "ready" ? new Date() : null,
            ],
        )
    })
    return { id, objectPath }
}

async function createSupporterPayment(
    email: string,
    options: {
        amount?: number
        currency?: string
        isSubscription?: boolean
        createdAt?: Date
        supporterExpiresAt?: Date | null
        isLifetime?: boolean
        revokedAt?: Date | null
        legacyKofi?: boolean
    } = {},
): Promise<{ id: string }> {
    const id = crypto.randomUUID()
    const transactionId = `test-${id}`
    const createdAt = options.createdAt ?? new Date()
    const isLifetime = options.isLifetime ?? false
    const supporterExpiresAt = isLifetime
        ? null
        : options.supporterExpiresAt !== undefined
          ? options.supporterExpiresAt
          : new Date(createdAt.getTime() + 30 * 86_400_000)
    await withClient(async (client) => {
        if (options.legacyKofi) {
            await client.query(
                `INSERT INTO supporter_subscriptions
                    (id, provider, kofi_transaction_id, email, from_name, amount,
                     currency, is_subscription, revoked_at, created_at)
                 VALUES ($1, 'kofi', $2, $3, $4, $5, $6, $7, $8, $9)`,
                [
                    id,
                    transactionId,
                    email,
                    "Test Supporter",
                    options.amount ?? 10,
                    options.currency ?? "USD",
                    options.isSubscription ?? false,
                    options.revokedAt ?? null,
                    createdAt,
                ],
            )
            return
        }
        await client.query(
            `INSERT INTO supporter_subscriptions
                (id, provider, external_transaction_id, email, from_name, amount,
                 currency, is_subscription, is_lifetime, supporter_expires_at,
                 revoked_at, created_at)
             VALUES ($1, 'buymeacoffee', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
            [
                id,
                transactionId,
                email,
                "Test Supporter",
                options.amount ?? 10,
                options.currency ?? "USD",
                options.isSubscription ?? false,
                isLifetime,
                supporterExpiresAt,
                options.revokedAt ?? null,
                createdAt,
            ],
        )
    })
    createdExternalTransactionIds.push(transactionId)
    return { id }
}

async function createSupporterBadge(): Promise<string> {
    const existing = await withClient(async (client) => {
        const result = await client.query(
            `SELECT id FROM badge_definitions
              WHERE name = $1
              ORDER BY created_at ASC NULLS LAST, id ASC
              LIMIT 1`,
            ["GroundsPH Supporter"],
        )
        return result.rows[0]?.id as string | undefined
    })
    if (existing) return existing
    const id = crypto.randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO badge_definitions
                (id, name, description, image_url, category, rarity)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
                id,
                "GroundsPH Supporter",
                "Supported GroundsPH",
                "https://cdn.test/badges/supporter.png",
                "monetary",
                "common",
            ],
        )
    })
    createdBadgeIds.push(id)
    return id
}

async function seedSupporterState(
    userId: string,
    options: {
        badgeId: string
        supportSince: Date
        supporterExpiresAt: Date | null
    },
): Promise<void> {
    await withClient(async (client) => {
        await client.query(
            `UPDATE "user"
                SET is_supporter = true,
                    support_since = $2,
                    supporter_expires_at = $3
              WHERE id = $1`,
            [userId, options.supportSince, options.supporterExpiresAt],
        )
        await client.query(
            `INSERT INTO user_badges (user_id, badge_id, awarded_at)
             VALUES ($1, $2, $3)
             ON CONFLICT (user_id, badge_id) DO NOTHING`,
            [userId, options.badgeId, new Date("2026-01-01T00:00:00.000Z")],
        )
    })
}

async function getPaymentUserId(id: string): Promise<string | null> {
    return withClient(async (client) => {
        const result = await client.query(
            "SELECT user_id FROM supporter_subscriptions WHERE id = $1",
            [id],
        )
        return (result.rows[0]?.user_id as string | null | undefined) ?? null
    })
}

async function countSupporterBadges(userId: string): Promise<number> {
    return countRows(
        `SELECT count(*)::int AS count
           FROM user_badges ub
           JOIN badge_definitions bd ON bd.id = ub.badge_id
          WHERE ub.user_id = $1 AND bd.name = $2`,
        [userId, "GroundsPH Supporter"],
    )
}

async function countRows(
    sql: string,
    params: unknown[],
): Promise<number> {
    return withClient(async (client) => {
        const result = await client.query(sql, params)
        return Number(result.rows[0]?.count ?? 0)
    })
}

async function getCafeRow(id: string): Promise<Record<string, unknown> | null> {
    return withClient(async (client) => {
        const result = await client.query(
            "SELECT is_verified, is_claimed, is_mall_cafe, mall_verification_status FROM cafes WHERE id = $1 LIMIT 1",
            [id],
        )
        return result.rows[0] ?? null
    })
}

async function getUserRow(id: string): Promise<Record<string, unknown> | null> {
    return withClient(async (client) => {
        const result = await client.query(
            "SELECT email, is_supporter, support_since, supporter_expires_at FROM \"user\" WHERE id = $1 LIMIT 1",
            [id],
        )
        return result.rows[0] ?? null
    })
}

afterEach(async () => {
    if (
        createdUserIds.length === 0 &&
        createdCafeIds.length === 0 &&
        createdExternalTransactionIds.length === 0 &&
        createdBadgeIds.length === 0
    ) {
        return
    }
    await withClient(async (client) => {
        if (createdExternalTransactionIds.length > 0) {
            await client.query(
                "DELETE FROM supporter_subscriptions WHERE kofi_transaction_id = ANY($1::text[])",
                [createdExternalTransactionIds],
            )
        }
        if (createdCafeIds.length > 0) {
            await client.query(
                "DELETE FROM cafe_claims WHERE cafe_id = ANY($1::uuid[])",
                [createdCafeIds],
            )
            await client.query(
                "DELETE FROM owner_verification_requests WHERE cafe_id = ANY($1::uuid[])",
                [createdCafeIds],
            )
            await client.query(
                "DELETE FROM mall_cafe_verifications WHERE cafe_id = ANY($1::uuid[])",
                [createdCafeIds],
            )
        }
        if (createdUserIds.length > 0) {
            await client.query(
                "DELETE FROM cafe_claims WHERE user_id = ANY($1::uuid[])",
                [createdUserIds],
            )
            await client.query(
                "DELETE FROM owner_verification_requests WHERE user_id = ANY($1::uuid[])",
                [createdUserIds],
            )
            await client.query(
                "DELETE FROM mall_cafe_verifications WHERE submitted_by = ANY($1::uuid[])",
                [createdUserIds],
            )
            await client.query(
                "DELETE FROM user_badges WHERE user_id = ANY($1::uuid[])",
                [createdUserIds],
            )
            await client.query(
                "DELETE FROM media_uploads WHERE user_id = ANY($1::uuid[])",
                [createdUserIds],
            )
            await client.query(
                "DELETE FROM supporter_subscriptions WHERE user_id = ANY($1::uuid[])",
                [createdUserIds],
            )
        }
        if (createdCafeIds.length > 0) {
            await client.query(
                "DELETE FROM cafes WHERE id = ANY($1::uuid[])",
                [createdCafeIds],
            )
        }
        if (createdUserIds.length > 0) {
            await client.query(
                "DELETE FROM \"user\" WHERE id = ANY($1::uuid[])",
                [createdUserIds],
            )
        }
        if (createdBadgeIds.length > 0) {
            await client.query(
                "DELETE FROM badge_definitions WHERE id = ANY($1::uuid[])",
                [createdBadgeIds],
            )
        }
    })
    createdUserIds.length = 0
    createdCafeIds.length = 0
    createdExternalTransactionIds.length = 0
    createdBadgeIds.length = 0
})

describe("owner verification, claims, mall verification and supporter claim", () => {
    test.skipIf(liveDatabaseUrl === null)(
        "submitting a mall verification requires a document, queues the request, and does not set the mall flag",
        async () => {
            const storage = new MemoryStorage()
            const app = buildApp(storage)
            const user = await createUser()
            const other = await createUser()
            const cafe = await createCafe()

            const missingDocument = await postJson(
                app,
                `/v1/cafes/${cafe.slug}/mall-verifications`,
                user.id,
                { verification_type: "owner" },
            )
            expect(missingDocument.response.status).toBe(422)
            expect(errorOf(missingDocument.json).code).toBe("validation_failed")
            expect(
                await countRows(
                    "SELECT count(*) FROM mall_cafe_verifications WHERE cafe_id = $1",
                    [cafe.id],
                ),
            ).toBe(0)

            const emptyDocuments = await postJson(
                app,
                `/v1/cafes/${cafe.slug}/mall-verifications`,
                user.id,
                { verification_type: "owner", proof_upload_ids: [] },
            )
            expect(emptyDocuments.response.status).toBe(422)
            expect(errorOf(emptyDocuments.json).code).toBe("validation_failed")

            const foreignUpload = await createProofUpload(other.id)
            const foreignDocument = await postJson(
                app,
                `/v1/cafes/${cafe.slug}/mall-verifications`,
                user.id,
                {
                    verification_type: "owner",
                    proof_upload_ids: [foreignUpload.id],
                },
            )
            expect(foreignDocument.response.status).toBe(422)
            expect(errorOf(foreignDocument.json).details).toBeDefined()

            const pendingUpload = await createProofUpload(user.id, {
                status: "pending",
            })
            const incompleteUpload = await postJson(
                app,
                `/v1/cafes/${cafe.slug}/mall-verifications`,
                user.id,
                {
                    verification_type: "owner",
                    proof_upload_ids: [pendingUpload.id],
                },
            )
            expect(incompleteUpload.response.status).toBe(422)

            const upload = await createProofUpload(user.id)
            const submitted = await postJson(
                app,
                `/v1/cafes/${cafe.slug}/mall-verifications`,
                user.id,
                {
                    verification_type: "contributor",
                    proof_upload_ids: [upload.id],
                    notes: "Tenant in the mall",
                },
            )
            expect(submitted.response.status).toBe(201)
            expect(submitted.json.status).toBe("pending")
            expect(typeof submitted.json.verification_id).toBe("string")

            const row = await withClient(async (client) => {
                const result = await client.query(
                    "SELECT cafe_id, submitted_by, verification_type, status, proof_document_url, proof_document_urls, notes FROM mall_cafe_verifications WHERE id = $1",
                    [submitted.json.verification_id],
                )
                return result.rows[0]
            })
            expect(row).toMatchObject({
                cafe_id: cafe.id,
                submitted_by: user.id,
                verification_type: "contributor",
                status: "pending",
                proof_document_url: upload.objectPath,
                proof_document_urls: [upload.objectPath],
                notes: "Tenant in the mall",
            })

            const cafeRow = await getCafeRow(cafe.id)
            expect(cafeRow?.is_mall_cafe).toBe(false)
            expect(cafeRow?.mall_verification_status).toBe("pending")

            const duplicate = await postJson(
                app,
                `/v1/cafes/${cafe.slug}/mall-verifications`,
                user.id,
                {
                    verification_type: "owner",
                    proof_upload_ids: [upload.id],
                },
            )
            expect(duplicate.response.status).toBe(422)
            expect(
                await countRows(
                    "SELECT count(*) FROM mall_cafe_verifications WHERE cafe_id = $1",
                    [cafe.id],
                ),
            ).toBe(1)

            const anonymous = await postJson(
                app,
                `/v1/cafes/${cafe.slug}/mall-verifications`,
                undefined,
                {
                    verification_type: "owner",
                    proof_upload_ids: [upload.id],
                },
            )
            expect(anonymous.response.status).toBe(401)
        }
    )

    test.skipIf(liveDatabaseUrl === null)(
        "a claim on a cafe the caller does not own is refused, and the proof document is not readable by the claimant",
        async () => {
            const storage = new MemoryStorage()
            const app = buildApp(storage)
            const claimant = await createUser()
            const owner = await createUser()
            const admin = await createUser({ role: "admin" })
            const outsideModerator = await createUser({
                role: "moderator",
                moderatorRegions: ["Cebu"],
            })
            const claimedCafe = await createCafe({
                ownerIds: [owner.id],
                isClaimed: true,
                region: "Metro Manila",
            })
            const upload = await createProofUpload(claimant.id)

            const refused = await postJson(
                app,
                `/v1/cafes/${claimedCafe.slug}/claims`,
                claimant.id,
                {
                    proof_text: "I run this place",
                    proof_upload_ids: [upload.id],
                },
            )
            expect(refused.response.status).toBe(403)
            expect(errorOf(refused.json).code).toBe("forbidden")
            expect(
                await countRows(
                    "SELECT count(*) FROM cafe_claims WHERE cafe_id = $1",
                    [claimedCafe.id],
                ),
            ).toBe(0)

            const openCafe = await createCafe({ region: "Metro Manila" })
            const submitted = await postJson(
                app,
                `/v1/cafes/${openCafe.slug}/claims`,
                claimant.id,
                {
                    proof_text: "I run this place",
                    proof_upload_ids: [upload.id],
                },
            )
            expect(submitted.response.status).toBe(201)
            expect(submitted.json.status).toBe("pending")
            const claimId = String(submitted.json.claim_id)
            expectedClaimId(claimId)
            // The submission response never carries the proof path or upload id.
            expect(JSON.stringify(submitted.json)).not.toContain(
                upload.objectPath,
            )
            expect(JSON.stringify(submitted.json)).not.toContain(upload.id)

            const row = await withClient(async (client) => {
                const result = await client.query(
                    "SELECT cafe_id, user_id, status, proof_text, proof_document_url, proof_document_urls FROM cafe_claims WHERE id = $1",
                    [claimId],
                )
                return result.rows[0]
            })
            expect(row).toMatchObject({
                cafe_id: openCafe.id,
                user_id: claimant.id,
                status: "pending",
                proof_text: "I run this place",
                proof_document_url: upload.objectPath,
                proof_document_urls: [upload.objectPath],
            })

            const anonymousProof = await getJson(
                app,
                `/v1/manage/claims/${claimId}/proof`,
            )
            expect(anonymousProof.response.status).toBe(401)

            const claimantProof = await getJson(
                app,
                `/v1/manage/claims/${claimId}/proof`,
                claimant.id,
            )
            expect(claimantProof.response.status).toBe(403)
            expect(errorOf(claimantProof.json).code).toBe("forbidden")
            expect(storage.signedCalls).toHaveLength(0)

            const adminProof = await getJson(
                app,
                `/v1/manage/claims/${claimId}/proof`,
                admin.id,
            )
            expect(adminProof.response.status).toBe(200)
            expect(PROOF_URL_TTL_SECONDS).toBeGreaterThan(0)
            expect(PROOF_URL_TTL_SECONDS).toBeLessThanOrEqual(15 * 60)
            expect(adminProof.json.url).toBe(
                `https://signed.test/${OWNERSHIP_PROOFS_BUCKET}/${upload.objectPath}?X-Amz-Expires=${PROOF_URL_TTL_SECONDS}&X-Amz-Signature=test`,
            )
            expect(Date.parse(String(adminProof.json.expires_at))).toBeGreaterThan(
                Date.now(),
            )
            expect(storage.signedCalls).toEqual([
                {
                    bucket: OWNERSHIP_PROOFS_BUCKET,
                    path: upload.objectPath,
                    expiresIn: PROOF_URL_TTL_SECONDS,
                },
            ])

            const queryOverride = await getJson(
                app,
                `/v1/manage/claims/${claimId}/proof?url=${encodeURIComponent(`https://cdn.grounds.ph/${OWNERSHIP_PROOFS_BUCKET}/evil.pdf`)}&path=evil.pdf`,
                admin.id,
            )
            expect(queryOverride.response.status).toBe(200)
            expect(storage.signedCalls.at(-1)).toEqual({
                bucket: OWNERSHIP_PROOFS_BUCKET,
                path: upload.objectPath,
                expiresIn: PROOF_URL_TTL_SECONDS,
            })
            expect(queryOverride.json.url).toBe(adminProof.json.url)

            const outsideRegion = await getJson(
                app,
                `/v1/manage/claims/${claimId}/proof`,
                outsideModerator.id,
            )
            expect(outsideRegion.response.status).toBe(404)
            expect(errorOf(outsideRegion.json).code).toBe("not_found")

            const missingClaim = await getJson(
                app,
                `/v1/manage/claims/${crypto.randomUUID()}/proof`,
                outsideModerator.id,
            )
            expect(missingClaim.response.status).toBe(404)
            expect(errorOf(missingClaim.json).code).toBe("not_found")
        }
    )

    test.skipIf(liveDatabaseUrl === null)(
        "a verification request is queued and does not mark the cafe verified",
        async () => {
            const storage = new MemoryStorage()
            const app = buildApp(storage)
            const user = await createUser()
            const admin = await createUser({ role: "admin" })
            const cafe = await createCafe({ isVerified: false })
            const upload = await createProofUpload(user.id)

            const submitted = await postJson(
                app,
                `/v1/cafes/${cafe.slug}/verifications`,
                user.id,
                {
                    verification_type: "document",
                    proof_upload_ids: [upload.id],
                    notes: "Business permit",
                },
            )
            expect(submitted.response.status).toBe(201)
            expect(submitted.json.status).toBe("pending")
            const verificationId = String(submitted.json.verification_id)

            const row = await withClient(async (client) => {
                const result = await client.query(
                    "SELECT cafe_id, user_id, verification_type, proof_urls, notes, status FROM owner_verification_requests WHERE id = $1",
                    [verificationId],
                )
                return result.rows[0]
            })
            expect(row).toMatchObject({
                cafe_id: cafe.id,
                user_id: user.id,
                verification_type: "document",
                proof_urls: [upload.objectPath],
                notes: "Business permit",
                status: "pending",
            })

            const cafeRow = await getCafeRow(cafe.id)
            expect(cafeRow?.is_verified).toBe(false)
            expect(cafeRow?.is_claimed).toBe(false)

            const duplicate = await postJson(
                app,
                `/v1/cafes/${cafe.slug}/verifications`,
                user.id,
                {
                    verification_type: "document",
                    proof_upload_ids: [upload.id],
                },
            )
            expect(duplicate.response.status).toBe(422)
            expect(
                await countRows(
                    "SELECT count(*) FROM owner_verification_requests WHERE cafe_id = $1",
                    [cafe.id],
                ),
            ).toBe(1)

            const proof = await getJson(
                app,
                `/v1/manage/verifications/${verificationId}/proof`,
                admin.id,
            )
            expect(proof.response.status).toBe(200)
            expect(storage.signedCalls.at(-1)).toEqual({
                bucket: OWNERSHIP_PROOFS_BUCKET,
                path: upload.objectPath,
                expiresIn: PROOF_URL_TTL_SECONDS,
            })
        }
    )

    test.skipIf(liveDatabaseUrl === null)(
        "claims the newest unclaimed payment with the account email, recomputes state, awards the badge, and returns the existing key set",
        async () => {
            const storage = new MemoryStorage()
            const app = buildApp(storage)
            const user = await createUser()
            await createSupporterBadge()
            const olderPayment = await createSupporterPayment(user.email, {
                createdAt: new Date("2026-11-01T00:00:00.000Z"),
                supporterExpiresAt: new Date("2099-01-02T00:00:00.000Z"),
            })
            const newestPayment = await createSupporterPayment(user.email, {
                createdAt: new Date("2026-12-01T00:00:00.000Z"),
                supporterExpiresAt: new Date("2099-01-01T00:00:00.000Z"),
            })

            const before = await getJson(app, "/v1/me/supporter/claim", user.id)
            expect(before.response.status).toBe(200)
            expect(before.json).toMatchObject({
                is_supporter: false,
                support_since: null,
                supporter_expires_at: null,
                claim_email: user.email,
                can_claim: true,
            })

            const claimed = await postJson(
                app,
                "/v1/me/supporter/claim",
                user.id,
                { email: user.email },
            )
            expect(claimed.response.status).toBe(200)
            expect(Object.keys(claimed.json).sort()).toEqual([
                "already_supporter",
                "badge_awarded",
                "is_lifetime",
                "success",
                "support_since",
                "supporter_expires_at",
            ])
            expect(claimed.json).toMatchObject({
                success: true,
                already_supporter: false,
                is_lifetime: false,
                badge_awarded: true,
                support_since: "2026-12-01T00:00:00.000Z",
                supporter_expires_at: "2099-01-01T00:00:00.000Z",
            })

            expect(await getPaymentUserId(newestPayment.id)).toBe(user.id)
            expect(await getPaymentUserId(olderPayment.id)).toBeNull()

            const userAfter = await getUserRow(user.id)
            expect(userAfter?.is_supporter).toBe(true)
            expect(
                new Date(userAfter?.support_since as string).toISOString(),
            ).toBe("2026-12-01T00:00:00.000Z")
            expect(
                new Date(
                    userAfter?.supporter_expires_at as string,
                ).toISOString(),
            ).toBe("2099-01-01T00:00:00.000Z")
            expect(await countSupporterBadges(user.id)).toBe(1)

            const after = await getJson(app, "/v1/me/supporter/claim", user.id)
            expect(after.response.status).toBe(200)
            expect(after.json).toMatchObject({
                is_supporter: true,
                support_since: "2026-12-01T00:00:00.000Z",
                supporter_expires_at: "2099-01-01T00:00:00.000Z",
                claim_email: user.email,
                can_claim: false,
            })

            const claimedAgain = await postJson(
                app,
                "/v1/me/supporter/claim",
                user.id,
                { email: user.email },
            )
            expect(claimedAgain.response.status).toBe(200)
            expect(claimedAgain.json).toMatchObject({
                success: true,
                already_supporter: true,
                is_lifetime: false,
                badge_awarded: false,
                support_since: "2026-12-01T00:00:00.000Z",
                supporter_expires_at: "2099-01-01T00:00:00.000Z",
            })
            expect(await getPaymentUserId(newestPayment.id)).toBe(user.id)
            expect(await countSupporterBadges(user.id)).toBe(1)
        }
    )

    test.skipIf(liveDatabaseUrl === null)(
        "accepts bmc_email as an alias and rejects kofi_email with a validation error without linking",
        async () => {
            const storage = new MemoryStorage()
            const app = buildApp(storage)
            const user = await createUser()
            await createSupporterBadge()
            const payment = await createSupporterPayment(
                user.email.toUpperCase(),
                {
                    createdAt: new Date("2026-12-01T00:00:00.000Z"),
                    supporterExpiresAt: new Date("2099-01-01T00:00:00.000Z"),
                },
            )

            const retired = await postJson(
                app,
                "/v1/me/supporter/claim",
                user.id,
                { kofi_email: user.email },
            )
            expect(retired.response.status).toBe(422)
            expect(errorOf(retired.json).code).toBe("validation_failed")
            expect(await getPaymentUserId(payment.id)).toBeNull()

            const retiredWithEmail = await postJson(
                app,
                "/v1/me/supporter/claim",
                user.id,
                { email: user.email, kofi_email: user.email },
            )
            expect(retiredWithEmail.response.status).toBe(422)
            expect(errorOf(retiredWithEmail.json).code).toBe(
                "validation_failed",
            )
            expect(await getPaymentUserId(payment.id)).toBeNull()

            const before = await getJson(app, "/v1/me/supporter/claim", user.id)
            expect(before.json.can_claim).toBe(true)

            const claimed = await postJson(
                app,
                "/v1/me/supporter/claim",
                user.id,
                { bmc_email: `  ${user.email.toUpperCase()}  ` },
            )
            expect(claimed.response.status).toBe(200)
            expect(claimed.json).toMatchObject({
                success: true,
                already_supporter: false,
                is_lifetime: false,
                badge_awarded: true,
                support_since: "2026-12-01T00:00:00.000Z",
                supporter_expires_at: "2099-01-01T00:00:00.000Z",
            })
            expect(await getPaymentUserId(payment.id)).toBe(user.id)
        }
    )

    test.skipIf(liveDatabaseUrl === null)(
        "refuses another person's email with 403 forbidden and leaves the victim payment, state and badge unchanged",
        async () => {
            const storage = new MemoryStorage()
            const app = buildApp(storage)
            const attacker = await createUser()
            const victim = await createUser()
            const badgeId = await createSupporterBadge()
            await seedSupporterState(victim.id, {
                badgeId,
                supportSince: new Date("2026-01-01T00:00:00.000Z"),
                supporterExpiresAt: new Date("2099-02-01T00:00:00.000Z"),
            })
            const victimPayment = await createSupporterPayment(victim.email, {
                createdAt: new Date("2026-12-01T00:00:00.000Z"),
                supporterExpiresAt: new Date("2099-01-01T00:00:00.000Z"),
            })

            const before = await getJson(
                app,
                "/v1/me/supporter/claim",
                attacker.id,
            )
            expect(before.response.status).toBe(200)
            expect(before.json).toMatchObject({
                is_supporter: false,
                claim_email: attacker.email,
                can_claim: false,
            })

            for (const body of [
                { email: victim.email },
                { bmc_email: victim.email },
            ]) {
                const refused = await postJson(
                    app,
                    "/v1/me/supporter/claim",
                    attacker.id,
                    body,
                )
                expect(refused.response.status).toBe(403)
                expect(errorOf(refused.json).code).toBe("forbidden")
            }

            expect(await getPaymentUserId(victimPayment.id)).toBeNull()
            const victimAfter = await getUserRow(victim.id)
            expect(victimAfter?.is_supporter).toBe(true)
            expect(
                new Date(victimAfter?.support_since as string).toISOString(),
            ).toBe("2026-01-01T00:00:00.000Z")
            expect(
                new Date(
                    victimAfter?.supporter_expires_at as string,
                ).toISOString(),
            ).toBe("2099-02-01T00:00:00.000Z")
            expect(await countSupporterBadges(victim.id)).toBe(1)

            const attackerAfter = await getUserRow(attacker.id)
            expect(attackerAfter?.is_supporter).toBe(false)
            expect(attackerAfter?.support_since).toBeNull()
            expect(attackerAfter?.supporter_expires_at).toBeNull()
            expect(await countSupporterBadges(attacker.id)).toBe(0)
        }
    )

    test.skipIf(liveDatabaseUrl === null)(
        "returns not found with no change when no unclaimed non-revoked payment matches, and a revoked payment alone is not claimable",
        async () => {
            const storage = new MemoryStorage()
            const app = buildApp(storage)
            const user = await createUser()
            await createSupporterBadge()
            const revokedPayment = await createSupporterPayment(user.email, {
                createdAt: new Date("2026-12-01T00:00:00.000Z"),
                supporterExpiresAt: new Date("2099-01-01T00:00:00.000Z"),
                revokedAt: new Date("2026-12-05T00:00:00.000Z"),
            })
            const otherEmailPayment = await createSupporterPayment(
                `other-${crypto.randomUUID()}@example.test`,
                {
                    createdAt: new Date("2026-12-01T00:00:00.000Z"),
                    supporterExpiresAt: new Date("2099-01-01T00:00:00.000Z"),
                },
            )

            const before = await getJson(app, "/v1/me/supporter/claim", user.id)
            expect(before.response.status).toBe(200)
            expect(before.json.can_claim).toBe(false)

            const missing = await postJson(
                app,
                "/v1/me/supporter/claim",
                user.id,
                {},
            )
            expect(missing.response.status).toBe(404)
            expect(errorOf(missing.json).code).toBe("not_found")

            expect(await getPaymentUserId(revokedPayment.id)).toBeNull()
            expect(await getPaymentUserId(otherEmailPayment.id)).toBeNull()
            const userAfter = await getUserRow(user.id)
            expect(userAfter?.is_supporter).toBe(false)
            expect(userAfter?.support_since).toBeNull()
            expect(userAfter?.supporter_expires_at).toBeNull()
            expect(await countSupporterBadges(user.id)).toBe(0)
        }
    )

    test.skipIf(liveDatabaseUrl === null)(
        "omitting the email defaults to the signed-in account email and succeeds",
        async () => {
            const storage = new MemoryStorage()
            const app = buildApp(storage)
            const user = await createUser()
            await createSupporterBadge()
            const payment = await createSupporterPayment(user.email, {
                createdAt: new Date("2026-12-01T00:00:00.000Z"),
                supporterExpiresAt: new Date("2099-01-01T00:00:00.000Z"),
            })

            const claimed = await postJson(
                app,
                "/v1/me/supporter/claim",
                user.id,
                {},
            )
            expect(claimed.response.status).toBe(200)
            expect(claimed.json).toMatchObject({
                success: true,
                already_supporter: false,
                is_lifetime: false,
                badge_awarded: true,
                support_since: "2026-12-01T00:00:00.000Z",
                supporter_expires_at: "2099-01-01T00:00:00.000Z",
            })
            expect(await getPaymentUserId(payment.id)).toBe(user.id)
        }
    )

    test.skipIf(liveDatabaseUrl === null)(
        "an already-supporter account receives already_supporter with no state change and can_claim false",
        async () => {
            const storage = new MemoryStorage()
            const app = buildApp(storage)
            const user = await createUser()
            const badgeId = await createSupporterBadge()
            await seedSupporterState(user.id, {
                badgeId,
                supportSince: new Date("2026-01-01T00:00:00.000Z"),
                supporterExpiresAt: new Date("2099-02-01T00:00:00.000Z"),
            })
            const unclaimed = await createSupporterPayment(user.email, {
                createdAt: new Date("2026-12-01T00:00:00.000Z"),
                supporterExpiresAt: new Date("2099-01-01T00:00:00.000Z"),
            })

            const before = await getJson(app, "/v1/me/supporter/claim", user.id)
            expect(before.response.status).toBe(200)
            expect(before.json).toMatchObject({
                is_supporter: true,
                support_since: "2026-01-01T00:00:00.000Z",
                supporter_expires_at: "2099-02-01T00:00:00.000Z",
                claim_email: user.email,
                can_claim: false,
            })

            const claimed = await postJson(
                app,
                "/v1/me/supporter/claim",
                user.id,
                { email: user.email },
            )
            expect(claimed.response.status).toBe(200)
            expect(claimed.json).toMatchObject({
                success: true,
                already_supporter: true,
                is_lifetime: false,
                badge_awarded: false,
                support_since: "2026-01-01T00:00:00.000Z",
                supporter_expires_at: "2099-02-01T00:00:00.000Z",
            })

            expect(await getPaymentUserId(unclaimed.id)).toBeNull()
            const userAfter = await getUserRow(user.id)
            expect(userAfter?.is_supporter).toBe(true)
            expect(
                new Date(userAfter?.support_since as string).toISOString(),
            ).toBe("2026-01-01T00:00:00.000Z")
            expect(
                new Date(
                    userAfter?.supporter_expires_at as string,
                ).toISOString(),
            ).toBe("2099-02-01T00:00:00.000Z")
            expect(await countSupporterBadges(user.id)).toBe(1)
        }
    )

    test.skipIf(liveDatabaseUrl === null)(
        "a lifetime payment claims with is_lifetime true and a null supporter expiry",
        async () => {
            const storage = new MemoryStorage()
            const app = buildApp(storage)
            const user = await createUser()
            await createSupporterBadge()
            const payment = await createSupporterPayment(user.email, {
                amount: 50,
                currency: "USD",
                isLifetime: true,
                supporterExpiresAt: null,
                createdAt: new Date("2026-12-01T00:00:00.000Z"),
            })

            const claimed = await postJson(
                app,
                "/v1/me/supporter/claim",
                user.id,
                { email: user.email },
            )
            expect(claimed.response.status).toBe(200)
            expect(claimed.json).toMatchObject({
                success: true,
                already_supporter: false,
                is_lifetime: true,
                badge_awarded: true,
                support_since: "2026-12-01T00:00:00.000Z",
                supporter_expires_at: null,
            })
            expect(await getPaymentUserId(payment.id)).toBe(user.id)

            const userAfter = await getUserRow(user.id)
            expect(userAfter?.is_supporter).toBe(true)
            expect(userAfter?.supporter_expires_at).toBeNull()
            expect(await countSupporterBadges(user.id)).toBe(1)

            const again = await postJson(
                app,
                "/v1/me/supporter/claim",
                user.id,
                { email: user.email },
            )
            expect(again.response.status).toBe(200)
            expect(again.json).toMatchObject({
                success: true,
                already_supporter: true,
                is_lifetime: true,
                badge_awarded: false,
                support_since: "2026-12-01T00:00:00.000Z",
                supporter_expires_at: null,
            })
            expect(await getPaymentUserId(payment.id)).toBe(user.id)
            expect(await countSupporterBadges(user.id)).toBe(1)
        }
    )

    test.skipIf(liveDatabaseUrl === null)(
        "claiming an unclaimed legacy Ko-fi payment derives supporter status and expiry from created_at",
        async () => {
            const storage = new MemoryStorage()
            const app = buildApp(storage)
            const user = await createUser()
            await createSupporterBadge()
            const createdAt = new Date(Date.now() - 5 * 86_400_000)
            const payment = await createSupporterPayment(user.email, {
                amount: 12,
                currency: "USD",
                createdAt,
                legacyKofi: true,
            })

            const claimed = await postJson(
                app,
                "/v1/me/supporter/claim",
                user.id,
                { email: user.email },
            )
            expect(claimed.response.status).toBe(200)
            expect(claimed.json).toMatchObject({
                success: true,
                already_supporter: false,
                is_lifetime: false,
                badge_awarded: true,
                support_since: createdAt.toISOString(),
                supporter_expires_at: new Date(
                    createdAt.getTime() + 30 * 86_400_000,
                ).toISOString(),
            })
            expect(await getPaymentUserId(payment.id)).toBe(user.id)
            expect(await countSupporterBadges(user.id)).toBe(1)
        }
    )

    test.skipIf(liveDatabaseUrl === null)(
        "claiming an unclaimed legacy Ko-fi payment at or above 45 USD-equivalent yields lifetime status",
        async () => {
            const storage = new MemoryStorage()
            const app = buildApp(storage)
            const user = await createUser()
            await createSupporterBadge()
            const createdAt = new Date(Date.now() - 5 * 86_400_000)
            const payment = await createSupporterPayment(user.email, {
                amount: 50,
                currency: "USD",
                createdAt,
                legacyKofi: true,
            })

            const claimed = await postJson(
                app,
                "/v1/me/supporter/claim",
                user.id,
                { email: user.email },
            )
            expect(claimed.response.status).toBe(200)
            expect(claimed.json).toMatchObject({
                success: true,
                already_supporter: false,
                is_lifetime: true,
                badge_awarded: true,
                support_since: createdAt.toISOString(),
                supporter_expires_at: null,
            })
            expect(await getPaymentUserId(payment.id)).toBe(user.id)
            expect(await countSupporterBadges(user.id)).toBe(1)
        }
    )

    test.skipIf(liveDatabaseUrl === null)(
        "a claim that loses the payment to another claim still finds the account a supporter",
        async () => {
            const app = buildApp(new MemoryStorage())
            const user = await createUser()
            await createSupporterBadge()
            await createSupporterPayment(user.email, {
                createdAt: new Date("2026-12-01T00:00:00.000Z"),
                supporterExpiresAt: new Date("2099-01-01T00:00:00.000Z"),
            })
            const claim = () => postJson(app, "/v1/me/supporter/claim", user.id, {})

            const pool = getPgPool()
            const query = pool.query.bind(pool) as (...args: unknown[]) => Promise<unknown>
            let winner: Awaited<ReturnType<typeof claim>> | undefined
            let raced = false
            const spy = spyOn(pool, "query").mockImplementation((async (...args: unknown[]) => {
                if (!raced && String(args[0]).includes("FROM supporter_subscriptions")) {
                    raced = true
                    winner = await claim()
                }
                return query(...args)
            }) as never)
            try {
                const loser = await claim()
                expect(winner?.json.already_supporter).toBe(false)
                expect(loser.response.status).toBe(200)
                expect(loser.json.already_supporter).toBe(true)
            } finally {
                spy.mockRestore()
            }
            expect(await countSupporterBadges(user.id)).toBe(1)
        }
    )

    test.skipIf(liveDatabaseUrl === null)(
        "concurrent claims link the payment once and create a single badge row",
        async () => {
            const storage = new MemoryStorage()
            const app = buildApp(storage)
            const user = await createUser()
            await createSupporterBadge()
            const payment = await createSupporterPayment(user.email, {
                createdAt: new Date("2026-12-01T00:00:00.000Z"),
                supporterExpiresAt: new Date("2099-01-01T00:00:00.000Z"),
            })

            const results = await Promise.all([
                postJson(app, "/v1/me/supporter/claim", user.id, {}),
                postJson(app, "/v1/me/supporter/claim", user.id, {}),
            ])
            const winners = results.filter(
                (result) =>
                    result.response.status === 200 &&
                    result.json.already_supporter === false,
            )
            expect(winners).toHaveLength(1)
            const loser = results.find((result) => result !== winners[0])!
            if (loser.response.status === 200) {
                expect(loser.json.already_supporter).toBe(true)
            } else {
                expect(loser.response.status).toBe(422)
                expect(errorOf(loser.json).code).toBe("validation_failed")
            }

            expect(await getPaymentUserId(payment.id)).toBe(user.id)
            expect(await countSupporterBadges(user.id)).toBe(1)
            const userAfter = await getUserRow(user.id)
            expect(userAfter?.is_supporter).toBe(true)
        }
    )
})

function expectedClaimId(claimId: string): void {
    expect(claimId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    )
}
