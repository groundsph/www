import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test"
import crypto from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { Client } from "pg"
import { createApp } from "../../app"

const TEST_ROOT_CERT = `-----BEGIN CERTIFICATE-----
MIIBvzCCAWagAwIBAgIUKCg8KErT+L50C8JXYWsvqsrUG28wCgYIKoZIzj0EAwIw
PjEYMBYGA1UEAwwPVGVzdCBBcHBsZSBSb290MRUwEwYDVQQKDAxHcm91bmRzIFRl
c3QxCzAJBgNVBAYTAlVTMB4XDTI2MTIxOTAzMDU1N1oXDTQ2MTIxNDAzMDU1N1ow
PjEYMBYGA1UEAwwPVGVzdCBBcHBsZSBSb290MRUwEwYDVQQKDAxHcm91bmRzIFRl
c3QxCzAJBgNVBAYTAlVTMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEmTSHLWKZ
lPooNDSpbB3s3nst/0jz3gJrFteF2wR1eYGUPa8cprqBN7m61dxkenXidF8SnLjM
AK1/VrqUvUGXbqNCMEAwHQYDVR0OBBYEFFUFMi/4s3k6YXELTCeMzniGsfqVMA8G
A1UdEwEB/wQFMAMBAf8wDgYDVR0PAQH/BAQDAgEGMAoGCCqGSM49BAMCA0cAMEQC
IAdI8nUD4Ax4bPkSbkENj/VBO8wegoiSHEwg26zlevQTAiAB0Pwwjjt1YbW058J/
snTCa/y5iSY5mAPvrPvbBD+urg==
-----END CERTIFICATE-----`

const TEST_INTERMEDIATE_CERT = `-----BEGIN CERTIFICATE-----
MIIBqDCCAU+gAwIBAgIUeZbPen0NP2G31tpSqUvnMkVV/o8wCgYIKoZIzj0EAwIw
PjEYMBYGA1UEAwwPVGVzdCBBcHBsZSBSb290MRUwEwYDVQQKDAxHcm91bmRzIFRl
c3QxCzAJBgNVBAYTAlVTMB4XDTI2MTIxOTAzMDU1N1oXDTQ2MDIxNzAzMDU1N1ow
RjEgMB4GA1UEAwwXVGVzdCBBcHBsZSBJbnRlcm1lZGlhdGUxFTATBgNVBAoMDEdy
b3VuZHMgVGVzdDELMAkGA1UEBhMCVVMwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNC
AASSs3BP2X3NLKPHwyO9PRfTt5mfn9dZl1Tl/Cg5i8OZHDrHTKkjVglIyku9J2Ge
5EPo3ngVEGpcT79WUMAk/ZQVoyMwITAPBgNVHRMBAf8EBTADAQH/MA4GA1UdDwEB
/wQEAwIBBjAKBggqhkjOPQQDAgNHADBEAiBYmk1GHBELnXC7mBLFMqH/FJnig8k2
Z6IYbke8VnGwPAIgNu5T2TrZr6QRBaoYOlBSFgsQJQBYru+rMaelbpD6l6c=
-----END CERTIFICATE-----`

const TEST_LEAF_CERT = `-----BEGIN CERTIFICATE-----
MIIBqzCCAVCgAwIBAgIUN8qoUw2vNxSVpdMiCu8A9wtLkuUwCgYIKoZIzj0EAwIw
RjEgMB4GA1UEAwwXVGVzdCBBcHBsZSBJbnRlcm1lZGlhdGUxFTATBgNVBAoMDEdy
b3VuZHMgVGVzdDELMAkGA1UEBhMCVVMwHhcNMjYxMjE5MDMwNTU3WhcNNDQxMDA1
MDMwNTU3WjBCMRwwGgYDVQQDDBNUZXN0IEFwcCBTdG9yZSBMZWFmMRUwEwYDVQQK
DAxHcm91bmRzIFRlc3QxCzAJBgNVBAYTAlVTMFkwEwYHKoZIzj0CAQYIKoZIzj0D
AQcDQgAEhAgkXbjWYofMfOoaH05vIwE3uFjsSS/eAUdDbv1ScKKAuXx3MZfaCLoq
/H4QEbOh6bKAjgERq3SfEp8JvSspsKMgMB4wDAYDVR0TAQH/BAIwADAOBgNVHQ8B
Af8EBAMCB4AwCgYIKoZIzj0EAwIDSQAwRgIhAMhr+I5qTVHFT/MqIgaEPzLqQaUx
8NHe59glgxzamwXzAiEArNNkBQovoUoxMllihQVHniUkqM8sdhVgHY1dm1HWsrU=
-----END CERTIFICATE-----`

const TEST_LEAF_KEY = `-----BEGIN EC PRIVATE KEY-----
MHcCAQEEIDEO2SoMZRy+lhsUEs/uDjLjoxVJwYz+Ux7AwwPqSJPmoAoGCCqGSM49
AwEHoUQDQgAEhAgkXbjWYofMfOoaH05vIwE3uFjsSS/eAUdDbv1ScKKAuXx3MZfa
CLoq/H4QEbOh6bKAjgERq3SfEp8JvSspsA==
-----END EC PRIVATE KEY-----`

function loadDatabaseUrl(): string | null {
    if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL
    if (process.env.DATABASE_URL) return process.env.DATABASE_URL
    const envPath = resolve(import.meta.dir, "../../../../.env.local")
    if (!existsSync(envPath)) return null
    for (const line of readFileSync(envPath, "utf8").split("\n")) {
        const match = line.match(/^\s*DATABASE_URL\s*=\s*(.*?)\s*$/)
        if (!match) continue
        const value = match[1].replace(/^["']|["']$/g, "")
        if (value) {
            process.env.DATABASE_URL = value
            return value
        }
    }
    return null
}

const databaseUrl = loadDatabaseUrl()

async function reachable(url: string | null): Promise<boolean> {
    if (!url) return false
    const client = new Client({ connectionString: url, connectionTimeoutMillis: 1000 })
    try {
        await client.connect()
        await client.query("SELECT 1")
        return true
    } catch {
        return false
    } finally {
        await client.end().catch(() => {})
    }
}

const live = await reachable(databaseUrl)

function b64url(value: Buffer | string): string {
    return Buffer.from(value).toString("base64url")
}

function certDer(pem: string): string {
    const body = pem
        .replace(/-----BEGIN CERTIFICATE-----/g, "")
        .replace(/-----END CERTIFICATE-----/g, "")
        .replace(/\s+/g, "")
    return Buffer.from(body, "base64").toString("base64")
}

function signJws(
    payload: Record<string, unknown>,
    options: {
        key?: string
        certChain?: string[]
        header?: Record<string, unknown>
        tamperSignature?: boolean
    } = {},
): string {
    const header = {
        alg: "ES256",
        x5c: (options.certChain ?? [TEST_LEAF_CERT, TEST_INTERMEDIATE_CERT, TEST_ROOT_CERT]).map(
            certDer,
        ),
        ...(options.header ?? {}),
    }
    const signingInput = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`
    const signature = crypto.sign(
        "sha256",
        Buffer.from(signingInput),
        {
            key: options.key ?? TEST_LEAF_KEY,
            dsaEncoding: "ieee-p1363",
        },
    )
    if (options.tamperSignature) signature[0] ^= 0x01
    return `${signingInput}.${b64url(signature)}`
}

interface NotificationOptions {
    notificationUuid?: string
    notificationType?: string
    subtype?: string
    originalTransactionId: string
    transactionId?: string
    productId?: string
    appAccountToken?: string | null
    expiresDate?: number | null
    revocationDate?: number | null
    signedPayloadTampered?: boolean
    signedTransactionTampered?: boolean
    configured?: Record<string, unknown>
}

function signedNotification(options: NotificationOptions): { signedPayload: string; notificationUuid: string } {
    const notificationUuid = options.notificationUuid ?? crypto.randomUUID()
    const transaction: Record<string, unknown> = {
        transactionId: options.transactionId ?? `tx-${crypto.randomUUID()}`,
        originalTransactionId: options.originalTransactionId,
        bundleId: "ph.grounds.app",
        productId: options.productId ?? "ph.grounds.supporter.monthly",
        purchaseDate: Date.now() - 60_000,
        environment: "Production",
        type: "Auto-Renewable Subscription",
    }
    if (options.appAccountToken !== undefined && options.appAccountToken !== null) {
        transaction.appAccountToken = options.appAccountToken
    }
    if (options.expiresDate !== undefined && options.expiresDate !== null) {
        transaction.expiresDate = options.expiresDate
    }
    if (options.revocationDate !== undefined && options.revocationDate !== null) {
        transaction.revocationDate = options.revocationDate
    }
    let signedTransactionInfo = signJws(transaction)
    if (options.signedTransactionTampered) {
        const [header, payload] = signedTransactionInfo.split(".")
        const tamperedPayload = Buffer.from(
            JSON.stringify({ ...transaction, productId: "ph.grounds.tampered" }),
        ).toString("base64url")
        signedTransactionInfo = `${header}.${tamperedPayload}.${signedTransactionInfo.split(".")[2]}`
    }

    let signedPayload = signJws(
        {
            notificationType: options.notificationType ?? "SUBSCRIBED",
            subtype: options.subtype ?? "INITIAL_BUY",
            notificationUUID: notificationUuid,
            version: "2.0",
            signedDate: Date.now(),
            data: {
                appAppleId: 123456789,
                bundleId: "ph.grounds.app",
                environment: "Production",
                signedTransactionInfo,
            },
        },
        options.configured,
    )
    if (options.signedPayloadTampered) {
        const [header, payload, signature] = signedPayload.split(".")
        const decoded = JSON.parse(Buffer.from(payload, "base64url").toString()) as Record<
            string,
            unknown
        >
        decoded.notificationType = "DID_RENEW"
        signedPayload = `${header}.${b64url(JSON.stringify(decoded))}.${signature}`
    }
    return { signedPayload, notificationUuid }
}

function webhookRequest(signedPayload: string, path = "/v1/inbound/webhooks/app-store"): Request {
    return new Request(`http://localhost${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ signedPayload }),
    })
}

function buildApp(userId?: string) {
    return createApp({
        databaseUrl: databaseUrl!,
        entitlements: { appStoreRootCertificates: [TEST_ROOT_CERT] },
        identity: {
            resolveSession: async (request) => {
                const resolved = request.headers.get("x-test-user") ?? userId
                return resolved
                    ? {
                          id: `session-${resolved}`,
                          userId: resolved,
                          user: { id: resolved, email: null, name: null, image: null },
                      }
                    : null
            },
            loadProfile: async (id) => ({
                id,
                username: "tester",
                role: "user",
                isPrivate: false,
                profileCompleted: true,
                moderatorRegions: [],
            }),
        },
    })
}

function authedRequest(path: string, method = "GET", userId: string, body?: unknown): Request {
    return new Request(`http://localhost${path}`, {
        method,
        headers: {
            "x-test-user": userId,
            ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
}

interface EntitlementResponse {
    entitlements: Array<{
        id: string
        product_id: string
        source: string
        status: string
        expires_at: string | null
        revoked_at: string | null
    }>
    supporter: {
        is_supporter: boolean
        support_since: string | null
        supporter_expires_at: string | null
    }
}

describe.skipIf(!live)("entitlements and App Store webhook", () => {
    let client: Client
    const createdUsers: string[] = []
    const createdTransactions: string[] = []
    const createdNotificationUuids: string[] = []
    const createdTokens: string[] = []
    const createdPayments: string[] = []
    const createdExternalTransactionIds: string[] = []

    async function createUser(label: string): Promise<string> {
        const id = crypto.randomUUID()
        const username = `${label}_${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`
        await client.query(
            `INSERT INTO "user" (id, name, email, email_verified, username, created_at, updated_at)
             VALUES ($1, $2, $3, true, $4, now(), now())`,
            [id, label, `${username}@example.test`, username],
        )
        createdUsers.push(id)
        return id
    }

    function trackTransaction(id: string): string {
        createdTransactions.push(id)
        return id
    }

    function trackToken(token: string): string {
        createdTokens.push(token)
        return token
    }

    async function entitlementRows(userId?: string, originalTransactionId?: string) {
        if (originalTransactionId) {
            const result = await client.query(
                "SELECT * FROM entitlements WHERE original_transaction_id = $1",
                [originalTransactionId],
            )
            return result.rows as Array<Record<string, unknown>>
        }
        const result = await client.query(
            "SELECT * FROM entitlements WHERE user_id = $1 ORDER BY created_at",
            [userId],
        )
        return result.rows as Array<Record<string, unknown>>
    }

    beforeAll(async () => {
        client = new Client({ connectionString: databaseUrl! })
        await client.connect()
    })

    afterEach(async () => {
        if (createdNotificationUuids.length > 0) {
            await client.query(
                "DELETE FROM app_store_notifications WHERE notification_uuid = ANY($1::text[])",
                [createdNotificationUuids.splice(0)],
            )
        }
        if (createdTransactions.length > 0) {
            await client.query(
                "DELETE FROM entitlements WHERE original_transaction_id = ANY($1::text[])",
                [createdTransactions.splice(0)],
            )
        }
        if (createdTokens.length > 0) {
            const tokens = createdTokens.splice(0)
            await client.query(
                "DELETE FROM entitlements WHERE app_account_token = ANY($1::uuid[])",
                [tokens],
            )
            await client.query(
                "DELETE FROM entitlement_account_tokens WHERE id = ANY($1::uuid[])",
                [tokens],
            )
        }
        if (createdPayments.length > 0) {
            await client.query(
                "DELETE FROM supporter_subscriptions WHERE id = ANY($1::uuid[])",
                [createdPayments.splice(0)],
            )
        }
        if (createdExternalTransactionIds.length > 0) {
            await client.query(
                "DELETE FROM supporter_subscriptions WHERE external_transaction_id = ANY($1::text[])",
                [createdExternalTransactionIds.splice(0)],
            )
        }
        if (createdUsers.length > 0) {
            const users = createdUsers.splice(0)
            await client.query("DELETE FROM entitlements WHERE user_id = ANY($1::uuid[])", [
                users,
            ])
            await client.query("DELETE FROM user_badges WHERE user_id = ANY($1::uuid[])", [
                users,
            ])
            await client.query(
                "DELETE FROM supporter_subscriptions WHERE user_id = ANY($1::uuid[])",
                [users],
            )
            await client.query('DELETE FROM "user" WHERE id = ANY($1::uuid[])', [users])
        }
    })

    afterAll(async () => {
        await client.end()
    })

    test("an entitlement records its source, its product, its expiry and its revocation", async () => {
        const app = buildApp()
        const originalTransactionId = trackTransaction(`otx-${crypto.randomUUID()}`)
        const expiresAt = Date.UTC(2027, 0, 15, 0, 0, 0)
        const { signedPayload, notificationUuid } = signedNotification({
            originalTransactionId,
            expiresDate: expiresAt,
        })
        createdNotificationUuids.push(notificationUuid)

        const response = await app.handle(webhookRequest(signedPayload))
        expect(response.status).toBe(200)

        const [row] = await entitlementRows(undefined, originalTransactionId)
        expect(row).toBeDefined()
        expect(row.source).toBe("iap")
        expect(row.product_id).toBe("ph.grounds.supporter.monthly")
        expect(new Date(row.expires_at as string).toISOString()).toBe(
            new Date(expiresAt).toISOString(),
        )
        expect(row.revoked_at).toBeNull()

        const revokedAt = Date.UTC(2027, 0, 2, 0, 0, 0)
        const revocation = signedNotification({
            originalTransactionId,
            notificationType: "REFUND",
            expiresDate: expiresAt,
            revocationDate: revokedAt,
            notificationUuid: crypto.randomUUID(),
        })
        createdNotificationUuids.push(revocation.notificationUuid)
        const revokeResponse = await app.handle(webhookRequest(revocation.signedPayload))
        expect(revokeResponse.status).toBe(200)

        const [revokedRow] = await entitlementRows(undefined, originalTransactionId)
        expect(new Date(revokedRow.revoked_at as string).toISOString()).toBe(
            new Date(revokedAt).toISOString(),
        )
    })

    test("a purchase made before sign-in is attached to the account through the account token", async () => {
        const app = buildApp()
        const userId = await createUser("entitle_attach")

        const tokenResponse = await app.handle(
            new Request("http://localhost/v1/entitlements/account-token", { method: "POST" }),
        )
        expect(tokenResponse.status).toBe(200)
        const tokenBody = (await tokenResponse.json()) as { account_token: string }
        expect(typeof tokenBody.account_token).toBe("string")
        const accountToken = trackToken(tokenBody.account_token)

        const originalTransactionId = trackTransaction(`otx-${crypto.randomUUID()}`)
        const { signedPayload, notificationUuid } = signedNotification({
            originalTransactionId,
            appAccountToken: accountToken,
            expiresDate: Date.UTC(2027, 2, 1),
        })
        createdNotificationUuids.push(notificationUuid)
        const webhook = await app.handle(webhookRequest(signedPayload))
        expect(webhook.status).toBe(200)

        const [unattached] = await entitlementRows(undefined, originalTransactionId)
        expect(unattached).toBeDefined()
        expect(unattached.user_id).toBeNull()
        expect(unattached.app_account_token).toBe(accountToken)

        const before = await app.handle(authedRequest("/v1/me/entitlements", "GET", userId))
        expect(before.status).toBe(200)
        expect(((await before.json()) as EntitlementResponse).entitlements).toHaveLength(0)

        const attach = await app.handle(
            authedRequest("/v1/me/entitlements/attach", "POST", userId, {
                account_token: accountToken,
            }),
        )
        expect(attach.status).toBe(200)
        const attachBody = (await attach.json()) as { attached_count: number }
        expect(attachBody.attached_count).toBe(1)

        const [attached] = await entitlementRows(undefined, originalTransactionId)
        expect(attached.user_id).toBe(userId)

        const read = await app.handle(authedRequest("/v1/me/entitlements", "GET", userId))
        expect(read.status).toBe(200)
        const body = (await read.json()) as EntitlementResponse
        expect(body.entitlements).toHaveLength(1)
        expect(body.entitlements[0].product_id).toBe("ph.grounds.supporter.monthly")
        expect(body.entitlements[0].source).toBe("iap")
        expect(body.entitlements[0].status).toBe("active")
    })

    test("a store notification with an invalid signature is refused", async () => {
        const app = buildApp()
        const originalTransactionId = trackTransaction(`otx-${crypto.randomUUID()}`)

        const tamperedSignature = signedNotification({
            originalTransactionId,
            signedPayloadTampered: true,
        })
        createdNotificationUuids.push(tamperedSignature.notificationUuid)
        const tamperedResponse = await app.handle(
            webhookRequest(tamperedSignature.signedPayload),
        )
        expect(tamperedResponse.status).toBe(401)
        const tamperedBody = (await tamperedResponse.json()) as {
            error: { code: string }
        }
        expect(tamperedBody.error.code).toBe("unauthenticated")
        expect(await entitlementRows(undefined, originalTransactionId)).toHaveLength(0)

        const tamperedTransaction = signedNotification({
            originalTransactionId,
            signedTransactionTampered: true,
            notificationUuid: crypto.randomUUID(),
        })
        createdNotificationUuids.push(tamperedTransaction.notificationUuid)
        const transactionResponse = await app.handle(
            webhookRequest(tamperedTransaction.signedPayload),
        )
        expect(transactionResponse.status).toBe(401)
        expect(await entitlementRows(undefined, originalTransactionId)).toHaveLength(0)
    })

    test("a replayed notification does not extend an entitlement twice", async () => {
        const app = buildApp()
        const originalTransactionId = trackTransaction(`otx-${crypto.randomUUID()}`)
        const expiresAt = Date.UTC(2027, 5, 1)
        const { signedPayload, notificationUuid } = signedNotification({
            originalTransactionId,
            expiresDate: expiresAt,
        })
        createdNotificationUuids.push(notificationUuid)

        const first = await app.handle(webhookRequest(signedPayload))
        expect(first.status).toBe(200)
        const firstBody = (await first.json()) as { duplicate: boolean }
        expect(firstBody.duplicate).toBe(false)
        const [afterFirst] = await entitlementRows(undefined, originalTransactionId)
        expect(new Date(afterFirst.expires_at as string).toISOString()).toBe(
            new Date(expiresAt).toISOString(),
        )

        const replay = await app.handle(webhookRequest(signedPayload))
        expect(replay.status).toBe(200)
        const replayBody = (await replay.json()) as { duplicate: boolean }
        expect(replayBody.duplicate).toBe(true)

        const rows = await entitlementRows(undefined, originalTransactionId)
        expect(rows).toHaveLength(1)
        expect(new Date(rows[0].expires_at as string).toISOString()).toBe(
            new Date(expiresAt).toISOString(),
        )
        const notificationRows = await client.query(
            "SELECT count(*)::int AS count FROM app_store_notifications WHERE notification_uuid = $1",
            [notificationUuid],
        )
        expect(notificationRows.rows[0].count).toBe(1)
    })

    test("a revoked or expired entitlement is reflected in the read", async () => {
        const app = buildApp()
        const userId = await createUser("entitle_revoked")
        await client.query(
            "UPDATE \"user\" SET is_supporter = false WHERE id = $1",
            [userId],
        )

        const revokedTransactionId = trackTransaction(`otx-${crypto.randomUUID()}`)
        const active = signedNotification({
            originalTransactionId: revokedTransactionId,
            appAccountToken: null,
            expiresDate: Date.UTC(2027, 7, 1),
        })
        createdNotificationUuids.push(active.notificationUuid)
        expect((await app.handle(webhookRequest(active.signedPayload))).status).toBe(200)

        const [inserted] = await entitlementRows(undefined, revokedTransactionId)
        await client.query("UPDATE entitlements SET user_id = $1 WHERE id = $2", [
            userId,
            inserted.id,
        ])

        const expiredTransactionId = trackTransaction(`otx-${crypto.randomUUID()}`)
        const expired = signedNotification({
            originalTransactionId: expiredTransactionId,
            notificationType: "EXPIRED",
            expiresDate: Date.now() - 86_400_000,
        })
        createdNotificationUuids.push(expired.notificationUuid)
        expect((await app.handle(webhookRequest(expired.signedPayload))).status).toBe(200)
        const [expiredRow] = await entitlementRows(undefined, expiredTransactionId)
        await client.query("UPDATE entitlements SET user_id = $1 WHERE id = $2", [
            userId,
            expiredRow.id,
        ])

        const revocation = signedNotification({
            originalTransactionId: revokedTransactionId,
            notificationType: "REFUND",
            expiresDate: Date.UTC(2027, 7, 1),
            revocationDate: Date.UTC(2027, 3, 1),
        })
        createdNotificationUuids.push(revocation.notificationUuid)
        expect((await app.handle(webhookRequest(revocation.signedPayload))).status).toBe(200)

        const read = await app.handle(authedRequest("/v1/me/entitlements", "GET", userId))
        expect(read.status).toBe(200)
        const body = (await read.json()) as EntitlementResponse
        expect(body.entitlements).toHaveLength(2)
        const revoked = body.entitlements.find((item) => item.status === "revoked")
        const expiredItem = body.entitlements.find((item) => item.status === "expired")
        expect(revoked).toBeDefined()
        expect(revoked!.revoked_at).not.toBeNull()
        expect(expiredItem).toBeDefined()
        expect(expiredItem!.expires_at).not.toBeNull()
    }, 15_000)

    test("supporter status purchased outside the app is readable but not purchasable through the API", async () => {
        const app = buildApp()
        const userId = await createUser("entitle_external")
        const expiresAt = new Date(Date.UTC(2027, 10, 1))
        await client.query(
            `UPDATE "user"
             SET is_supporter = true, support_since = now(), supporter_expires_at = $2
             WHERE id = $1`,
            [userId, expiresAt],
        )
        const originalTransactionId = trackTransaction(`kofi-${crypto.randomUUID()}`)
        await client.query(
            `INSERT INTO entitlements
                (user_id, product_id, source, original_transaction_id, expires_at)
             VALUES ($1, 'grounds_supporter', 'kofi', $2, $3)`,
            [userId, originalTransactionId, expiresAt],
        )

        const read = await app.handle(authedRequest("/v1/me/entitlements", "GET", userId))
        expect(read.status).toBe(200)
        const body = (await read.json()) as EntitlementResponse
        expect(body.supporter.is_supporter).toBe(true)
        expect(new Date(body.supporter.supporter_expires_at!).toISOString()).toBe(
            expiresAt.toISOString(),
        )
        expect(body.entitlements).toHaveLength(1)
        expect(body.entitlements[0].source).toBe("kofi")
        expect(body.entitlements[0].status).toBe("active")

        const countBefore = (await entitlementRows(userId)).length
        for (const [path, payload] of [
            ["/v1/me/entitlements", { product_id: "grounds_supporter" }],
            ["/v1/entitlements", { product_id: "grounds_supporter" }],
            [
                "/v1/me/entitlements/purchase",
                { product_id: "grounds_supporter", source: "iap" },
            ],
        ] as const) {
            const response = await app.handle(
                authedRequest(path, "POST", userId, payload),
            )
            expect([404, 405]).toContain(response.status)
        }
        expect((await entitlementRows(userId)).length).toBe(countBefore)
    })

    test("historical kofi entitlements stay readable and buymeacoffee entitlements are accepted and returned", async () => {
        const app = buildApp()
        const userId = await createUser("entitle_sources")
        const supportSince = new Date(Date.UTC(2026, 0, 1, 0, 0, 0))
        const expiresAt = new Date(Date.UTC(2027, 10, 1, 0, 0, 0))
        await client.query(
            `UPDATE "user"
                SET is_supporter = true, support_since = $2, supporter_expires_at = $3
              WHERE id = $1`,
            [userId, supportSince, expiresAt],
        )
        const kofiTransactionId = trackTransaction(`kofi-${crypto.randomUUID()}`)
        const bmcTransactionId = trackTransaction(`bmc-${crypto.randomUUID()}`)
        await client.query(
            `INSERT INTO entitlements
                (user_id, product_id, source, original_transaction_id, expires_at)
             VALUES
                ($1, 'grounds_supporter', 'kofi', $2, $4),
                ($1, 'grounds_supporter', 'buymeacoffee', $3, $4)`,
            [userId, kofiTransactionId, bmcTransactionId, expiresAt],
        )

        const read = await app.handle(authedRequest("/v1/me/entitlements", "GET", userId))
        expect(read.status).toBe(200)
        const body = (await read.json()) as EntitlementResponse
        expect(body.supporter).toEqual({
            is_supporter: true,
            support_since: supportSince.toISOString(),
            supporter_expires_at: expiresAt.toISOString(),
        })
        expect(body.entitlements).toHaveLength(2)
        expect(body.entitlements.map((item) => item.source).sort()).toEqual([
            "buymeacoffee",
            "kofi",
        ])
        expect(body.entitlements.every((item) => item.status === "active")).toBe(true)
    })

    test("the supporter claim flow writes no entitlement rows", async () => {
        const app = buildApp()
        const userId = await createUser("entitle_claim")
        const accountRows = await client.query<{ email: string }>(
            'SELECT email FROM "user" WHERE id = $1',
            [userId],
        )
        const email = accountRows.rows[0]!.email
        const paymentId = crypto.randomUUID()
        const externalTransactionId = `bmc-${paymentId}`
        createdPayments.push(paymentId)
        createdExternalTransactionIds.push(externalTransactionId)
        await client.query(
            `INSERT INTO supporter_subscriptions
                (id, provider, external_transaction_id, email, from_name, amount, currency,
                 is_subscription, supporter_expires_at, created_at)
             VALUES ($1, 'buymeacoffee', $2, $3, 'Claimer', 10, 'USD', false, $4, now())`,
            [paymentId, externalTransactionId, email, new Date(Date.now() + 30 * 86_400_000)],
        )

        expect(await entitlementRows(userId)).toHaveLength(0)
        const claim = await app.handle(
            authedRequest("/v1/me/supporter/claim", "POST", userId, { email }),
        )
        expect(claim.status).toBe(200)
        const claimBody = (await claim.json()) as {
            success: boolean
            already_supporter: boolean
        }
        expect(claimBody.success).toBe(true)
        expect(claimBody.already_supporter).toBe(false)

        const rows = await client.query<{ count: number }>(
            `SELECT count(*)::int AS count
               FROM entitlements
              WHERE user_id = $1 OR original_transaction_id = $2`,
            [userId, externalTransactionId],
        )
        expect(rows.rows[0]?.count).toBe(0)
    })
})
