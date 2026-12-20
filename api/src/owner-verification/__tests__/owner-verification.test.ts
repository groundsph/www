import { afterEach, describe, expect, test } from "bun:test"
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
const createdKofiTransactionIds: string[] = []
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
    } = {},
): Promise<{ id: string }> {
    const id = crypto.randomUUID()
    const transactionId = `test-${id}`
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO supporter_subscriptions
                (id, kofi_transaction_id, email, from_name, amount, currency, is_subscription)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [
                id,
                transactionId,
                email,
                "Test Supporter",
                options.amount ?? 10,
                options.currency ?? "USD",
                options.isSubscription ?? false,
            ],
        )
    })
    createdKofiTransactionIds.push(transactionId)
    return { id }
}

async function createSupporterBadge(): Promise<string> {
    const id = crypto.randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO badge_definitions
                (id, name, description, image_url, category, rarity)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
                id,
                "Grounds Supporter",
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
        createdKofiTransactionIds.length === 0 &&
        createdBadgeIds.length === 0
    ) {
        return
    }
    await withClient(async (client) => {
        if (createdKofiTransactionIds.length > 0) {
            await client.query(
                "DELETE FROM supporter_subscriptions WHERE kofi_transaction_id = ANY($1::text[])",
                [createdKofiTransactionIds],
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
    createdKofiTransactionIds.length = 0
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
        },
        30_000,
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
        },
        30_000,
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
        },
        30_000,
    )

    test.skipIf(liveDatabaseUrl === null)(
        "claiming supporter status requires proof the caller owns the payment; supplying another person's address is refused",
        async () => {
            const storage = new MemoryStorage()
            const app = buildApp(storage)
            const attacker = await createUser()
            const victimEmail = `victim-${crypto.randomUUID()}@example.test`
            const victimPayment = await createSupporterPayment(victimEmail, {
                amount: 10,
                currency: "USD",
            })
            await createSupporterBadge()

            const before = await getJson(
                app,
                "/v1/me/supporter/claim",
                attacker.id,
            )
            expect(before.response.status).toBe(200)
            expect(before.json.is_supporter).toBe(false)
            expect(before.json.claim_email).toBe(attacker.email)
            expect(before.json.can_claim).toBe(false)

            for (const body of [
                { kofi_email: victimEmail },
                { email: victimEmail },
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

            const afterRefusal = await withClient(async (client) => {
                const payment = await client.query(
                    "SELECT user_id FROM supporter_subscriptions WHERE id = $1",
                    [victimPayment.id],
                )
                const userRow = await client.query(
                    "SELECT is_supporter FROM \"user\" WHERE id = $1",
                    [attacker.id],
                )
                return {
                    paymentUserId: payment.rows[0]?.user_id ?? null,
                    isSupporter: userRow.rows[0]?.is_supporter ?? null,
                }
            })
            expect(afterRefusal.paymentUserId).toBeNull()
            expect(afterRefusal.isSupporter).toBe(false)

            const ownPayment = await createSupporterPayment(attacker.email, {
                amount: 10,
                currency: "USD",
            })

            const eligible = await getJson(
                app,
                "/v1/me/supporter/claim",
                attacker.id,
            )
            expect(eligible.response.status).toBe(200)
            expect(eligible.json.can_claim).toBe(true)

            const beforeClaimMs = Date.now()
            const claimed = await postJson(
                app,
                "/v1/me/supporter/claim",
                attacker.id,
                { kofi_email: attacker.email },
            )
            expect(claimed.response.status).toBe(200)
            expect(claimed.json.success).toBe(true)
            expect(claimed.json.already_supporter).toBe(false)
            expect(claimed.json.is_lifetime).toBe(false)
            expect(claimed.json.badge_awarded).toBe(true)
            const expiresAt = Date.parse(String(claimed.json.supporter_expires_at))
            const thirtyDays = 30 * 86_400_000
            expect(expiresAt).toBeGreaterThanOrEqual(beforeClaimMs + thirtyDays - 5000)
            expect(expiresAt).toBeLessThanOrEqual(Date.now() + thirtyDays + 5000)

            const linked = await withClient(async (client) => {
                const payment = await client.query(
                    "SELECT user_id FROM supporter_subscriptions WHERE id = $1",
                    [ownPayment.id],
                )
                const victim = await client.query(
                    "SELECT user_id FROM supporter_subscriptions WHERE id = $1",
                    [victimPayment.id],
                )
                const badges = await client.query(
                    `SELECT count(*)::int AS count
                       FROM user_badges ub
                       JOIN badge_definitions bd ON bd.id = ub.badge_id
                      WHERE ub.user_id = $1 AND bd.name = $2`,
                    [attacker.id, "Grounds Supporter"],
                )
                return {
                    ownPaymentUserId: payment.rows[0]?.user_id ?? null,
                    victimPaymentUserId: victim.rows[0]?.user_id ?? null,
                    badgeCount: badges.rows[0]?.count ?? 0,
                }
            })
            expect(linked.ownPaymentUserId).toBe(attacker.id)
            expect(linked.victimPaymentUserId).toBeNull()
            expect(linked.badgeCount).toBeGreaterThanOrEqual(1)

            const userAfter = await getUserRow(attacker.id)
            expect(userAfter?.is_supporter).toBe(true)
            expect(userAfter?.support_since).toBeTruthy()
            expect(
                new Date(
                    userAfter?.supporter_expires_at as Date | string,
                ).getTime(),
            ).toBe(expiresAt)

            const claimedAgain = await postJson(
                app,
                "/v1/me/supporter/claim",
                attacker.id,
                {},
            )
            expect(claimedAgain.response.status).toBe(200)
            expect(claimedAgain.json.already_supporter).toBe(true)

            const after = await getJson(
                app,
                "/v1/me/supporter/claim",
                attacker.id,
            )
            expect(after.json.is_supporter).toBe(true)
            expect(after.json.can_claim).toBe(false)

            const lifetimeUser = await createUser()
            await createSupporterPayment(lifetimeUser.email, {
                amount: 50,
                currency: "USD",
            })
            const lifetimeClaim = await postJson(
                app,
                "/v1/me/supporter/claim",
                lifetimeUser.id,
                {},
            )
            expect(lifetimeClaim.response.status).toBe(200)
            expect(lifetimeClaim.json.is_lifetime).toBe(true)
            expect(lifetimeClaim.json.supporter_expires_at).toBeNull()
        },
        30_000,
    )
})

function expectedClaimId(claimId: string): void {
    expect(claimId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    )
}
