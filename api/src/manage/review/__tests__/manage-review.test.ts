import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { localDatabaseUrl } from "../../../__tests__/support"
import type { MediaObjectStorage } from "../../../media"

setDefaultTimeout(30_000)

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

const OWNERSHIP_PROOFS_BUCKET = "ownership-proofs"

async function reachable(url: string | null): Promise<string | null> {
    if (!url) return null
    try {
        const database = new URL(url).pathname.replace(/^\//, "")
        if (database === "groundsph") return null
    } catch {
        return null
    }
    const client = new Client({ connectionString: url, connectionTimeoutMillis: 2000 })
    try {
        await client.connect()
        await client.query("SELECT role, moderator_regions FROM \"user\" LIMIT 0")
        await client.query("SELECT 1 FROM cafes LIMIT 0")
        await client.query("SELECT 1 FROM cafe_claims LIMIT 0")
        await client.query("SELECT 1 FROM owner_verification_requests LIMIT 0")
        await client.query("SELECT 1 FROM mall_cafe_verifications LIMIT 0")
        await client.query("SELECT 1 FROM cafe_edit_suggestions LIMIT 0")
        await client.query("SELECT 1 FROM menu_item_suggestions LIMIT 0")
        await client.query("SELECT 1 FROM cafe_menu_items LIMIT 0")
        await client.query("SELECT 1 FROM notifications LIMIT 0")
        await client.query("SELECT 1 FROM system_logs LIMIT 0")
        return url
    } catch {
        return null
    } finally {
        await client.end().catch(() => {})
    }
}

const liveDatabaseUrl = await reachable(localDatabaseUrl())
if (liveDatabaseUrl) process.env.DATABASE_URL ??= liveDatabaseUrl
const { createApp } = await import("../../../app")
const { PROOF_URL_TTL_SECONDS } = await import("../../../owner-verification")

class MemoryStorage implements MediaObjectStorage {
    readonly signedCalls: Array<{ bucket: string; path: string; expiresIn: number }> = []

    async createPresignedUploadUrl() {
        return { success: true, signedUrl: "https://r2.test/put" }
    }

    async head() {
        return { success: true, exists: false }
    }

    async readPrefix() {
        return { success: false, error: "not used in this suite" }
    }

    async upload() {
        return { success: true, path: "x", url: "https://cdn.test/x" }
    }

    async delete() {
        return { success: true, deleted: 0 }
    }

    getPublicUrl(bucket: string, path: string) {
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

function buildApp(storage?: MemoryStorage) {
    return createApp({
        resolveSession: async (request) => {
            const id = request.headers.get("x-test-user")
            if (!id) return null
            return {
                id: `session-${id}`,
                userId: id,
                expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                user: {
                    id,
                    email: `${id}@example.test`,
                    name: "Test User",
                },
            }
        },
        storage,
    })
}

type App = ReturnType<typeof createApp>

async function request(
    app: App,
    method: string,
    path: string,
    options: { user?: string; body?: unknown } = {},
) {
    const headers: Record<string, string> = {}
    if (options.user) headers["x-test-user"] = options.user
    if (options.body !== undefined) headers["content-type"] = "application/json"
    const response = await app.handle(
        new Request(`http://localhost${path}`, {
            method,
            headers,
            body: options.body === undefined ? undefined : JSON.stringify(options.body),
        }),
    )
    const text = await response.text()
    let json: any = null
    try {
        json = text ? JSON.parse(text) : null
    } catch {
        json = text
    }
    return { response, json }
}

const createdUserIds: string[] = []
const createdCafeIds: string[] = []
const createdClaimIds: string[] = []
const createdVerificationIds: string[] = []
const createdMallIds: string[] = []
const createdSuggestionIds: string[] = []
const createdMenuSuggestionIds: string[] = []

async function withClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({ connectionString: liveDatabaseUrl! })
    await client.connect()
    try {
        return await fn(client)
    } finally {
        await client.end().catch(() => {})
    }
}

async function cleanup(): Promise<void> {
    if (!liveDatabaseUrl) return
    const userIds = createdUserIds.splice(0)
    const cafeIds = createdCafeIds.splice(0)
    const claimIds = createdClaimIds.splice(0)
    const verificationIds = createdVerificationIds.splice(0)
    const mallIds = createdMallIds.splice(0)
    const suggestionIds = createdSuggestionIds.splice(0)
    const menuSuggestionIds = createdMenuSuggestionIds.splice(0)
    await withClient(async (client) => {
        const entityIds = [
            ...claimIds,
            ...verificationIds,
            ...mallIds,
            ...suggestionIds,
            ...menuSuggestionIds,
        ]
        if (userIds.length > 0 || entityIds.length > 0) {
            await client.query(
                `DELETE FROM system_logs
                  WHERE user_id = ANY($1::uuid[])
                     OR entity_id = ANY($2::uuid[])`,
                [userIds, entityIds],
            )
        }
        if (userIds.length > 0) {
            await client.query(
                "DELETE FROM notifications WHERE user_id = ANY($1::uuid[])",
                [userIds],
            )
        }
        if (claimIds.length > 0) {
            await client.query("DELETE FROM cafe_claims WHERE id = ANY($1::uuid[])", [
                claimIds,
            ])
        }
        if (verificationIds.length > 0) {
            await client.query(
                "DELETE FROM owner_verification_requests WHERE id = ANY($1::uuid[])",
                [verificationIds],
            )
        }
        if (mallIds.length > 0) {
            await client.query(
                "DELETE FROM mall_cafe_verifications WHERE id = ANY($1::uuid[])",
                [mallIds],
            )
        }
        if (suggestionIds.length > 0) {
            await client.query(
                "DELETE FROM cafe_edit_suggestions WHERE id = ANY($1::uuid[])",
                [suggestionIds],
            )
        }
        if (menuSuggestionIds.length > 0) {
            await client.query(
                "DELETE FROM menu_item_suggestions WHERE id = ANY($1::uuid[])",
                [menuSuggestionIds],
            )
        }
        if (cafeIds.length > 0) {
            await client.query(
                "DELETE FROM cafe_menu_items WHERE cafe_id = ANY($1::uuid[])",
                [cafeIds],
            )
            await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [cafeIds])
        }
        if (userIds.length > 0) {
            await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [userIds])
        }
    })
}

afterEach(cleanup)

async function createUser(
    role: "user" | "writer" | "moderator" | "admin" = "user",
    regions: string[] = [],
    label = "review",
): Promise<string> {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO "user" (id, name, email, role, username, moderator_regions)
             VALUES ($1, $2, $3, $4, $5, $6::text[])`,
            [
                id,
                `${label} ${id.slice(0, 6)}`,
                `${label}-${id}@example.test`,
                role,
                `${label}_${id.replace(/-/g, "").slice(0, 12)}`,
                regions,
            ],
        )
    })
    createdUserIds.push(id)
    return id
}

interface CafeFixture {
    id: string
    slug: string
}

async function createCafe(
    options: {
        region?: string
        ownerIds?: string[]
        isClaimed?: boolean
        isVerified?: boolean
        isPublished?: boolean
        isMallCafe?: boolean
        mallStatus?: "pending" | "verified" | "rejected"
        name?: string
        description?: string | null
    } = {},
): Promise<CafeFixture> {
    const id = randomUUID()
    const slug = `review-cafe-${id.slice(0, 8)}`
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafes
                (id, name, slug, description, address_display, city_municipality,
                 province, region, price_level, owner_ids, is_claimed, is_verified,
                 is_published, is_mall_cafe, mall_verification_status)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::uuid[], $11, $12, $13, $14, $15)`,
            [
                id,
                options.name ?? `Cafe ${slug}`,
                slug,
                options.description ?? null,
                "123 Test Street",
                "Test City",
                "Test Province",
                options.region ?? "Metro Manila",
                "mid",
                options.ownerIds ?? [],
                options.isClaimed ?? false,
                options.isVerified ?? false,
                options.isPublished ?? true,
                options.isMallCafe ?? false,
                options.mallStatus ?? "pending",
            ],
        )
    })
    createdCafeIds.push(id)
    return { id, slug }
}

async function createClaim(options: {
    cafeId: string
    userId: string
    proofText?: string
    proofPath?: string
}): Promise<string> {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafe_claims
                (id, cafe_id, user_id, proof_text, proof_document_url, proof_document_urls, status, created_at)
             VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'pending', now())`,
            [
                id,
                options.cafeId,
                options.userId,
                options.proofText ?? "I own this cafe",
                options.proofPath ?? null,
                options.proofPath ? JSON.stringify([options.proofPath]) : null,
            ],
        )
    })
    createdClaimIds.push(id)
    return id
}

async function createVerification(options: {
    cafeId: string
    userId: string
    verificationType?: string
    proofPath?: string
}): Promise<string> {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO owner_verification_requests
                (id, cafe_id, user_id, verification_type, proof_urls, notes, status, created_at)
             VALUES ($1, $2, $3, $4, $5::text[], 'Please verify', 'pending', now())`,
            [
                id,
                options.cafeId,
                options.userId,
                options.verificationType ?? "document",
                options.proofPath ? [options.proofPath] : null,
            ],
        )
    })
    createdVerificationIds.push(id)
    return id
}

async function createMallVerification(options: {
    cafeId: string
    submittedBy: string
    proofPath?: string
}): Promise<string> {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO mall_cafe_verifications
                (id, cafe_id, submitted_by, verification_type, proof_document_url,
                 proof_document_urls, status, created_at, updated_at)
             VALUES ($1, $2, $3, 'owner', $4, $5::jsonb, 'pending', now(), now())`,
            [
                id,
                options.cafeId,
                options.submittedBy,
                options.proofPath ?? null,
                options.proofPath ? JSON.stringify([options.proofPath]) : null,
            ],
        )
    })
    createdMallIds.push(id)
    return id
}

async function createSuggestion(options: {
    cafeId: string
    userId: string
    changes: Record<string, unknown>
    images?: Record<string, unknown> | null
}): Promise<string> {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafe_edit_suggestions
                (id, cafe_id, user_id, suggested_changes, suggested_images, status, created_at, updated_at)
             VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, 'pending', now(), now())`,
            [
                id,
                options.cafeId,
                options.userId,
                JSON.stringify(options.changes),
                options.images ? JSON.stringify(options.images) : null,
            ],
        )
    })
    createdSuggestionIds.push(id)
    return id
}

async function createMenuSuggestion(options: {
    cafeId: string
    userId: string
    type?: "add" | "edit" | "remove"
    data: Record<string, unknown>
    batchId?: string | null
}): Promise<string> {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO menu_item_suggestions
                (id, cafe_id, user_id, type, suggested_data, status, batch_id, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5::jsonb, 'pending', $6, now(), now())`,
            [
                id,
                options.cafeId,
                options.userId,
                options.type ?? "add",
                JSON.stringify(options.data),
                options.batchId ?? null,
            ],
        )
    })
    createdMenuSuggestionIds.push(id)
    return id
}

async function readRow(table: string, id: string): Promise<Record<string, any> | null> {
    return withClient(async (client) => {
        const result = await client.query(`SELECT * FROM ${table} WHERE id = $1 LIMIT 1`, [id])
        return result.rows[0] ?? null
    })
}

async function readAuditLogs(entityId: string): Promise<Array<Record<string, any>>> {
    return withClient(async (client) => {
        const result = await client.query(
            "SELECT * FROM system_logs WHERE entity_id = $1 ORDER BY created_at DESC",
            [entityId],
        )
        return result.rows
    })
}

async function readNotifications(userId: string): Promise<Array<Record<string, any>>> {
    return withClient(async (client) => {
        const result = await client.query(
            "SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC",
            [userId],
        )
        return result.rows
    })
}

const describeDb = liveDatabaseUrl ? describe : describe.skip

describeDb("manage claims, verifications, mall verifications and suggestions", () => {
    test("a non-staff caller is refused every endpoint in this ticket", async () => {
        const app = buildApp()
        const plain = await createUser("user", [], "plain")
        const writer = await createUser("writer", [], "writer")
        const id = randomUUID()
        const endpoints: Array<{ method: string; path: string; body?: unknown }> = [
            { method: "GET", path: "/v1/manage/claims" },
            { method: "POST", path: `/v1/manage/claims/${id}/approve` },
            { method: "POST", path: `/v1/manage/claims/${id}/reject` },
            { method: "GET", path: `/v1/manage/claims/${id}/proof` },
            { method: "GET", path: "/v1/manage/verifications" },
            { method: "POST", path: `/v1/manage/verifications/${id}/approve` },
            { method: "POST", path: `/v1/manage/verifications/${id}/reject` },
            { method: "POST", path: `/v1/manage/verifications/${id}/email` },
            { method: "GET", path: "/v1/manage/mall-verifications" },
            { method: "POST", path: `/v1/manage/mall-verifications/${id}/approve` },
            { method: "POST", path: `/v1/manage/mall-verifications/${id}/reject` },
            { method: "GET", path: `/v1/manage/mall-verifications/${id}/proof` },
            { method: "GET", path: "/v1/manage/suggestions" },
            { method: "POST", path: `/v1/manage/suggestions/${id}/approve` },
            { method: "POST", path: `/v1/manage/suggestions/${id}/reject` },
            { method: "GET", path: "/v1/manage/menu-suggestions" },
            { method: "POST", path: `/v1/manage/menu-suggestions/${id}/approve` },
            { method: "POST", path: `/v1/manage/menu-suggestions/${id}/reject` },
            { method: "POST", path: `/v1/manage/menu-suggestions/batches/${id}/approve` },
            { method: "POST", path: `/v1/manage/menu-suggestions/batches/${id}/reject` },
        ]

        for (const endpoint of endpoints) {
            const anonymous = await request(app, endpoint.method, endpoint.path, {
                body: endpoint.body,
            })
            expect(anonymous.response.status, `anonymous ${endpoint.path}`).toBe(401)
            expect(anonymous.json.error.code).toBe("unauthenticated")

            for (const userId of [plain, writer]) {
                const refused = await request(app, endpoint.method, endpoint.path, {
                    user: userId,
                    body: endpoint.body,
                })
                expect(refused.response.status, `nonstaff ${endpoint.path}`).toBe(403)
                expect(refused.json.error.code).toBe("forbidden")
            }
        }
    })

    test("approving a suggestion applies only allowlisted fields and refuses ownership, verification, publication and claim fields", async () => {
        const app = buildApp()
        const admin = await createUser("admin", [], "suggadmin")
        const submitter = await createUser("user", [], "suggauthor")
        const cafe = await createCafe({ name: "Original Cafe", description: null })
        const suggestionId = await createSuggestion({
            cafeId: cafe.id,
            userId: submitter,
            changes: { description: "Suggested description" },
        })

        const forbiddenPayloads: Array<Record<string, unknown>> = [
            { is_verified: true },
            { isVerified: true },
            { owner_ids: [submitter] },
            { ownerIds: [submitter] },
            { is_published: false },
            { isPublished: false },
            { is_claimed: true },
            { isClaimed: true },
            { is_mall_cafe: true },
            { mall_verification_status: "verified" },
        ]

        for (const payload of forbiddenPayloads) {
            const refused = await request(
                app,
                "POST",
                `/v1/manage/suggestions/${suggestionId}/approve`,
                { user: admin, body: { apply_changes: { name: "Hijacked", ...payload } } },
            )
            expect(refused.response.status).toBe(422)
            expect(refused.json.error.code).toBe("validation_failed")

            const cafeRow = await readRow("cafes", cafe.id)
            expect(cafeRow?.name).toBe("Original Cafe")
            expect(cafeRow?.is_verified).toBe(false)
            expect(cafeRow?.is_published).toBe(true)
            expect(cafeRow?.is_claimed).toBe(false)
            expect(cafeRow?.owner_ids ?? []).not.toContain(submitter)
            expect((await readRow("cafe_edit_suggestions", suggestionId))?.status).toBe(
                "pending",
            )
        }

        const directForbidden = await request(
            app,
            "POST",
            `/v1/manage/suggestions/${suggestionId}/approve`,
            { user: admin, body: { is_verified: true } },
        )
        expect(directForbidden.response.status).toBe(422)

        const storedForbiddenId = await createSuggestion({
            cafeId: cafe.id,
            userId: submitter,
            changes: { name: "Stored Hijack", owner_ids: [submitter] },
        })
        const storedRefused = await request(
            app,
            "POST",
            `/v1/manage/suggestions/${storedForbiddenId}/approve`,
            { user: admin },
        )
        expect(storedRefused.response.status).toBe(422)
        expect((await readRow("cafes", cafe.id))?.name).toBe("Original Cafe")
        expect((await readRow("cafe_edit_suggestions", storedForbiddenId))?.status).toBe(
            "pending",
        )

        const approved = await request(
            app,
            "POST",
            `/v1/manage/suggestions/${suggestionId}/approve`,
            {
                user: admin,
                body: {
                    apply_changes: { description: "Approved description" },
                    admin_notes: "Looks right",
                },
            },
        )
        expect(approved.response.status).toBe(200)
        expect(approved.json.success).toBe(true)

        const cafeAfter = await readRow("cafes", cafe.id)
        expect(cafeAfter?.description).toBe("Approved description")
        expect(cafeAfter?.name).toBe("Original Cafe")
        expect(cafeAfter?.is_verified).toBe(false)
        expect(cafeAfter?.is_published).toBe(true)

        const suggestionAfter = await readRow("cafe_edit_suggestions", suggestionId)
        expect(suggestionAfter?.status).toBe("approved")
        expect(suggestionAfter?.reviewed_by).toBe(admin)
        expect(suggestionAfter?.reviewed_at).toBeTruthy()

        const audit = await readAuditLogs(suggestionId)
        expect(audit.some((entry) => entry.action === "approve" && entry.user_id === admin)).toBe(
            true,
        )
        const notifications = await readNotifications(submitter)
        expect(notifications.length).toBeGreaterThan(0)
    })

    test("a menu suggestion batch is approved or rejected as one decision, not item by item", async () => {
        const app = buildApp()
        const admin = await createUser("admin", [], "batchadmin")
        const submitter = await createUser("user", [], "batchsubmitter")
        const approvedCafe = await createCafe()
        const rejectedCafe = await createCafe()
        const approvedBatchId = randomUUID()
        const rejectedBatchId = randomUUID()

        for (let i = 0; i < 3; i += 1) {
            await createMenuSuggestion({
                cafeId: approvedCafe.id,
                userId: submitter,
                type: "add",
                data: { name: `Approved ${i}`, category: "Coffee", price: 150 },
                batchId: approvedBatchId,
            })
        }
        for (let i = 0; i < 2; i += 1) {
            await createMenuSuggestion({
                cafeId: rejectedCafe.id,
                userId: submitter,
                type: "add",
                data: { name: `Rejected ${i}`, category: "Coffee", price: 140 },
                batchId: rejectedBatchId,
            })
        }

        const approved = await request(
            app,
            "POST",
            `/v1/manage/menu-suggestions/batches/${approvedBatchId}/approve`,
            { user: admin },
        )
        expect(approved.response.status).toBe(200)
        expect(approved.json.approved).toBe(3)

        const approvedRows = await withClient(async (client) => {
            const suggestions = await client.query(
                "SELECT status FROM menu_item_suggestions WHERE batch_id = $1",
                [approvedBatchId],
            )
            const items = await client.query(
                "SELECT name FROM cafe_menu_items WHERE cafe_id = $1 ORDER BY name",
                [approvedCafe.id],
            )
            return { suggestions: suggestions.rows, items: items.rows }
        })
        expect(approvedRows.suggestions.every((row: any) => row.status === "approved")).toBe(true)
        expect(approvedRows.items.map((row: any) => row.name)).toEqual([
            "Approved 0",
            "Approved 1",
            "Approved 2",
        ])

        const rejected = await request(
            app,
            "POST",
            `/v1/manage/menu-suggestions/batches/${rejectedBatchId}/reject`,
            { user: admin, body: { admin_notes: "Unreadable photo" } },
        )
        expect(rejected.response.status).toBe(200)
        expect(rejected.json.rejected).toBe(2)

        const rejectedRows = await withClient(async (client) => {
            const suggestions = await client.query(
                "SELECT status, admin_notes FROM menu_item_suggestions WHERE batch_id = $1",
                [rejectedBatchId],
            )
            const items = await client.query(
                "SELECT count(*)::int AS count FROM cafe_menu_items WHERE cafe_id = $1",
                [rejectedCafe.id],
            )
            return { suggestions: suggestions.rows, itemCount: items.rows[0].count }
        })
        expect(rejectedRows.suggestions).toHaveLength(2)
        expect(
            rejectedRows.suggestions.every(
                (row: any) => row.status === "rejected" && row.admin_notes === "Unreadable photo",
            ),
        ).toBe(true)
        expect(rejectedRows.itemCount).toBe(0)

        expect((await readAuditLogs(approvedBatchId)).some((row) => row.action === "approve")).toBe(
            true,
        )
        expect((await readAuditLogs(rejectedBatchId)).some((row) => row.action === "reject")).toBe(
            true,
        )
    })

    test("a moderator is refused a queue item outside their assigned regions", async () => {
        const app = buildApp()
        const moderator = await createUser("moderator", ["Metro Manila"], "regionmod")
        const claimant = await createUser("user", [], "claimant")
        const manilaCafe = await createCafe({ region: "Metro Manila" })
        const cebuCafe = await createCafe({ region: "Central Visayas" })

        const manilaClaim = await createClaim({ cafeId: manilaCafe.id, userId: claimant })
        const cebuClaim = await createClaim({ cafeId: cebuCafe.id, userId: claimant })
        const manilaVerification = await createVerification({
            cafeId: manilaCafe.id,
            userId: claimant,
        })
        const cebuVerification = await createVerification({
            cafeId: cebuCafe.id,
            userId: claimant,
        })
        const manilaMall = await createMallVerification({
            cafeId: manilaCafe.id,
            submittedBy: claimant,
        })
        const cebuMall = await createMallVerification({
            cafeId: cebuCafe.id,
            submittedBy: claimant,
        })
        const manilaSuggestion = await createSuggestion({
            cafeId: manilaCafe.id,
            userId: claimant,
            changes: { description: "Manila suggestion" },
        })
        const cebuSuggestion = await createSuggestion({
            cafeId: cebuCafe.id,
            userId: claimant,
            changes: { description: "Cebu suggestion" },
        })
        const manilaMenuSuggestion = await createMenuSuggestion({
            cafeId: manilaCafe.id,
            userId: claimant,
            data: { name: "Manila Latte", category: "Coffee", price: 150 },
        })
        const cebuMenuSuggestion = await createMenuSuggestion({
            cafeId: cebuCafe.id,
            userId: claimant,
            data: { name: "Cebu Latte", category: "Coffee", price: 140 },
        })
        const cebuBatchId = randomUUID()
        await createMenuSuggestion({
            cafeId: cebuCafe.id,
            userId: claimant,
            data: { name: "Cebu Batch", category: "Coffee", price: 145 },
            batchId: cebuBatchId,
        })

        const claimsList = await request(app, "GET", "/v1/manage/claims", {
            user: moderator,
        })
        expect(claimsList.response.status).toBe(200)
        const claimIds = (claimsList.json.data as Array<{ id: string }>).map((row) => row.id)
        expect(claimIds).toContain(manilaClaim)
        expect(claimIds).not.toContain(cebuClaim)

        const verificationList = await request(app, "GET", "/v1/manage/verifications", {
            user: moderator,
        })
        expect(verificationList.response.status).toBe(200)
        const verificationIds = (verificationList.json.data as Array<{ id: string }>).map(
            (row) => row.id,
        )
        expect(verificationIds).toContain(manilaVerification)
        expect(verificationIds).not.toContain(cebuVerification)

        const mallList = await request(app, "GET", "/v1/manage/mall-verifications", {
            user: moderator,
        })
        expect(mallList.response.status).toBe(200)
        const mallIds = (mallList.json.data as Array<{ id: string }>).map((row) => row.id)
        expect(mallIds).toContain(manilaMall)
        expect(mallIds).not.toContain(cebuMall)

        const suggestionList = await request(app, "GET", "/v1/manage/suggestions", {
            user: moderator,
        })
        expect(suggestionList.response.status).toBe(200)
        const suggestionIds = (suggestionList.json.data as Array<{ id: string }>).map(
            (row) => row.id,
        )
        expect(suggestionIds).toContain(manilaSuggestion)
        expect(suggestionIds).not.toContain(cebuSuggestion)

        const menuList = await request(app, "GET", "/v1/manage/menu-suggestions", {
            user: moderator,
        })
        expect(menuList.response.status).toBe(200)
        const menuIds = (menuList.json.data as Array<{ id: string }>).map((row) => row.id)
        expect(menuIds).toContain(manilaMenuSuggestion)
        expect(menuIds).not.toContain(cebuMenuSuggestion)

        const missing = await request(
            app,
            "POST",
            `/v1/manage/claims/${randomUUID()}/approve`,
            { user: moderator },
        )
        expect(missing.response.status).toBe(404)

        const outsideActions: Array<{ method: string; path: string; body?: unknown }> = [
            { method: "POST", path: `/v1/manage/claims/${cebuClaim}/approve` },
            { method: "POST", path: `/v1/manage/claims/${cebuClaim}/reject` },
            { method: "POST", path: `/v1/manage/verifications/${cebuVerification}/approve` },
            { method: "POST", path: `/v1/manage/verifications/${cebuVerification}/reject` },
            { method: "POST", path: `/v1/manage/verifications/${cebuVerification}/email` },
            { method: "POST", path: `/v1/manage/mall-verifications/${cebuMall}/approve` },
            { method: "POST", path: `/v1/manage/mall-verifications/${cebuMall}/reject` },
            {
                method: "POST",
                path: `/v1/manage/suggestions/${cebuSuggestion}/approve`,
                body: { apply_changes: { description: "Nope" } },
            },
            { method: "POST", path: `/v1/manage/suggestions/${cebuSuggestion}/reject` },
            { method: "POST", path: `/v1/manage/menu-suggestions/${cebuMenuSuggestion}/approve` },
            { method: "POST", path: `/v1/manage/menu-suggestions/${cebuMenuSuggestion}/reject` },
            {
                method: "POST",
                path: `/v1/manage/menu-suggestions/batches/${cebuBatchId}/approve`,
            },
            {
                method: "POST",
                path: `/v1/manage/menu-suggestions/batches/${cebuBatchId}/reject`,
            },
        ]

        for (const action of outsideActions) {
            const refused = await request(app, action.method, action.path, {
                user: moderator,
                body: action.body,
            })
            expect(refused.response.status, action.path).toBe(404)
            expect(refused.json.error).toEqual(missing.json.error)
        }

        expect((await readRow("cafe_claims", cebuClaim))?.status).toBe("pending")
        expect((await readRow("owner_verification_requests", cebuVerification))?.status).toBe(
            "pending",
        )
        expect((await readRow("mall_cafe_verifications", cebuMall))?.status).toBe("pending")
        expect((await readRow("cafe_edit_suggestions", cebuSuggestion))?.status).toBe("pending")
        expect((await readRow("menu_item_suggestions", cebuMenuSuggestion))?.status).toBe(
            "pending",
        )

        const insideApprove = await request(
            app,
            "POST",
            `/v1/manage/claims/${manilaClaim}/approve`,
            { user: moderator },
        )
        expect(insideApprove.response.status).toBe(200)
    })

    test("approving a claim transfers ownership and records the decision", async () => {
        const app = buildApp()
        const admin = await createUser("admin", [], "claimadmin")
        const claimant = await createUser("user", [], "claimapprove")
        const cafe = await createCafe({ ownerIds: [], isClaimed: false })
        const claimId = await createClaim({ cafeId: cafe.id, userId: claimant })
        const rejectCafe = await createCafe({ ownerIds: [], isClaimed: false })
        const rejectedClaimId = await createClaim({ cafeId: rejectCafe.id, userId: claimant })

        const approved = await request(app, "POST", `/v1/manage/claims/${claimId}/approve`, {
            user: admin,
            body: { admin_notes: "Proof matched" },
        })
        expect(approved.response.status).toBe(200)
        expect(approved.json.success).toBe(true)

        const claimRow = await readRow("cafe_claims", claimId)
        expect(claimRow?.status).toBe("approved")
        expect(claimRow?.admin_notes).toBe("Proof matched")
        expect(claimRow?.reviewed_by).toBe(admin)
        expect(claimRow?.reviewed_at).toBeTruthy()

        const cafeRow = await readRow("cafes", cafe.id)
        expect(cafeRow?.owner_ids).toContain(claimant)
        expect(cafeRow?.is_claimed).toBe(true)

        const audit = await readAuditLogs(claimId)
        expect(audit.some((row) => row.action === "approve" && row.user_id === admin)).toBe(true)

        const notifications = await readNotifications(claimant)
        expect(notifications.length).toBeGreaterThan(0)

        const rejected = await request(
            app,
            "POST",
            `/v1/manage/claims/${rejectedClaimId}/reject`,
            { user: admin, body: { reason: "Documents unreadable" } },
        )
        expect(rejected.response.status).toBe(200)
        const rejectedRow = await readRow("cafe_claims", rejectedClaimId)
        expect(rejectedRow?.status).toBe("rejected")
        expect(rejectedRow?.admin_notes).toBe("Documents unreadable")
        expect((await readRow("cafes", rejectCafe.id))?.owner_ids ?? []).not.toContain(claimant)
    })

    test("verification and mall verification decisions apply the reviewed fact and notify the submitter", async () => {
        const app = buildApp()
        const admin = await createUser("admin", [], "verifadmin")
        const applicant = await createUser("user", [], "verifuser")
        const cafe = await createCafe({ isClaimed: false, isVerified: false })
        const verificationId = await createVerification({
            cafeId: cafe.id,
            userId: applicant,
        })

        const approved = await request(
            app,
            "POST",
            `/v1/manage/verifications/${verificationId}/approve`,
            { user: admin },
        )
        expect(approved.response.status).toBe(200)
        const verificationRow = await readRow("owner_verification_requests", verificationId)
        expect(verificationRow?.status).toBe("approved")
        expect(verificationRow?.reviewed_by).toBe(admin)
        const cafeRow = await readRow("cafes", cafe.id)
        expect(cafeRow?.owner_ids).toContain(applicant)
        expect(cafeRow?.is_claimed).toBe(true)
        expect(cafeRow?.is_verified).toBe(true)

        const emailed = await request(
            app,
            "POST",
            `/v1/manage/verifications/${verificationId}/email`,
            { user: admin },
        )
        expect(emailed.response.status).toBe(200)
        expect((await readNotifications(applicant)).length).toBeGreaterThan(0)

        const mallCafe = await createCafe({ isMallCafe: false, mallStatus: "pending" })
        const mallId = await createMallVerification({
            cafeId: mallCafe.id,
            submittedBy: applicant,
        })
        const mallApproved = await request(
            app,
            "POST",
            `/v1/manage/mall-verifications/${mallId}/approve`,
            { user: admin },
        )
        expect(mallApproved.response.status).toBe(200)
        const mallRow = await readRow("mall_cafe_verifications", mallId)
        expect(mallRow?.status).toBe("verified")
        const mallCafeRow = await readRow("cafes", mallCafe.id)
        expect(mallCafeRow?.is_mall_cafe).toBe(true)
        expect(mallCafeRow?.mall_verification_status).toBe("verified")

        const rejectedMallCafe = await createCafe({ isMallCafe: false, mallStatus: "pending" })
        const rejectedMallId = await createMallVerification({
            cafeId: rejectedMallCafe.id,
            submittedBy: applicant,
        })
        const mallRejected = await request(
            app,
            "POST",
            `/v1/manage/mall-verifications/${rejectedMallId}/reject`,
            { user: admin, body: { reason: "Not a mall unit" } },
        )
        expect(mallRejected.response.status).toBe(200)
        expect((await readRow("mall_cafe_verifications", rejectedMallId))?.status).toBe(
            "rejected",
        )
        expect((await readRow("cafes", rejectedMallCafe.id))?.mall_verification_status).toBe(
            "rejected",
        )
    })

    test("proof documents are readable only through a short-lived signed address issued to staff", async () => {
        const storage = new MemoryStorage()
        const app = buildApp(storage)
        const admin = await createUser("admin", [], "proofadmin")
        const outsider = await createUser("user", [], "proofoutsider")
        const moderator = await createUser("moderator", ["Central Visayas"], "proofmod")
        const claimant = await createUser("user", [], "proofclaimant")
        const cafe = await createCafe({ region: "Metro Manila" })
        const proofPath = `${claimant}/${randomUUID()}.pdf`
        const claimId = await createClaim({
            cafeId: cafe.id,
            userId: claimant,
            proofPath,
        })
        const verificationId = await createVerification({
            cafeId: cafe.id,
            userId: claimant,
            proofPath,
        })
        const mallId = await createMallVerification({
            cafeId: cafe.id,
            submittedBy: claimant,
            proofPath,
        })

        for (const path of [
            `/v1/manage/claims/${claimId}/proof`,
            `/v1/manage/verifications/${verificationId}/proof`,
            `/v1/manage/mall-verifications/${mallId}/proof`,
        ]) {
            const anonymous = await request(app, "GET", path)
            expect(anonymous.response.status).toBe(401)

            const nonStaff = await request(app, "GET", path, { user: outsider })
            expect(nonStaff.response.status).toBe(403)

            const outsideRegion = await request(app, "GET", path, { user: moderator })
            expect(outsideRegion.response.status).toBe(404)

            const staff = await request(app, "GET", path, { user: admin })
            expect(staff.response.status).toBe(200)
            expect(staff.json.url).toBe(
                `https://signed.test/${OWNERSHIP_PROOFS_BUCKET}/${proofPath}?X-Amz-Expires=${PROOF_URL_TTL_SECONDS}&X-Amz-Signature=test`,
            )
            expect(Date.parse(String(staff.json.expires_at))).toBeGreaterThan(Date.now())
        }

        expect(PROOF_URL_TTL_SECONDS).toBeGreaterThan(0)
        expect(PROOF_URL_TTL_SECONDS).toBeLessThanOrEqual(15 * 60)
        expect(storage.signedCalls.map((call) => call.path)).toEqual([
            proofPath,
            proofPath,
            proofPath,
        ])

        const claimsList = await request(app, "GET", "/v1/manage/claims", { user: admin })
        expect(claimsList.response.status).toBe(200)
        expect(JSON.stringify(claimsList.json)).not.toContain(proofPath)
        const mallList = await request(app, "GET", "/v1/manage/mall-verifications", {
            user: admin,
        })
        expect(mallList.response.status).toBe(200)
        expect(JSON.stringify(mallList.json)).not.toContain(proofPath)
    })
})
