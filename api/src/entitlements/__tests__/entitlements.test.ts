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

const APP_STORE_BUNDLE_ID = "com.groundsph.app"
const APP_STORE_MONTHLY_PRODUCT_ID = "com.groundsph.app.supporter.monthly"
const APP_STORE_ONE_MONTH_PRODUCT_ID = "com.groundsph.app.supporter.onemonth"

interface NotificationOptions {
    notificationUuid?: string
    notificationType?: string
    subtype?: string | null
    originalTransactionId: string
    transactionId?: string
    bundleId?: string
    noticeBundleId?: string
    transactionBundleId?: string
    productId?: string
    environment?: string
    noticeEnvironment?: string
    transactionEnvironment?: string
    omitTransaction?: boolean
    appAccountToken?: string | null
    expiresDate?: number | null
    gracePeriodExpiresDate?: number | null
    notificationSignedDate?: number | null
    purchaseDate?: number | null
    signedTransactionDate?: number | null
    revocationDate?: number | null
    /** Apple's `price` field, in milliunits of the currency (149000 = ₱149). */
    price?: number | null
    currency?: string | null
    signedPayloadTampered?: boolean
    signedTransactionTampered?: boolean
    configured?: Record<string, unknown>
}

function transactionRecord(options: NotificationOptions): Record<string, unknown> {
    const bundleId = options.bundleId ?? APP_STORE_BUNDLE_ID
    const environment = options.environment ?? "Production"
    const transaction: Record<string, unknown> = {
        transactionId: options.transactionId ?? `tx-${crypto.randomUUID()}`,
        originalTransactionId: options.originalTransactionId,
        bundleId: options.transactionBundleId ?? bundleId,
        productId: options.productId ?? APP_STORE_MONTHLY_PRODUCT_ID,
        purchaseDate: options.purchaseDate ?? Date.now() - 60_000,
        environment: options.transactionEnvironment ?? environment,
        type: "Auto-Renewable Subscription",
    }
    if (options.appAccountToken !== undefined && options.appAccountToken !== null) {
        transaction.appAccountToken = options.appAccountToken
    }
    if (options.expiresDate !== undefined && options.expiresDate !== null) {
        transaction.expiresDate = options.expiresDate
    }
    if (
        options.gracePeriodExpiresDate !== undefined &&
        options.gracePeriodExpiresDate !== null
    ) {
        transaction.gracePeriodExpiresDate = options.gracePeriodExpiresDate
    }
    if (options.revocationDate !== undefined && options.revocationDate !== null) {
        transaction.revocationDate = options.revocationDate
    }
    if (options.signedTransactionDate !== undefined && options.signedTransactionDate !== null) {
        transaction.signedDate = options.signedTransactionDate
    }
    if (options.price !== undefined && options.price !== null) {
        transaction.price = options.price
    }
    if (options.currency !== undefined && options.currency !== null) {
        transaction.currency = options.currency
    }
    return transaction
}

function signedTransactionJws(options: NotificationOptions): string {
    return signJws(transactionRecord(options))
}

function signedNotification(options: NotificationOptions): { signedPayload: string; notificationUuid: string } {
    const notificationUuid = options.notificationUuid ?? crypto.randomUUID()
    const bundleId = options.bundleId ?? APP_STORE_BUNDLE_ID
    const environment = options.environment ?? "Production"
    const transaction = transactionRecord(options)
    let signedTransactionInfo = signJws(transaction)
    if (options.signedTransactionTampered) {
        const [header] = signedTransactionInfo.split(".")
        const tamperedPayload = Buffer.from(
            JSON.stringify({ ...transaction, productId: "com.groundsph.tampered" }),
        ).toString("base64url")
        signedTransactionInfo = `${header}.${tamperedPayload}.${signedTransactionInfo.split(".")[2]}`
    }

    const data: Record<string, unknown> = {
        appAppleId: 123456789,
        bundleId: options.noticeBundleId ?? bundleId,
        environment: options.noticeEnvironment ?? environment,
    }
    if (!options.omitTransaction) data.signedTransactionInfo = signedTransactionInfo

    let signedPayload = signJws(
        {
            notificationType: options.notificationType ?? "SUBSCRIBED",
            subtype:
                options.subtype === undefined ? "INITIAL_BUY" : options.subtype,
            notificationUUID: notificationUuid,
            version: "2.0",
            signedDate: options.notificationSignedDate ?? Date.now(),
            data,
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

function buildApp(options: { now?: () => Date } = {}) {
    return createApp({
        databaseUrl: databaseUrl!,
        entitlements: {
            appStoreRootCertificates: [TEST_ROOT_CERT],
            ...(options.now ? { now: options.now } : {}),
        },
        identity: {
            resolveSession: async (request) => {
                const resolved = request.headers.get("x-test-user")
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

    async function supporterPaymentRows(originalTransactionId: string) {
        const result = await client.query(
            "SELECT * FROM supporter_subscriptions WHERE external_transaction_id = $1 ORDER BY created_at",
            [originalTransactionId],
        )
        return result.rows as Array<Record<string, unknown>>
    }

    async function userSupporterState(userId: string) {
        const result = await client.query<{
            is_supporter: boolean
            support_since: Date | null
            supporter_expires_at: Date | null
        }>(
            'SELECT is_supporter, support_since, supporter_expires_at FROM "user" WHERE id = $1',
            [userId],
        )
        return result.rows[0]!
    }

    async function badgeHeld(userId: string): Promise<boolean> {
        const result = await client.query(
            `SELECT ub.id
               FROM user_badges ub
               JOIN badge_definitions bd ON bd.id = ub.badge_id
              WHERE ub.user_id = $1 AND bd.name = 'GroundsPH Supporter'
              LIMIT 1`,
            [userId],
        )
        return (result.rowCount ?? 0) > 0
    }

    async function issueBoundToken(
        app: ReturnType<typeof buildApp>,
        userId: string,
    ): Promise<string> {
        const response = await app.handle(
            authedRequest("/v1/me/entitlements/account-token", "POST", userId),
        )
        expect(response.status).toBe(200)
        const body = (await response.json()) as { account_token: string }
        return trackToken(body.account_token)
    }

    function submitTransactionRequest(
        userId: string | null,
        signedTransaction: string,
    ): Request {
        return new Request("http://localhost/v1/me/entitlements/app-store", {
            method: "POST",
            headers: {
                "content-type": "application/json",
                ...(userId ? { "x-test-user": userId } : {}),
            },
            body: JSON.stringify({ signed_transaction: signedTransaction }),
        })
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
            const transactions = createdTransactions.splice(0)
            await client.query(
                "DELETE FROM supporter_subscriptions WHERE external_transaction_id = ANY($1::text[])",
                [transactions],
            )
            await client.query(
                "DELETE FROM entitlements WHERE original_transaction_id = ANY($1::text[])",
                [transactions],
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
        expect(row.product_id).toBe(APP_STORE_MONTHLY_PRODUCT_ID)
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
        expect(body.entitlements[0].product_id).toBe(APP_STORE_MONTHLY_PRODUCT_ID)
        expect(body.entitlements[0].source).toBe("iap")
        expect(body.entitlements[0].status).toBe("active")
        expect(body.supporter.is_supporter).toBe(true)
        expect(new Date(body.supporter.supporter_expires_at!).toISOString()).toBe(
            new Date(Date.UTC(2027, 2, 1)).toISOString(),
        )
        expect(await badgeHeld(userId)).toBe(true)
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

    test("a correctly signed notice for another app, product or environment is rejected and writes nothing", async () => {
        const app = buildApp()
        const rejectedCases = [
            { label: "notice bundle id", noticeBundleId: "com.example.other" },
            { label: "transaction bundle id", transactionBundleId: "com.example.other" },
            { label: "product id", productId: "com.groundsph.app.supporter.yearly" },
            { label: "notice environment", noticeEnvironment: "Xcode" },
            { label: "transaction environment", transactionEnvironment: "Xcode" },
        ]
        for (const rejectedCase of rejectedCases) {
            const originalTransactionId = trackTransaction(`otx-${crypto.randomUUID()}`)
            const { signedPayload, notificationUuid } = signedNotification({
                originalTransactionId,
                noticeBundleId: rejectedCase.noticeBundleId,
                transactionBundleId: rejectedCase.transactionBundleId,
                productId: rejectedCase.productId,
                noticeEnvironment: rejectedCase.noticeEnvironment,
                transactionEnvironment: rejectedCase.transactionEnvironment,
            })
            createdNotificationUuids.push(notificationUuid)

            const response = await app.handle(webhookRequest(signedPayload))
            expect(response.status, rejectedCase.label).toBe(200)
            const body = (await response.json()) as {
                accepted: boolean
                duplicate: boolean
                notification_type: string
                notification_uuid: string
                entitlement_id: string | null
            }
            expect(body.accepted, rejectedCase.label).toBe(false)
            expect(body.duplicate, rejectedCase.label).toBe(false)
            expect(body.notification_uuid, rejectedCase.label).toBe(notificationUuid)
            expect(body.notification_type, rejectedCase.label).toBe("SUBSCRIBED")
            expect(body.entitlement_id, rejectedCase.label).toBeNull()

            expect(
                await entitlementRows(undefined, originalTransactionId),
                rejectedCase.label,
            ).toHaveLength(0)
            const noticeRows = await client.query<{ count: number }>(
                "SELECT count(*)::int AS count FROM app_store_notifications WHERE notification_uuid = $1",
                [notificationUuid],
            )
            expect(noticeRows.rows[0]?.count, rejectedCase.label).toBe(0)
        }
    })

    test("correct notices for both products and both environments are accepted and a repeat changes nothing", async () => {
        const app = buildApp()
        const cases = [
            { productId: APP_STORE_MONTHLY_PRODUCT_ID, environment: "Production" },
            { productId: APP_STORE_MONTHLY_PRODUCT_ID, environment: "Sandbox" },
            { productId: APP_STORE_ONE_MONTH_PRODUCT_ID, environment: "Production" },
            { productId: APP_STORE_ONE_MONTH_PRODUCT_ID, environment: "Sandbox" },
        ]
        for (const { productId, environment } of cases) {
            const originalTransactionId = trackTransaction(`otx-${crypto.randomUUID()}`)
            const expiresAt = Date.UTC(2027, 6, 15, 0, 0, 0)
            const { signedPayload, notificationUuid } = signedNotification({
                originalTransactionId,
                productId,
                environment,
                expiresDate: expiresAt,
            })
            createdNotificationUuids.push(notificationUuid)

            const first = await app.handle(webhookRequest(signedPayload))
            expect(first.status, `${productId} ${environment}`).toBe(200)
            const firstBody = (await first.json()) as {
                accepted: boolean
                duplicate: boolean
                entitlement_id: string | null
            }
            expect(firstBody.accepted, `${productId} ${environment}`).toBe(true)
            expect(firstBody.duplicate, `${productId} ${environment}`).toBe(false)
            expect(firstBody.entitlement_id, `${productId} ${environment}`).not.toBeNull()

            const [row] = await entitlementRows(undefined, originalTransactionId)
            expect(row.product_id, `${productId} ${environment}`).toBe(productId)
            expect(new Date(row.expires_at as string).toISOString()).toBe(
                new Date(expiresAt).toISOString(),
            )

            const repeat = await app.handle(webhookRequest(signedPayload))
            expect(repeat.status, `${productId} ${environment}`).toBe(200)
            const repeatBody = (await repeat.json()) as {
                accepted: boolean
                duplicate: boolean
            }
            expect(repeatBody.accepted, `${productId} ${environment}`).toBe(true)
            expect(repeatBody.duplicate, `${productId} ${environment}`).toBe(true)

            const rows = await entitlementRows(undefined, originalTransactionId)
            expect(rows, `${productId} ${environment}`).toHaveLength(1)
            expect(new Date(rows[0].expires_at as string).toISOString()).toBe(
                new Date(expiresAt).toISOString(),
            )
            const noticeRows = await client.query<{ count: number }>(
                "SELECT count(*)::int AS count FROM app_store_notifications WHERE notification_uuid = $1",
                [notificationUuid],
            )
            expect(noticeRows.rows[0]?.count, `${productId} ${environment}`).toBe(1)
        }
    })

    test("Apple's TEST notice without a transaction gets a success response", async () => {
        const app = buildApp()
        const originalTransactionId = trackTransaction(`otx-${crypto.randomUUID()}`)
        const { signedPayload, notificationUuid } = signedNotification({
            originalTransactionId,
            notificationType: "TEST",
            omitTransaction: true,
        })
        createdNotificationUuids.push(notificationUuid)

        const response = await app.handle(webhookRequest(signedPayload))
        expect(response.status).toBe(200)
        const body = (await response.json()) as {
            accepted: boolean
            duplicate: boolean
            notification_type: string
            notification_uuid: string
            entitlement_id: string | null
        }
        expect(body.accepted).toBe(true)
        expect(body.duplicate).toBe(false)
        expect(body.notification_type).toBe("TEST")
        expect(body.notification_uuid).toBe(notificationUuid)
        expect(body.entitlement_id).toBeNull()
        expect(await entitlementRows(undefined, originalTransactionId)).toHaveLength(0)
    })

    test("a rejected notice is acknowledged with 200 and logged without the signed payload", async () => {
        const app = buildApp()
        const originalTransactionId = trackTransaction(`otx-${crypto.randomUUID()}`)
        const { signedPayload, notificationUuid } = signedNotification({
            originalTransactionId,
            productId: "com.groundsph.app.supporter.yearly",
        })
        createdNotificationUuids.push(notificationUuid)

        const warnings: string[] = []
        const originalWarn = console.warn
        console.warn = (...args: unknown[]) => {
            warnings.push(args.map((arg) => String(arg)).join(" "))
        }
        let response: Response
        try {
            response = await app.handle(webhookRequest(signedPayload))
            expect(response.status).toBe(200)
            const body = (await response.json()) as { accepted: boolean }
            expect(body.accepted).toBe(false)
        } finally {
            console.warn = originalWarn
        }

        expect(await entitlementRows(undefined, originalTransactionId)).toHaveLength(0)
        const noticeRows = await client.query<{ count: number }>(
            "SELECT count(*)::int AS count FROM app_store_notifications WHERE notification_uuid = $1",
            [notificationUuid],
        )
        expect(noticeRows.rows[0]?.count).toBe(0)

        expect(warnings).toHaveLength(1)
        expect(warnings[0]).toContain(notificationUuid)
        expect(warnings[0]).toContain("com.groundsph.app.supporter.yearly")
        expect(warnings[0]).not.toContain("signedPayload")
        for (const segment of signedPayload.split(".")) {
            expect(warnings[0]).not.toContain(segment)
        }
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
    })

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

    test("a signed Monthly transaction sent by its owner returns active status with Apple's expiry date and awards the GroundsPH Supporter badge", async () => {
        const app = buildApp()
        const userId = await createUser("app_store_monthly")
        const token = await issueBoundToken(app, userId)
        const originalTransactionId = trackTransaction(`otx-${crypto.randomUUID()}`)
        const purchaseDate = Date.UTC(2027, 1, 15, 12, 0, 0)
        const expiresAt = Date.UTC(2027, 2, 15, 12, 0, 0)
        const transactionJws = signedTransactionJws({
            originalTransactionId,
            appAccountToken: token,
            purchaseDate,
            expiresDate: expiresAt,
            signedTransactionDate: Date.UTC(2027, 1, 15, 12, 0, 1),
            price: 149_000,
            currency: "PHP",
        })

        const response = await app.handle(submitTransactionRequest(userId, transactionJws))
        expect(response.status).toBe(200)
        const body = (await response.json()) as EntitlementResponse
        expect(body.supporter.is_supporter).toBe(true)
        expect(new Date(body.supporter.supporter_expires_at!).toISOString()).toBe(
            new Date(expiresAt).toISOString(),
        )
        expect(body.entitlements).toHaveLength(1)
        expect(body.entitlements[0]!.source).toBe("iap")
        expect(body.entitlements[0]!.product_id).toBe(APP_STORE_MONTHLY_PRODUCT_ID)
        expect(body.entitlements[0]!.status).toBe("active")

        const payments = await supporterPaymentRows(originalTransactionId)
        expect(payments).toHaveLength(1)
        expect(payments[0]!.provider).toBe("app_store")
        expect(payments[0]!.environment).toBe("Production")
        expect(new Date(payments[0]!.supporter_expires_at as string).toISOString()).toBe(
            new Date(expiresAt).toISOString(),
        )
        expect(await badgeHeld(userId)).toBe(true)
    })

    test("a One month purchase gives 30 days to a new Supporter and 30 days after the current end date when time remains", async () => {
        const app = buildApp()
        const newUserId = await createUser("app_store_one_month_new")
        const newToken = await issueBoundToken(app, newUserId)
        const newTransactionId = trackTransaction(`otx-${crypto.randomUUID()}`)
        const newPurchaseDate = Date.UTC(2027, 0, 10, 0, 0, 0)
        const newTransaction = signedTransactionJws({
            originalTransactionId: newTransactionId,
            appAccountToken: newToken,
            productId: APP_STORE_ONE_MONTH_PRODUCT_ID,
            purchaseDate: newPurchaseDate,
        })

        const created = await app.handle(
            submitTransactionRequest(newUserId, newTransaction),
        )
        expect(created.status).toBe(200)
        const createdBody = (await created.json()) as EntitlementResponse
        expect(createdBody.supporter.is_supporter).toBe(true)
        expect(new Date(createdBody.supporter.supporter_expires_at!).toISOString()).toBe(
            new Date(newPurchaseDate + 30 * 86_400_000).toISOString(),
        )

        const existingUserId = await createUser("app_store_one_month_stack")
        const existingToken = await issueBoundToken(app, existingUserId)
        const currentEnd = new Date("2027-01-20T00:00:00.000Z")
        const supportSince = new Date("2026-12-25T00:00:00.000Z")
        const seededPaymentId = crypto.randomUUID()
        const seededExternalId = `bmc-${crypto.randomUUID()}`
        createdPayments.push(seededPaymentId)
        createdExternalTransactionIds.push(seededExternalId)
        await client.query(
            `INSERT INTO supporter_subscriptions
                (id, user_id, provider, external_transaction_id, email, from_name, amount,
                 currency, is_subscription, supporter_expires_at, created_at)
             VALUES ($1, $2, 'buymeacoffee', $3, $4, 'Existing', 10, 'USD', false, $5, $6)`,
            [
                seededPaymentId,
                existingUserId,
                seededExternalId,
                `person-${existingUserId}@example.test`,
                currentEnd,
                supportSince,
            ],
        )
        await client.query(
            `UPDATE "user"
                SET is_supporter = true, support_since = $2, supporter_expires_at = $3
              WHERE id = $1`,
            [existingUserId, supportSince, currentEnd],
        )

        const stackTransactionId = trackTransaction(`otx-${crypto.randomUUID()}`)
        const stackPurchaseDate = Date.UTC(2027, 0, 10, 0, 0, 0)
        const stackTransaction = signedTransactionJws({
            originalTransactionId: stackTransactionId,
            appAccountToken: existingToken,
            productId: APP_STORE_ONE_MONTH_PRODUCT_ID,
            purchaseDate: stackPurchaseDate,
        })
        const stacked = await app.handle(
            submitTransactionRequest(existingUserId, stackTransaction),
        )
        expect(stacked.status).toBe(200)
        const stackedBody = (await stacked.json()) as EntitlementResponse
        expect(
            new Date(stackedBody.supporter.supporter_expires_at!).toISOString(),
        ).toBe(new Date(currentEnd.getTime() + 30 * 86_400_000).toISOString())
        const stackedPayments = await supporterPaymentRows(stackTransactionId)
        expect(stackedPayments).toHaveLength(1)
        expect(
            new Date(stackedPayments[0]!.supporter_expires_at as string).toISOString(),
        ).toBe(new Date(currentEnd.getTime() + 30 * 86_400_000).toISOString())
    })

    test("an unclaimed One month purchase stacks on the account's current end date when attached, once", async () => {
        const now = new Date("2027-01-15T00:00:00.000Z")
        const app = buildApp({ now: () => now })
        const userId = await createUser("app_store_one_month_attach")
        const currentEnd = new Date("2027-02-01T00:00:00.000Z")
        const supportSince = new Date("2026-12-20T00:00:00.000Z")
        const seededPaymentId = crypto.randomUUID()
        const seededExternalId = `bmc-${crypto.randomUUID()}`
        createdPayments.push(seededPaymentId)
        createdExternalTransactionIds.push(seededExternalId)
        await client.query(
            `INSERT INTO supporter_subscriptions
                (id, user_id, provider, external_transaction_id, email, from_name, amount,
                 currency, is_subscription, supporter_expires_at, created_at)
             VALUES ($1, $2, 'buymeacoffee', $3, $4, 'Existing', 10, 'USD', false, $5, $6)`,
            [
                seededPaymentId,
                userId,
                seededExternalId,
                `person-${userId}@example.test`,
                currentEnd,
                supportSince,
            ],
        )
        await client.query(
            `UPDATE "user"
                SET is_supporter = true, support_since = $2, supporter_expires_at = $3
              WHERE id = $1`,
            [userId, supportSince, currentEnd],
        )

        const tokenResponse = await app.handle(
            new Request("http://localhost/v1/entitlements/account-token", {
                method: "POST",
            }),
        )
        expect(tokenResponse.status).toBe(200)
        const tokenBody = (await tokenResponse.json()) as {
            account_token: string
        }
        const accountToken = trackToken(tokenBody.account_token)

        const originalTransactionId = trackTransaction(
            `otx-${crypto.randomUUID()}`,
        )
        const purchaseDate = Date.UTC(2027, 0, 10, 0, 0, 0)
        const notice = signedNotification({
            originalTransactionId,
            appAccountToken: accountToken,
            productId: APP_STORE_ONE_MONTH_PRODUCT_ID,
            purchaseDate,
            notificationSignedDate: purchaseDate,
            signedTransactionDate: purchaseDate,
        })
        createdNotificationUuids.push(notice.notificationUuid)
        expect((await app.handle(webhookRequest(notice.signedPayload))).status).toBe(
            200,
        )

        const beforeAttach = await supporterPaymentRows(originalTransactionId)
        expect(beforeAttach).toHaveLength(1)
        expect(beforeAttach[0]!.user_id).toBeNull()
        expect(
            new Date(
                beforeAttach[0]!.supporter_expires_at as string,
            ).toISOString(),
        ).toBe(new Date(purchaseDate + 30 * 86_400_000).toISOString())

        const stackedEnd = currentEnd.getTime() + 30 * 86_400_000
        for (let attempt = 0; attempt < 2; attempt += 1) {
            const attach = await app.handle(
                authedRequest("/v1/me/entitlements/attach", "POST", userId, {
                    account_token: accountToken,
                }),
            )
            expect(attach.status, `attach attempt ${attempt}`).toBe(200)
            const attachBody = (await attach.json()) as {
                attached_count: number
            }
            expect(attachBody.attached_count, `attach attempt ${attempt}`).toBe(
                attempt === 0 ? 1 : 0,
            )

            const payments = await supporterPaymentRows(originalTransactionId)
            expect(payments).toHaveLength(1)
            expect(payments[0]!.user_id).toBe(userId)
            expect(
                new Date(
                    payments[0]!.supporter_expires_at as string,
                ).toISOString(),
                `attach attempt ${attempt}`,
            ).toBe(new Date(stackedEnd).toISOString())

            const state = await userSupporterState(userId)
            expect(state.is_supporter, `attach attempt ${attempt}`).toBe(true)
            expect(
                new Date(state.supporter_expires_at!).toISOString(),
                `attach attempt ${attempt}`,
            ).toBe(new Date(stackedEnd).toISOString())
        }
    })

    test("the endpoint and the notice, in either order and repeated, leave one payment and one result", async () => {
        const app = buildApp()

        const endpointFirstUser = await createUser("app_store_order_endpoint")
        const endpointFirstToken = await issueBoundToken(app, endpointFirstUser)
        const endpointFirstTransactionId = trackTransaction(
            `otx-${crypto.randomUUID()}`,
        )
        const endpointFirstPurchase = Date.UTC(2027, 0, 5, 0, 0, 0)
        const endpointFirstJws = signedTransactionJws({
            originalTransactionId: endpointFirstTransactionId,
            appAccountToken: endpointFirstToken,
            productId: APP_STORE_ONE_MONTH_PRODUCT_ID,
            purchaseDate: endpointFirstPurchase,
            signedTransactionDate: endpointFirstPurchase,
        })
        const endpointFirstNotice = signedNotification({
            originalTransactionId: endpointFirstTransactionId,
            appAccountToken: endpointFirstToken,
            productId: APP_STORE_ONE_MONTH_PRODUCT_ID,
            purchaseDate: endpointFirstPurchase,
        })
        createdNotificationUuids.push(endpointFirstNotice.notificationUuid)

        for (let attempt = 0; attempt < 2; attempt += 1) {
            const endpointResponse = await app.handle(
                submitTransactionRequest(endpointFirstUser, endpointFirstJws),
            )
            expect(endpointResponse.status, `endpoint attempt ${attempt}`).toBe(200)
            const endpointBody = (await endpointResponse.json()) as EntitlementResponse
            expect(endpointBody.supporter.is_supporter, `endpoint attempt ${attempt}`).toBe(
                true,
            )
            expect(
                new Date(
                    endpointBody.supporter.supporter_expires_at!,
                ).toISOString(),
                `endpoint attempt ${attempt}`,
            ).toBe(new Date(endpointFirstPurchase + 30 * 86_400_000).toISOString())

            const noticeResponse = await app.handle(
                webhookRequest(endpointFirstNotice.signedPayload),
            )
            expect(noticeResponse.status, `notice attempt ${attempt}`).toBe(200)
        }

        expect(await supporterPaymentRows(endpointFirstTransactionId)).toHaveLength(1)
        expect(
            await entitlementRows(undefined, endpointFirstTransactionId),
        ).toHaveLength(1)
        const endpointFirstState = await userSupporterState(endpointFirstUser)
        expect(new Date(endpointFirstState.supporter_expires_at!).toISOString()).toBe(
            new Date(endpointFirstPurchase + 30 * 86_400_000).toISOString(),
        )

        const noticeFirstUser = await createUser("app_store_order_notice")
        const noticeFirstToken = await issueBoundToken(app, noticeFirstUser)
        const noticeFirstTransactionId = trackTransaction(`otx-${crypto.randomUUID()}`)
        const noticeFirstPurchase = Date.UTC(2027, 0, 12, 0, 0, 0)
        const noticeFirstNotice = signedNotification({
            originalTransactionId: noticeFirstTransactionId,
            appAccountToken: noticeFirstToken,
            productId: APP_STORE_ONE_MONTH_PRODUCT_ID,
            purchaseDate: noticeFirstPurchase,
        })
        createdNotificationUuids.push(noticeFirstNotice.notificationUuid)
        const noticeFirstJws = signedTransactionJws({
            originalTransactionId: noticeFirstTransactionId,
            appAccountToken: noticeFirstToken,
            productId: APP_STORE_ONE_MONTH_PRODUCT_ID,
            purchaseDate: noticeFirstPurchase,
            signedTransactionDate: noticeFirstPurchase,
        })

        for (let attempt = 0; attempt < 2; attempt += 1) {
            const noticeResponse = await app.handle(
                webhookRequest(noticeFirstNotice.signedPayload),
            )
            expect(noticeResponse.status, `notice-first attempt ${attempt}`).toBe(200)
            const endpointResponse = await app.handle(
                submitTransactionRequest(noticeFirstUser, noticeFirstJws),
            )
            expect(endpointResponse.status, `notice-first endpoint ${attempt}`).toBe(200)
            const endpointBody = (await endpointResponse.json()) as EntitlementResponse
            expect(
                new Date(
                    endpointBody.supporter.supporter_expires_at!,
                ).toISOString(),
                `notice-first attempt ${attempt}`,
            ).toBe(new Date(noticeFirstPurchase + 30 * 86_400_000).toISOString())
        }

        expect(await supporterPaymentRows(noticeFirstTransactionId)).toHaveLength(1)
        expect(await entitlementRows(undefined, noticeFirstTransactionId)).toHaveLength(1)
        const noticeFirstState = await userSupporterState(noticeFirstUser)
        expect(new Date(noticeFirstState.supporter_expires_at!).toISOString()).toBe(
            new Date(noticeFirstPurchase + 30 * 86_400_000).toISOString(),
        )
    })

    test("a transaction tied to another account is refused with its own error code and changes neither account", async () => {
        const app = buildApp()
        const ownerId = await createUser("app_store_other_owner")
        const otherId = await createUser("app_store_other_thief")
        const ownerToken = await issueBoundToken(app, ownerId)
        const originalTransactionId = trackTransaction(`otx-${crypto.randomUUID()}`)
        const purchaseDate = Date.UTC(2027, 0, 15, 0, 0, 0)
        const expiresAt = Date.UTC(2027, 1, 15, 0, 0, 0)
        const transactionJws = signedTransactionJws({
            originalTransactionId,
            appAccountToken: ownerToken,
            purchaseDate,
            expiresDate: expiresAt,
        })

        const refused = await app.handle(
            submitTransactionRequest(otherId, transactionJws),
        )
        expect(refused.status).toBe(403)
        const refusedBody = (await refused.json()) as { error: { code: string } }
        expect(refusedBody.error.code).toBe("purchase_belongs_to_another_account")
        expect(await supporterPaymentRows(originalTransactionId)).toHaveLength(0)
        expect(await entitlementRows(undefined, originalTransactionId)).toHaveLength(0)
        expect((await userSupporterState(ownerId)).is_supporter).toBe(false)
        expect((await userSupporterState(otherId)).is_supporter).toBe(false)
        expect(await badgeHeld(ownerId)).toBe(false)
        expect(await badgeHeld(otherId)).toBe(false)

        const notice = signedNotification({
            originalTransactionId,
            appAccountToken: ownerToken,
            purchaseDate,
            expiresDate: expiresAt,
        })
        createdNotificationUuids.push(notice.notificationUuid)
        expect((await app.handle(webhookRequest(notice.signedPayload))).status).toBe(200)
        const ownerBeforeRestore = await userSupporterState(ownerId)
        expect(ownerBeforeRestore.is_supporter).toBe(true)
        expect(new Date(ownerBeforeRestore.supporter_expires_at!).toISOString()).toBe(
            new Date(expiresAt).toISOString(),
        )

        const restore = await app.handle(
            submitTransactionRequest(otherId, transactionJws),
        )
        expect(restore.status).toBe(403)
        expect(((await restore.json()) as { error: { code: string } }).error.code).toBe(
            "purchase_belongs_to_another_account",
        )
        const ownerAfterRestore = await userSupporterState(ownerId)
        expect(ownerAfterRestore.is_supporter).toBe(true)
        expect(new Date(ownerAfterRestore.supporter_expires_at!).toISOString()).toBe(
            new Date(expiresAt).toISOString(),
        )
        expect((await userSupporterState(otherId)).is_supporter).toBe(false)
        const payments = await supporterPaymentRows(originalTransactionId)
        expect(payments).toHaveLength(1)
        expect(payments[0]!.user_id).toBe(ownerId)
        expect((await entitlementRows(undefined, originalTransactionId)).length).toBe(1)
    })

    test("a signed-in transaction without a usable account token is refused and changes nothing", async () => {
        const app = buildApp()
        const userId = await createUser("app_store_no_token")
        const cases = [
            {
                label: "missing token",
                originalTransactionId: trackTransaction(`otx-${crypto.randomUUID()}`),
                appAccountToken: null,
            },
            {
                label: "unregistered token",
                originalTransactionId: trackTransaction(`otx-${crypto.randomUUID()}`),
                appAccountToken: crypto.randomUUID(),
            },
        ]
        for (const testCase of cases) {
            const transactionJws = signedTransactionJws({
                originalTransactionId: testCase.originalTransactionId,
                appAccountToken: testCase.appAccountToken,
                purchaseDate: Date.UTC(2027, 0, 15, 0, 0, 0),
                expiresDate: Date.UTC(2027, 1, 15, 0, 0, 0),
            })
            const response = await app.handle(
                submitTransactionRequest(userId, transactionJws),
            )
            expect(response.status, testCase.label).toBe(422)
            expect(
                ((await response.json()) as { error: { code: string } }).error.code,
                testCase.label,
            ).toBe("validation_failed")
            expect(
                await supporterPaymentRows(testCase.originalTransactionId),
                testCase.label,
            ).toHaveLength(0)
            expect(
                await entitlementRows(undefined, testCase.originalTransactionId),
                testCase.label,
            ).toHaveLength(0)
        }
        expect((await userSupporterState(userId)).is_supporter).toBe(false)
    })

    test("a person with no session cannot use the signed-in transaction endpoint", async () => {
        const app = buildApp()
        const ownerId = await createUser("app_store_no_session")
        const ownerToken = await issueBoundToken(app, ownerId)
        const originalTransactionId = trackTransaction(`otx-${crypto.randomUUID()}`)
        const transactionJws = signedTransactionJws({
            originalTransactionId,
            appAccountToken: ownerToken,
            purchaseDate: Date.UTC(2027, 0, 15, 0, 0, 0),
            expiresDate: Date.UTC(2027, 1, 15, 0, 0, 0),
        })

        const response = await app.handle(
            submitTransactionRequest(null, transactionJws),
        )
        expect(response.status).toBe(401)
        expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
            "unauthenticated",
        )
        expect(await supporterPaymentRows(originalTransactionId)).toHaveLength(0)
        expect(await entitlementRows(undefined, originalTransactionId)).toHaveLength(0)
    })

    test("the payment records its provider, environment and Apple signing date, and Sandbox purchases grant status", async () => {
        const app = buildApp()
        const userId = await createUser("app_store_sandbox")
        const token = await issueBoundToken(app, userId)
        const originalTransactionId = trackTransaction(`otx-${crypto.randomUUID()}`)
        const purchaseDate = Date.UTC(2027, 3, 1, 0, 0, 0)
        const expiresAt = Date.UTC(2027, 4, 1, 0, 0, 0)
        const signedDate = Date.UTC(2027, 3, 1, 0, 0, 5)
        const transactionJws = signedTransactionJws({
            originalTransactionId,
            appAccountToken: token,
            environment: "Sandbox",
            purchaseDate,
            expiresDate: expiresAt,
            signedTransactionDate: signedDate,
            price: 149_000,
            currency: "PHP",
        })

        const response = await app.handle(submitTransactionRequest(userId, transactionJws))
        expect(response.status).toBe(200)
        const body = (await response.json()) as EntitlementResponse
        expect(body.supporter.is_supporter).toBe(true)
        expect(new Date(body.supporter.supporter_expires_at!).toISOString()).toBe(
            new Date(expiresAt).toISOString(),
        )
        const payments = await supporterPaymentRows(originalTransactionId)
        expect(payments).toHaveLength(1)
        expect(payments[0]!.provider).toBe("app_store")
        expect(payments[0]!.environment).toBe("Sandbox")
        expect(new Date(payments[0]!.signed_at as string).toISOString()).toBe(
            new Date(signedDate).toISOString(),
        )
        expect(payments[0]!.amount).toBe(149)
        expect(payments[0]!.currency).toBe("PHP")
    })

    test("the signed-in endpoint refuses a transaction for another product or environment and changes nothing", async () => {
        const app = buildApp()
        const userId = await createUser("app_store_foreign")
        const token = await issueBoundToken(app, userId)
        const cases = [
            { label: "product", productId: "com.groundsph.app.supporter.yearly" },
            { label: "environment", environment: "Xcode" },
        ]
        for (const testCase of cases) {
            const originalTransactionId = trackTransaction(
                `otx-${crypto.randomUUID()}`,
            )
            const transactionJws = signedTransactionJws({
                originalTransactionId,
                appAccountToken: token,
                productId: testCase.productId,
                environment: testCase.environment,
                purchaseDate: Date.UTC(2027, 0, 15, 0, 0, 0),
                expiresDate: Date.UTC(2027, 1, 15, 0, 0, 0),
            })
            const response = await app.handle(
                submitTransactionRequest(userId, transactionJws),
            )
            expect(response.status, testCase.label).toBe(403)
            expect(
                ((await response.json()) as { error: { code: string } }).error.code,
                testCase.label,
            ).toBe("forbidden")
            expect(
                await supporterPaymentRows(originalTransactionId),
                testCase.label,
            ).toHaveLength(0)
            expect(
                await entitlementRows(undefined, originalTransactionId),
                testCase.label,
            ).toHaveLength(0)
        }
    })

    test("a renewal moves the end date to the new expiry and keeps one payment for that subscription", async () => {
        const userId = await createUser("app_store_renewal")
        let currentNow = new Date("2026-12-20T00:00:00.000Z")
        const app = buildApp({ now: () => currentNow })
        const token = await issueBoundToken(app, userId)
        const originalTransactionId = trackTransaction(`otx-${crypto.randomUUID()}`)
        const purchaseDate = Date.UTC(2026, 11, 1)
        const firstExpires = Date.UTC(2027, 0, 10)
        const firstSigned = Date.UTC(2026, 11, 20)
        const purchase = signedNotification({
            originalTransactionId,
            appAccountToken: token,
            purchaseDate,
            expiresDate: firstExpires,
            notificationSignedDate: firstSigned,
            signedTransactionDate: firstSigned,
        })
        createdNotificationUuids.push(purchase.notificationUuid)
        expect((await app.handle(webhookRequest(purchase.signedPayload))).status).toBe(200)

        const renewalExpires = Date.UTC(2027, 1, 10)
        const renewalSigned = Date.UTC(2027, 0, 10, 0, 0, 1)
        currentNow = new Date(renewalSigned)
        const renewal = signedNotification({
            notificationType: "DID_RENEW",
            subtype: null,
            originalTransactionId,
            appAccountToken: token,
            purchaseDate,
            expiresDate: renewalExpires,
            notificationSignedDate: renewalSigned,
            signedTransactionDate: renewalSigned,
        })
        createdNotificationUuids.push(renewal.notificationUuid)
        expect((await app.handle(webhookRequest(renewal.signedPayload))).status).toBe(200)

        currentNow = new Date("2027-01-15T00:00:00.000Z")
        const read = await app.handle(
            authedRequest("/v1/me/entitlements", "GET", userId),
        )
        expect(read.status).toBe(200)
        const body = (await read.json()) as EntitlementResponse
        expect(body.supporter.is_supporter).toBe(true)
        expect(new Date(body.supporter.supporter_expires_at!).toISOString()).toBe(
            new Date(renewalExpires).toISOString(),
        )
        const payments = await supporterPaymentRows(originalTransactionId)
        expect(payments).toHaveLength(1)
        expect(new Date(payments[0]!.supporter_expires_at as string).toISOString()).toBe(
            new Date(renewalExpires).toISOString(),
        )
        expect(new Date(payments[0]!.period_end_at as string).toISOString()).toBe(
            new Date(renewalExpires).toISOString(),
        )
        const entitlements = await entitlementRows(undefined, originalTransactionId)
        expect(entitlements).toHaveLength(1)
        expect(new Date(entitlements[0]!.expires_at as string).toISOString()).toBe(
            new Date(renewalExpires).toISOString(),
        )
        expect(await badgeHeld(userId)).toBe(true)
    })

    test("while a payment is failing, status lasts to the end of Apple's grace period, then ends", async () => {
        const userId = await createUser("app_store_grace")
        let currentNow = new Date("2026-12-20T00:00:00.000Z")
        const app = buildApp({ now: () => currentNow })
        const token = await issueBoundToken(app, userId)
        const originalTransactionId = trackTransaction(`otx-${crypto.randomUUID()}`)
        const purchaseDate = Date.UTC(2026, 11, 1)
        const periodEnd = Date.UTC(2027, 0, 10)
        const firstSigned = Date.UTC(2026, 11, 20)
        const purchase = signedNotification({
            originalTransactionId,
            appAccountToken: token,
            purchaseDate,
            expiresDate: periodEnd,
            notificationSignedDate: firstSigned,
            signedTransactionDate: firstSigned,
        })
        createdNotificationUuids.push(purchase.notificationUuid)
        expect((await app.handle(webhookRequest(purchase.signedPayload))).status).toBe(200)

        const failSigned = Date.UTC(2027, 0, 10, 0, 0, 1)
        currentNow = new Date(failSigned)
        const failed = signedNotification({
            notificationType: "DID_FAIL_TO_RENEW",
            subtype: "GRACE_PERIOD",
            originalTransactionId,
            appAccountToken: token,
            purchaseDate,
            expiresDate: periodEnd,
            notificationSignedDate: failSigned,
            signedTransactionDate: failSigned,
        })
        createdNotificationUuids.push(failed.notificationUuid)
        expect((await app.handle(webhookRequest(failed.signedPayload))).status).toBe(200)

        const graceEnd = periodEnd + 16 * 86_400_000
        const during = await app.handle(
            authedRequest("/v1/me/entitlements", "GET", userId),
        )
        expect(during.status).toBe(200)
        const duringBody = (await during.json()) as EntitlementResponse
        expect(duringBody.supporter.is_supporter).toBe(true)
        expect(new Date(duringBody.supporter.supporter_expires_at!).toISOString()).toBe(
            new Date(graceEnd).toISOString(),
        )
        const payments = await supporterPaymentRows(originalTransactionId)
        expect(payments).toHaveLength(1)
        expect(new Date(payments[0]!.supporter_expires_at as string).toISOString()).toBe(
            new Date(graceEnd).toISOString(),
        )
        expect(new Date(payments[0]!.period_end_at as string).toISOString()).toBe(
            new Date(periodEnd).toISOString(),
        )
        expect(duringBody.entitlements).toHaveLength(1)
        expect(duringBody.entitlements[0]!.status).toBe("active")
        expect(
            new Date(duringBody.entitlements[0]!.expires_at!).toISOString(),
        ).toBe(new Date(graceEnd).toISOString())

        currentNow = new Date(graceEnd - 1)
        const beforeEnd = await app.handle(
            authedRequest("/v1/me/entitlements", "GET", userId),
        )
        expect(((await beforeEnd.json()) as EntitlementResponse).supporter.is_supporter).toBe(
            true,
        )

        currentNow = new Date(graceEnd)
        const atEnd = await app.handle(
            authedRequest("/v1/me/entitlements", "GET", userId),
        )
        expect(((await atEnd.json()) as EntitlementResponse).supporter.is_supporter).toBe(
            false,
        )

        const expiredSigned = graceEnd + 3_600_000
        currentNow = new Date(expiredSigned)
        const expired = signedNotification({
            notificationType: "EXPIRED",
            subtype: null,
            originalTransactionId,
            appAccountToken: token,
            purchaseDate,
            expiresDate: periodEnd,
            notificationSignedDate: expiredSigned,
            signedTransactionDate: expiredSigned,
        })
        createdNotificationUuids.push(expired.notificationUuid)
        expect((await app.handle(webhookRequest(expired.signedPayload))).status).toBe(200)
        expect((await userSupporterState(userId)).is_supporter).toBe(false)
        expect(await badgeHeld(userId)).toBe(false)
    })

    test("turning off renewal keeps status until the paid period ends", async () => {
        const userId = await createUser("app_store_auto_off")
        let currentNow = new Date("2026-12-20T00:00:00.000Z")
        const app = buildApp({ now: () => currentNow })
        const token = await issueBoundToken(app, userId)
        const originalTransactionId = trackTransaction(`otx-${crypto.randomUUID()}`)
        const purchaseDate = Date.UTC(2026, 11, 1)
        const periodEnd = Date.UTC(2027, 0, 10)
        const firstSigned = Date.UTC(2026, 11, 20)
        const purchase = signedNotification({
            originalTransactionId,
            appAccountToken: token,
            purchaseDate,
            expiresDate: periodEnd,
            notificationSignedDate: firstSigned,
            signedTransactionDate: firstSigned,
        })
        createdNotificationUuids.push(purchase.notificationUuid)
        expect((await app.handle(webhookRequest(purchase.signedPayload))).status).toBe(200)

        const disabledSigned = Date.UTC(2026, 11, 25)
        currentNow = new Date(disabledSigned)
        const disabled = signedNotification({
            notificationType: "DID_CHANGE_RENEWAL_STATUS",
            subtype: "AUTO_RENEW_DISABLED",
            originalTransactionId,
            appAccountToken: token,
            purchaseDate,
            expiresDate: periodEnd,
            notificationSignedDate: disabledSigned,
            signedTransactionDate: disabledSigned,
        })
        createdNotificationUuids.push(disabled.notificationUuid)
        expect((await app.handle(webhookRequest(disabled.signedPayload))).status).toBe(200)

        currentNow = new Date(periodEnd - 1000)
        const beforeEnd = await app.handle(
            authedRequest("/v1/me/entitlements", "GET", userId),
        )
        const beforeBody = (await beforeEnd.json()) as EntitlementResponse
        expect(beforeBody.supporter.is_supporter).toBe(true)
        expect(new Date(beforeBody.supporter.supporter_expires_at!).toISOString()).toBe(
            new Date(periodEnd).toISOString(),
        )
        expect(await badgeHeld(userId)).toBe(true)

        currentNow = new Date(periodEnd)
        const atEnd = await app.handle(
            authedRequest("/v1/me/entitlements", "GET", userId),
        )
        expect(((await atEnd.json()) as EntitlementResponse).supporter.is_supporter).toBe(
            false,
        )
        const payments = await supporterPaymentRows(originalTransactionId)
        expect(payments).toHaveLength(1)
        expect(payments[0]!.revoked_at).toBeNull()
    })

    test("refunding one of two payments leaves the other's contribution; refunding the only one ends status and removes the badge", async () => {
        let currentNow = new Date("2026-12-20T00:00:00.000Z")
        const app = buildApp({ now: () => currentNow })
        const userId = await createUser("app_store_refund_two")
        const token = await issueBoundToken(app, userId)
        const monthlyOtx = trackTransaction(`otx-${crypto.randomUUID()}`)
        const oneMonthOtx = trackTransaction(`otx-${crypto.randomUUID()}`)
        const monthlyPurchase = Date.UTC(2026, 11, 18)
        const monthlyExpires = Date.UTC(2027, 0, 18)
        const monthlySigned = Date.UTC(2026, 11, 18)
        const monthlyPurchaseNotice = signedNotification({
            originalTransactionId: monthlyOtx,
            appAccountToken: token,
            purchaseDate: monthlyPurchase,
            expiresDate: monthlyExpires,
            notificationSignedDate: monthlySigned,
            signedTransactionDate: monthlySigned,
        })
        createdNotificationUuids.push(monthlyPurchaseNotice.notificationUuid)
        expect(
            (await app.handle(webhookRequest(monthlyPurchaseNotice.signedPayload)))
                .status,
        ).toBe(200)

        const oneMonthPurchase = Date.UTC(2026, 11, 19)
        const oneMonthSigned = Date.UTC(2026, 11, 19)
        const oneMonthJws = signedTransactionJws({
            originalTransactionId: oneMonthOtx,
            appAccountToken: token,
            productId: APP_STORE_ONE_MONTH_PRODUCT_ID,
            purchaseDate: oneMonthPurchase,
            signedTransactionDate: oneMonthSigned,
        })
        expect(
            (await app.handle(submitTransactionRequest(userId, oneMonthJws))).status,
        ).toBe(200)
        const stackedExpiry = monthlyExpires + 30 * 86_400_000

        const refundMonthlySigned = Date.UTC(2026, 11, 20, 1, 0, 0)
        currentNow = new Date(refundMonthlySigned)
        const refundMonthly = signedNotification({
            notificationType: "REFUND",
            subtype: null,
            originalTransactionId: monthlyOtx,
            appAccountToken: token,
            purchaseDate: monthlyPurchase,
            expiresDate: monthlyExpires,
            revocationDate: refundMonthlySigned,
            notificationSignedDate: refundMonthlySigned,
            signedTransactionDate: refundMonthlySigned,
        })
        createdNotificationUuids.push(refundMonthly.notificationUuid)
        expect((await app.handle(webhookRequest(refundMonthly.signedPayload))).status).toBe(
            200,
        )

        const afterOneRefund = await app.handle(
            authedRequest("/v1/me/entitlements", "GET", userId),
        )
        const afterOneBody = (await afterOneRefund.json()) as EntitlementResponse
        expect(afterOneBody.supporter.is_supporter).toBe(true)
        expect(new Date(afterOneBody.supporter.supporter_expires_at!).toISOString()).toBe(
            new Date(stackedExpiry).toISOString(),
        )
        expect(await badgeHeld(userId)).toBe(true)
        expect(
            (await supporterPaymentRows(monthlyOtx))[0]!.revoked_at,
        ).not.toBeNull()
        expect(
            (await supporterPaymentRows(oneMonthOtx))[0]!.revoked_at,
        ).toBeNull()

        const refundOneMonthSigned = Date.UTC(2026, 11, 20, 2, 0, 0)
        currentNow = new Date(refundOneMonthSigned)
        const refundOneMonth = signedNotification({
            notificationType: "REFUND",
            subtype: null,
            originalTransactionId: oneMonthOtx,
            appAccountToken: token,
            productId: APP_STORE_ONE_MONTH_PRODUCT_ID,
            purchaseDate: oneMonthPurchase,
            revocationDate: refundOneMonthSigned,
            notificationSignedDate: refundOneMonthSigned,
            signedTransactionDate: refundOneMonthSigned,
        })
        createdNotificationUuids.push(refundOneMonth.notificationUuid)
        expect(
            (await app.handle(webhookRequest(refundOneMonth.signedPayload))).status,
        ).toBe(200)
        const afterBothRefunds = await app.handle(
            authedRequest("/v1/me/entitlements", "GET", userId),
        )
        expect(
            ((await afterBothRefunds.json()) as EntitlementResponse).supporter
                .is_supporter,
        ).toBe(false)
        expect(await badgeHeld(userId)).toBe(false)

        const onlyUserId = await createUser("app_store_refund_only")
        const onlyToken = await issueBoundToken(app, onlyUserId)
        const onlyOtx = trackTransaction(`otx-${crypto.randomUUID()}`)
        const onlyPurchase = Date.UTC(2026, 11, 18)
        const onlyExpires = Date.UTC(2027, 0, 18)
        const onlySigned = Date.UTC(2026, 11, 18)
        const onlyNotice = signedNotification({
            originalTransactionId: onlyOtx,
            appAccountToken: onlyToken,
            purchaseDate: onlyPurchase,
            expiresDate: onlyExpires,
            notificationSignedDate: onlySigned,
            signedTransactionDate: onlySigned,
        })
        createdNotificationUuids.push(onlyNotice.notificationUuid)
        expect((await app.handle(webhookRequest(onlyNotice.signedPayload))).status).toBe(
            200,
        )
        expect(await badgeHeld(onlyUserId)).toBe(true)
        const onlyRefundSigned = Date.UTC(2026, 11, 20, 3, 0, 0)
        currentNow = new Date(onlyRefundSigned)
        const onlyRefund = signedNotification({
            notificationType: "REFUND",
            subtype: null,
            originalTransactionId: onlyOtx,
            appAccountToken: onlyToken,
            purchaseDate: onlyPurchase,
            expiresDate: onlyExpires,
            revocationDate: onlyRefundSigned,
            notificationSignedDate: onlyRefundSigned,
            signedTransactionDate: onlyRefundSigned,
        })
        createdNotificationUuids.push(onlyRefund.notificationUuid)
        expect((await app.handle(webhookRequest(onlyRefund.signedPayload))).status).toBe(
            200,
        )
        expect((await userSupporterState(onlyUserId)).is_supporter).toBe(false)
        expect(await badgeHeld(onlyUserId)).toBe(false)
    })

    test("an older notice after a newer one changes nothing, for renew then expire and for refund then renew", async () => {
        let currentNow = new Date("2026-12-20T10:00:00.000Z")
        const app = buildApp({ now: () => currentNow })

        const renewalUserId = await createUser("app_store_late_expire")
        const renewalToken = await issueBoundToken(app, renewalUserId)
        const renewalOtx = trackTransaction(`otx-${crypto.randomUUID()}`)
        const purchaseDate = Date.UTC(2026, 11, 1)
        const firstExpires = Date.UTC(2027, 0, 10)
        const firstSigned = Date.UTC(2026, 11, 20)
        const initial = signedNotification({
            originalTransactionId: renewalOtx,
            appAccountToken: renewalToken,
            purchaseDate,
            expiresDate: firstExpires,
            notificationSignedDate: firstSigned,
            signedTransactionDate: firstSigned,
        })
        createdNotificationUuids.push(initial.notificationUuid)
        expect((await app.handle(webhookRequest(initial.signedPayload))).status).toBe(200)

        const newerExpires = Date.UTC(2027, 1, 10)
        const newerSigned = Date.UTC(2027, 0, 10, 0, 0, 10)
        currentNow = new Date(newerSigned)
        const renewal = signedNotification({
            notificationType: "DID_RENEW",
            subtype: null,
            originalTransactionId: renewalOtx,
            appAccountToken: renewalToken,
            purchaseDate,
            expiresDate: newerExpires,
            notificationSignedDate: newerSigned,
            signedTransactionDate: newerSigned,
        })
        createdNotificationUuids.push(renewal.notificationUuid)
        expect((await app.handle(webhookRequest(renewal.signedPayload))).status).toBe(200)

        const olderSigned = Date.UTC(2027, 0, 10, 0, 0, 5)
        const olderExpire = signedNotification({
            notificationType: "EXPIRED",
            subtype: null,
            originalTransactionId: renewalOtx,
            appAccountToken: renewalToken,
            purchaseDate,
            expiresDate: firstExpires,
            notificationSignedDate: olderSigned,
            signedTransactionDate: olderSigned,
        })
        createdNotificationUuids.push(olderExpire.notificationUuid)
        expect((await app.handle(webhookRequest(olderExpire.signedPayload))).status).toBe(
            200,
        )

        const afterLateExpire = await app.handle(
            authedRequest("/v1/me/entitlements", "GET", renewalUserId),
        )
        const afterLateBody = (await afterLateExpire.json()) as EntitlementResponse
        expect(afterLateBody.supporter.is_supporter).toBe(true)
        expect(new Date(afterLateBody.supporter.supporter_expires_at!).toISOString()).toBe(
            new Date(newerExpires).toISOString(),
        )
        const renewalPayments = await supporterPaymentRows(renewalOtx)
        expect(renewalPayments).toHaveLength(1)
        expect(
            new Date(renewalPayments[0]!.signed_at as string).toISOString(),
        ).toBe(new Date(newerSigned).toISOString())
        expect(
            new Date(renewalPayments[0]!.supporter_expires_at as string).toISOString(),
        ).toBe(new Date(newerExpires).toISOString())
        const renewalEntitlements = await entitlementRows(undefined, renewalOtx)
        expect(
            new Date(renewalEntitlements[0]!.expires_at as string).toISOString(),
        ).toBe(new Date(newerExpires).toISOString())
        expect(await badgeHeld(renewalUserId)).toBe(true)

        const refundUserId = await createUser("app_store_late_renew")
        const refundToken = await issueBoundToken(app, refundUserId)
        const refundOtx = trackTransaction(`otx-${crypto.randomUUID()}`)
        const refundPurchase = Date.UTC(2026, 11, 1)
        const refundPeriodEnd = Date.UTC(2027, 0, 10)
        const refundInitial = signedNotification({
            originalTransactionId: refundOtx,
            appAccountToken: refundToken,
            purchaseDate: refundPurchase,
            expiresDate: refundPeriodEnd,
            notificationSignedDate: firstSigned,
            signedTransactionDate: firstSigned,
        })
        createdNotificationUuids.push(refundInitial.notificationUuid)
        expect((await app.handle(webhookRequest(refundInitial.signedPayload))).status).toBe(
            200,
        )
        const refundSigned = Date.UTC(2027, 0, 10, 0, 0, 10)
        currentNow = new Date(refundSigned)
        const refund = signedNotification({
            notificationType: "REFUND",
            subtype: null,
            originalTransactionId: refundOtx,
            appAccountToken: refundToken,
            purchaseDate: refundPurchase,
            expiresDate: refundPeriodEnd,
            revocationDate: refundSigned,
            notificationSignedDate: refundSigned,
            signedTransactionDate: refundSigned,
        })
        createdNotificationUuids.push(refund.notificationUuid)
        expect((await app.handle(webhookRequest(refund.signedPayload))).status).toBe(200)
        expect((await userSupporterState(refundUserId)).is_supporter).toBe(false)
        expect(await badgeHeld(refundUserId)).toBe(false)

        const lateRenewSigned = Date.UTC(2027, 0, 10, 0, 0, 5)
        const lateRenew = signedNotification({
            notificationType: "DID_RENEW",
            subtype: null,
            originalTransactionId: refundOtx,
            appAccountToken: refundToken,
            purchaseDate: refundPurchase,
            expiresDate: newerExpires,
            notificationSignedDate: lateRenewSigned,
            signedTransactionDate: lateRenewSigned,
        })
        createdNotificationUuids.push(lateRenew.notificationUuid)
        expect((await app.handle(webhookRequest(lateRenew.signedPayload))).status).toBe(
            200,
        )
        const afterLateRenew = await app.handle(
            authedRequest("/v1/me/entitlements", "GET", refundUserId),
        )
        expect(
            ((await afterLateRenew.json()) as EntitlementResponse).supporter
                .is_supporter,
        ).toBe(false)
        expect(await badgeHeld(refundUserId)).toBe(false)
        const refundPayments = await supporterPaymentRows(refundOtx)
        expect(refundPayments).toHaveLength(1)
        expect(refundPayments[0]!.revoked_at).not.toBeNull()
        expect(
            new Date(refundPayments[0]!.signed_at as string).toISOString(),
        ).toBe(new Date(refundSigned).toISOString())
        expect(
            new Date(refundPayments[0]!.supporter_expires_at as string).toISOString(),
        ).toBe(new Date(refundPeriodEnd).toISOString())
    })

    test("resubscribing after status ended restores it on the same account", async () => {
        const userId = await createUser("app_store_resubscribe")
        let currentNow = new Date("2026-12-20T00:00:00.000Z")
        const app = buildApp({ now: () => currentNow })
        const token = await issueBoundToken(app, userId)
        const originalTransactionId = trackTransaction(`otx-${crypto.randomUUID()}`)
        const purchaseDate = Date.UTC(2026, 11, 20)
        const firstExpires = Date.UTC(2026, 11, 31)
        const firstSigned = Date.UTC(2026, 11, 20)
        const initial = signedNotification({
            originalTransactionId,
            appAccountToken: token,
            purchaseDate,
            expiresDate: firstExpires,
            notificationSignedDate: firstSigned,
            signedTransactionDate: firstSigned,
        })
        createdNotificationUuids.push(initial.notificationUuid)
        expect((await app.handle(webhookRequest(initial.signedPayload))).status).toBe(200)
        expect(await badgeHeld(userId)).toBe(true)

        const expiredSigned = Date.UTC(2027, 0, 1, 0, 0, 1)
        currentNow = new Date(expiredSigned)
        const expired = signedNotification({
            notificationType: "EXPIRED",
            subtype: null,
            originalTransactionId,
            appAccountToken: token,
            purchaseDate,
            expiresDate: firstExpires,
            notificationSignedDate: expiredSigned,
            signedTransactionDate: expiredSigned,
        })
        createdNotificationUuids.push(expired.notificationUuid)
        expect((await app.handle(webhookRequest(expired.signedPayload))).status).toBe(200)
        expect((await userSupporterState(userId)).is_supporter).toBe(false)
        expect(await badgeHeld(userId)).toBe(false)

        const resubscribeSigned = Date.UTC(2027, 0, 5)
        currentNow = new Date(resubscribeSigned)
        const resubscribeExpires = Date.UTC(2027, 1, 5)
        const resubscribe = signedNotification({
            notificationType: "SUBSCRIBED",
            subtype: "RESUBSCRIBE",
            originalTransactionId,
            appAccountToken: token,
            purchaseDate: resubscribeSigned,
            expiresDate: resubscribeExpires,
            notificationSignedDate: resubscribeSigned,
            signedTransactionDate: resubscribeSigned,
        })
        createdNotificationUuids.push(resubscribe.notificationUuid)
        expect(
            (await app.handle(webhookRequest(resubscribe.signedPayload))).status,
        ).toBe(200)

        const read = await app.handle(authedRequest("/v1/me/entitlements", "GET", userId))
        const body = (await read.json()) as EntitlementResponse
        expect(body.supporter.is_supporter).toBe(true)
        expect(new Date(body.supporter.supporter_expires_at!).toISOString()).toBe(
            new Date(resubscribeExpires).toISOString(),
        )
        expect(await badgeHeld(userId)).toBe(true)
        const payments = await supporterPaymentRows(originalTransactionId)
        expect(payments).toHaveLength(1)
        expect(payments[0]!.user_id).toBe(userId)
        expect(new Date(payments[0]!.supporter_expires_at as string).toISOString()).toBe(
            new Date(resubscribeExpires).toISOString(),
        )
    })
})
