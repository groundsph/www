import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import crypto, { randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import path from "node:path"
import { Client } from "pg"
import { reachableDatabaseUrl } from "../../__tests__/support"

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

const liveDatabaseUrl = await reachableDatabaseUrl()
if (liveDatabaseUrl) process.env.DATABASE_URL = liveDatabaseUrl

const { createApp } = await import("../../app")

const IOS_TESTER = "iOS Tester"
const APP_STORE_BUNDLE_ID = "com.groundsph.app"
const TRUSTED_ORIGIN = "https://grounds.ph"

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

const UNTRUSTED_ROOT_CERT = `-----BEGIN CERTIFICATE-----
MIIBpjCCAUygAwIBAgIUMiFiK/i1P55Zk/WA1mL7FTMpocUwCgYIKoZIzj0EAwIw
OTEXMBUGA1UEAwwOVW50cnVzdGVkIFJvb3QxETAPBgNVBAoMCEF0dGFja2VyMQsw
CQYDVQQGEwJVUzAeFw0yNzAxMDIxMjI3NThaFw00NjAzMDMxMjI3NThaMDkxFzAV
BgNVBAMMDlVudHJ1c3RlZCBSb290MREwDwYDVQQKDAhBdHRhY2tlcjELMAkGA1UE
BhMCVVMwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAAR1FajwQQVBSM8T7bjsF2Mz
V+AwDepq5W2Pht1NiYVVciRPPIBR/T8/LyZU5PpoEmbjlT9gZ3b8rid97wAH+BQu
ozIwMDAdBgNVHQ4EFgQU2y+FeZTQUv6neUQ08h9kjVjY56swDwYDVR0TAQH/BAUw
AwEB/zAKBggqhkjOPQQDAgNIADBFAiEA4sWLK4BiMrHscj0qf4fY84/pzVK/nzEg
JB+KPlczs20CIEAJe4AoG86hAN2u8ckbpjeu922AprpHRP/+2IdLOMDH
-----END CERTIFICATE-----`

const UNTRUSTED_LEAF_CERT = `-----BEGIN CERTIFICATE-----
MIIBtjCCAVygAwIBAgIUcAdpEIPfY/PM/TrhVJJqaATCjQ8wCgYIKoZIzj0EAwIw
OTEXMBUGA1UEAwwOVW50cnVzdGVkIFJvb3QxETAPBgNVBAoMCEF0dGFja2VyMQsw
CQYDVQQGEwJVUzAeFw0yNzAxMDIxMjI3NThaFw00NjAzMDMxMjI3NThaMDkxFzAV
BgNVBAMMDlVudHJ1c3RlZCBMZWFmMREwDwYDVQQKDAhBdHRhY2tlcjELMAkGA1UE
BhMCVVMwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAAQa87AXzV6Wu4EIWBOLwDp+
bDB5K1VuiSNz1Z+pVOJHmUTi9EtKkLF0jaSNIUHSZq4pV9jZXkeHb41yDZCprwZ9
o0IwQDAdBgNVHQ4EFgQUejRbQZJntlebS7fVF9RskS4fCBswHwYDVR0jBBgwFoAU
2y+FeZTQUv6neUQ08h9kjVjY56swCgYIKoZIzj0EAwIDSAAwRQIgNdxjwXxL/Mlb
evLnxxFv6ZkZNM3mVAvWN6VZgm9bm+QCIQDmBwF6l+kkGKbM5cwlVfofhGqSrZsv
ydhGp4QYWjbi4A==
-----END CERTIFICATE-----`

const UNTRUSTED_LEAF_KEY = `-----BEGIN EC PRIVATE KEY-----
MHcCAQEEIEYoCGzfA+cZiBULH+PIrN5e9k3n/ckrbH5bT5AUSNt4oAoGCCqGSM49
AwEHoUQDQgAEGvOwF81elruBCFgTi8A6fmwweStVbokjc9WfqVTiR5lE4vRLSpCx
dI2kjSFB0mauKVfY2V5Hh2+Ncg2Qqa8GfQ==
-----END EC PRIVATE KEY-----`

type ErrorEnvelope = {
    error: { code: string; message: string; details: Record<string, unknown> }
    request_id: string
    server_time: string
}

interface TestUser {
    id: string
    username: string
}

const createdUserIds: string[] = []
const createdBadgeIds: string[] = []
let client: Client | null = null

async function dbClient(): Promise<Client> {
    if (!client) {
        client = new Client({ connectionString: liveDatabaseUrl! })
        await client.connect()
    }
    return client
}

async function createUser(): Promise<TestUser> {
    const id = randomUUID()
    const username = `t02_${id.replace(/-/g, "").slice(-14)}`
    const db = await dbClient()
    await db.query(
        `INSERT INTO "user"
            (id, name, email, username, role, is_private, profile_completed)
         VALUES ($1, $2, $3, $4, 'user', false, true)`,
        [id, `Ticket 02 ${id.slice(0, 8)}`, `${username}@example.com`, username],
    )
    createdUserIds.push(id)
    return { id, username }
}

async function createBadgeDefinition(name: string): Promise<{ id: string; name: string }> {
    const db = await dbClient()
    const existing = await db.query<{ id: string; name: string }>(
        "SELECT id, name FROM badge_definitions WHERE name = $1 LIMIT 1",
        [name],
    )
    if (existing.rows[0]) {
        return { id: String(existing.rows[0].id), name }
    }
    const id = randomUUID()
    await db.query(
        `INSERT INTO badge_definitions
            (id, name, description, image_url, category, rarity)
         VALUES ($1, $2, 'Installed GroundsPH from TestFlight.', 'https://cdn.test/ios-tester.png',
                 'achievement', 'common')`,
        [id, name],
    )
    createdBadgeIds.push(id)
    return { id, name }
}

async function parkDefinition(name: string): Promise<{ id: string; name: string } | null> {
    const db = await dbClient()
    const existing = await db.query<{ id: string; name: string }>(
        "SELECT id, name FROM badge_definitions WHERE name = $1 LIMIT 1",
        [name],
    )
    const row = existing.rows[0]
    if (!row) return null
    await db.query("UPDATE badge_definitions SET name = $2 WHERE id = $1", [
        row.id,
        `Parked ${randomUUID()}`,
    ])
    return { id: String(row.id), name }
}

async function restoreDefinition(parked: { id: string; name: string }): Promise<void> {
    const db = await dbClient()
    await db.query("UPDATE badge_definitions SET name = $2 WHERE id = $1", [
        parked.id,
        parked.name,
    ])
}

async function badgeRows(
    userId: string,
    badgeId?: string,
): Promise<Array<{ badge_id: string; awarded_at: Date; evidence_url: string | null }>> {
    const db = await dbClient()
    const result = await db.query<{
        badge_id: string
        awarded_at: Date
        evidence_url: string | null
    }>(
        badgeId
            ? `SELECT badge_id, awarded_at, evidence_url FROM user_badges
                WHERE user_id = $1 AND badge_id = $2`
            : "SELECT badge_id, awarded_at, evidence_url FROM user_badges WHERE user_id = $1",
        badgeId ? [userId, badgeId] : [userId],
    )
    return result.rows
}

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

const DEFAULT_CHAIN = [TEST_LEAF_CERT, TEST_INTERMEDIATE_CERT, TEST_ROOT_CERT]

function signJws(
    payload: Record<string, unknown>,
    options: {
        key?: string
        certChain?: string[]
        tamperPayload?: Record<string, unknown>
    } = {},
): string {
    const header = {
        alg: "ES256",
        x5c: (options.certChain ?? DEFAULT_CHAIN).map(certDer),
    }
    const headerPart = b64url(JSON.stringify(header))
    const payloadPart = b64url(JSON.stringify(payload))
    const signature = crypto.sign(
        "sha256",
        Buffer.from(`${headerPart}.${payloadPart}`),
        {
            key: options.key ?? TEST_LEAF_KEY,
            dsaEncoding: "ieee-p1363",
        },
    )
    const signedPayloadPart = options.tamperPayload
        ? b64url(JSON.stringify(options.tamperPayload))
        : payloadPart
    return `${headerPart}.${signedPayloadPart}.${b64url(signature)}`
}

function sandboxProof(
    payload: Record<string, unknown> = {},
    options: Parameters<typeof signJws>[1] = {},
): string {
    return signJws(
        {
            bundleId: APP_STORE_BUNDLE_ID,
            receiptType: "Sandbox",
            appTransactionId: randomUUID(),
            receiptCreationDate: Date.now(),
            ...payload,
        },
        options,
    )
}

function makeApp() {
    const tokens = new Map<string, string>()
    const app = createApp({
        allowedOrigins: [TRUSTED_ORIGIN],
        entitlements: {
            appStoreRootCertificates: [TEST_ROOT_CERT],
        },
        identity: {
            resolveSession: async (request: Request) => {
                const cookie = request.headers.get("cookie") ?? ""
                const match = cookie.match(
                    /(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=([^;]+)/,
                )
                if (!match) return null
                const userId = tokens.get(match[1]!)
                if (!userId) return null
                return {
                    id: `session-${userId}`,
                    userId,
                    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                    user: {
                        id: userId,
                        email: `${userId}@example.com`,
                        name: userId,
                        image: null,
                    },
                }
            },
        },
    })

    async function request(
        method: string,
        routePath: string,
        user?: TestUser,
        body?: unknown,
        options: { omitBody?: boolean } = {},
    ) {
        const headers: Record<string, string> = {}
        if (user) {
            const token = `t-${user.id}`
            tokens.set(token, user.id)
            headers.cookie = `better-auth.session_token=${token}`
            headers.origin = TRUSTED_ORIGIN
        }
        if (!options.omitBody) headers["content-type"] = "application/json"
        return app.handle(
            new Request(`http://localhost${routePath}`, {
                method,
                headers,
                ...(options.omitBody || body === undefined
                    ? {}
                    : { body: JSON.stringify(body) }),
            }),
        )
    }

    return { request }
}

beforeEach(() => {
    createdUserIds.length = 0
    createdBadgeIds.length = 0
})

afterEach(async () => {
    if (!client || liveDatabaseUrl === null) return
    try {
        if (createdUserIds.length > 0) {
            await client.query('DELETE FROM "user" WHERE id = ANY($1::uuid[])', [
                createdUserIds,
            ])
        }
        if (createdBadgeIds.length > 0) {
            await client.query(
                "DELETE FROM badge_definitions WHERE id = ANY($1::uuid[])",
                [createdBadgeIds],
            )
        }
    } finally {
        createdUserIds.length = 0
        createdBadgeIds.length = 0
    }
})

describe("POST /v1/me/badges/ios-tester", () => {
    test.skipIf(liveDatabaseUrl === null)(
        "a validly signed Sandbox proof gives the Badge once; a repeat changes nothing and keeps the first awarded_at",
        async () => {
            const alice = await createUser()
            const definition = await createBadgeDefinition(IOS_TESTER)
            const { request } = makeApp()
            const proof = sandboxProof()

            const first = await request(
                "POST",
                "/v1/me/badges/ios-tester",
                alice,
                { signed_app_transaction: proof },
            )
            expect(first.status).toBe(200)
            const firstBody = (await first.json()) as {
                awarded: boolean
                awarded_at: string
                badge: { id: string; name: string; description: string; image_url: string }
            }
            expect(firstBody.awarded).toBe(true)
            expect(firstBody.badge.id).toBe(definition.id)
            expect(firstBody.badge.name).toBe(IOS_TESTER)
            expect(firstBody.badge.image_url).toBe("https://cdn.test/ios-tester.png")
            expect(typeof firstBody.awarded_at).toBe("string")
            expect(firstBody.awarded_at).not.toBeNull()

            const stored = await badgeRows(alice.id, definition.id)
            expect(stored).toHaveLength(1)
            expect(stored[0]!.awarded_at.toISOString()).toBe(firstBody.awarded_at)
            expect(stored[0]!.evidence_url).toBeNull()

            await Bun.sleep(10)
            const second = await request(
                "POST",
                "/v1/me/badges/ios-tester",
                alice,
                { signed_app_transaction: proof },
            )
            expect(second.status).toBe(200)
            const secondBody = (await second.json()) as {
                awarded: boolean
                awarded_at: string
            }
            expect(secondBody.awarded).toBe(false)
            expect(secondBody.awarded_at).toBe(firstBody.awarded_at)

            const kept = await badgeRows(alice.id, definition.id)
            expect(kept).toHaveLength(1)
            expect(kept[0]!.awarded_at.toISOString()).toBe(firstBody.awarded_at)
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "a Sandbox proof is accepted whether Apple names the environment receiptType, environment or both",
        async () => {
            const definition = await createBadgeDefinition(IOS_TESTER)
            const cases = [
                {
                    label: "receiptType only",
                    payload: { receiptType: "Sandbox", environment: undefined },
                },
                {
                    label: "environment only",
                    payload: { receiptType: undefined, environment: "Sandbox" },
                },
                {
                    label: "both Sandbox",
                    payload: { receiptType: "Sandbox", environment: "Sandbox" },
                },
            ]
            for (const testCase of cases) {
                const alice = await createUser()
                const { request } = makeApp()
                const response = await request(
                    "POST",
                    "/v1/me/badges/ios-tester",
                    alice,
                    { signed_app_transaction: sandboxProof(testCase.payload) },
                )
                expect(response.status, testCase.label).toBe(200)
                const body = (await response.json()) as { awarded: boolean }
                expect(body.awarded, testCase.label).toBe(true)
                expect(
                    await badgeRows(alice.id, definition.id),
                    testCase.label,
                ).toHaveLength(1)
            }
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "each refusal gives nothing: altered payload, untrusted chain, another app, Production, Xcode, no environment and conflicting environments",
        async () => {
            const alice = await createUser()
            const definition = await createBadgeDefinition(IOS_TESTER)
            const { request } = makeApp()

            const untrustedChainProof = signJws(
                {
                    bundleId: APP_STORE_BUNDLE_ID,
                    receiptType: "Sandbox",
                },
                {
                    key: UNTRUSTED_LEAF_KEY,
                    certChain: [UNTRUSTED_LEAF_CERT, UNTRUSTED_ROOT_CERT],
                },
            )

            const cases: Array<{
                label: string
                proof: string
                reason: string
            }> = [
                {
                    label: "altered payload",
                    proof: sandboxProof(
                        {},
                        { tamperPayload: { bundleId: "com.groundsph.tampered", receiptType: "Sandbox" } },
                    ),
                    reason: "invalid_signature",
                },
                {
                    label: "untrusted certificate chain",
                    proof: untrustedChainProof,
                    reason: "invalid_signature",
                },
                {
                    label: "another app",
                    proof: sandboxProof({ bundleId: "com.example.other" }),
                    reason: "bundle_id_mismatch",
                },
                {
                    label: "Production proof",
                    proof: sandboxProof({ receiptType: "Production" }),
                    reason: "environment_mismatch",
                },
                {
                    label: "Xcode proof",
                    proof: sandboxProof({ receiptType: "Xcode" }),
                    reason: "environment_mismatch",
                },
                {
                    label: "no environment",
                    proof: sandboxProof({ receiptType: undefined, environment: undefined }),
                    reason: "environment_mismatch",
                },
                {
                    label: "conflicting environments",
                    proof: sandboxProof({
                        receiptType: "Sandbox",
                        environment: "Production",
                    }),
                    reason: "environment_mismatch",
                },
                {
                    label: "environment field says Xcode",
                    proof: sandboxProof({
                        receiptType: undefined,
                        environment: "Xcode",
                    }),
                    reason: "environment_mismatch",
                },
            ]

            for (const testCase of cases) {
                const response = await request(
                    "POST",
                    "/v1/me/badges/ios-tester",
                    alice,
                    { signed_app_transaction: testCase.proof },
                )
                expect(response.status, testCase.label).toBe(403)
                const body = (await response.json()) as ErrorEnvelope
                expect(body.error.code, testCase.label).toBe("forbidden")
                expect(body.error.details.reason, testCase.label).toBe(
                    testCase.reason,
                )
                expect(
                    await badgeRows(alice.id, definition.id),
                    testCase.label,
                ).toHaveLength(0)
            }
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "a missing or empty body gives nothing",
        async () => {
            const alice = await createUser()
            const definition = await createBadgeDefinition(IOS_TESTER)
            const { request } = makeApp()

            const cases: Array<{
                label: string
                body?: unknown
                omitBody?: boolean
            }> = [
                { label: "no body", omitBody: true },
                { label: "empty object", body: {} },
                { label: "empty proof", body: { signed_app_transaction: "" } },
                { label: "null proof", body: { signed_app_transaction: null } },
            ]
            for (const testCase of cases) {
                const response = await request(
                    "POST",
                    "/v1/me/badges/ios-tester",
                    alice,
                    testCase.body,
                    { omitBody: testCase.omitBody },
                )
                expect(response.status, testCase.label).toBe(422)
                const body = (await response.json()) as ErrorEnvelope
                expect(body.error.code, testCase.label).toBe("validation_failed")
                expect(
                    await badgeRows(alice.id, definition.id),
                    testCase.label,
                ).toHaveLength(0)
            }
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "a request with no session is refused before the proof is read",
        async () => {
            const alice = await createUser()
            const definition = await createBadgeDefinition(IOS_TESTER)
            const { request } = makeApp()
            const tampered = sandboxProof(
                {},
                { tamperPayload: { bundleId: APP_STORE_BUNDLE_ID, receiptType: "Sandbox" } },
            )

            const withTampered = await request(
                "POST",
                "/v1/me/badges/ios-tester",
                undefined,
                { signed_app_transaction: tampered },
            )
            expect(withTampered.status).toBe(401)
            const tamperedBody = (await withTampered.json()) as ErrorEnvelope
            expect(tamperedBody.error.code).toBe("unauthenticated")
            expect(tamperedBody.error.message).toBe("Authentication is required.")

            const withValid = await request(
                "POST",
                "/v1/me/badges/ios-tester",
                undefined,
                { signed_app_transaction: sandboxProof() },
            )
            expect(withValid.status).toBe(401)
            expect(((await withValid.json()) as ErrorEnvelope).error.code).toBe(
                "unauthenticated",
            )
            expect(await badgeRows(alice.id, definition.id)).toHaveLength(0)
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "a person given the Badge by hand keeps their original date",
        async () => {
            const alice = await createUser()
            const definition = await createBadgeDefinition(IOS_TESTER)
            const original = new Date("2026-03-04T05:06:07.000Z")
            const db = await dbClient()
            await db.query(
                `INSERT INTO user_badges (id, user_id, badge_id, awarded_at)
                 VALUES ($1, $2, $3, $4)`,
                [randomUUID(), alice.id, definition.id, original],
            )
            const { request } = makeApp()

            const response = await request(
                "POST",
                "/v1/me/badges/ios-tester",
                alice,
                { signed_app_transaction: sandboxProof() },
            )
            expect(response.status).toBe(200)
            const body = (await response.json()) as {
                awarded: boolean
                awarded_at: string
            }
            expect(body.awarded).toBe(false)
            expect(body.awarded_at).toBe(original.toISOString())
            const rows = await badgeRows(alice.id, definition.id)
            expect(rows).toHaveLength(1)
            expect(rows[0]!.awarded_at.toISOString()).toBe(original.toISOString())
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "the award refreshes the person's Cafe Journey widget data",
        async () => {
            const alice = await createUser()
            await createBadgeDefinition(IOS_TESTER)
            const { request } = makeApp()

            const awarded = await request(
                "POST",
                "/v1/me/badges/ios-tester",
                alice,
                { signed_app_transaction: sandboxProof() },
            )
            expect(awarded.status).toBe(200)
            expect(((await awarded.json()) as { awarded: boolean }).awarded).toBe(true)

            const db = await dbClient()
            const snapshots = await db.query<{
                payload: { badges: number; badge_list: Array<{ name: string }> }
            }>(
                `SELECT payload FROM widget_snapshots
                  WHERE user_id = $1 AND kind = 'journey'`,
                [alice.id],
            )
            expect(snapshots.rows).toHaveLength(1)
            expect(snapshots.rows[0]!.payload.badges).toBe(1)
            expect(
                snapshots.rows[0]!.payload.badge_list.map((badge) => badge.name),
            ).toContain(IOS_TESTER)
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "when the iOS Tester definition does not exist, the request reports an error and gives nothing",
        async () => {
            const alice = await createUser()
            const parked = await parkDefinition(IOS_TESTER)
            const logged = spyOn(console, "error").mockImplementation(() => {})
            try {
                const { request } = makeApp()
                const response = await request(
                    "POST",
                    "/v1/me/badges/ios-tester",
                    alice,
                    { signed_app_transaction: sandboxProof() },
                )
                expect(response.status).toBe(500)
                const body = (await response.json()) as ErrorEnvelope
                expect(body.error.code).toBe("internal_error")
                expect(body.error.message).toContain(IOS_TESTER)
                expect(logged).toHaveBeenCalled()
                expect(await badgeRows(alice.id)).toHaveLength(0)
            } finally {
                logged.mockRestore()
                if (parked) await restoreDefinition(parked)
            }
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "the proof is never stored or logged",
        async () => {
            const alice = await createUser()
            const definition = await createBadgeDefinition(IOS_TESTER)
            const { request } = makeApp()
            const validProof = sandboxProof()
            const refusedProof = sandboxProof({
                bundleId: "com.example.other",
            })
            const spies = (
                ["log", "info", "warn", "error", "debug"] as const
            ).map((method) =>
                spyOn(console, method).mockImplementation(() => {}),
            )
            try {
                const accepted = await request(
                    "POST",
                    "/v1/me/badges/ios-tester",
                    alice,
                    { signed_app_transaction: validProof },
                )
                expect(accepted.status).toBe(200)
                const acceptedBody = await accepted.text()
                expect(acceptedBody).not.toContain(validProof)

                const refused = await request(
                    "POST",
                    "/v1/me/badges/ios-tester",
                    alice,
                    { signed_app_transaction: refusedProof },
                )
                expect(refused.status).toBe(403)
                const refusedBody = await refused.text()
                expect(refusedBody).not.toContain(refusedProof)

                const loggedValues = spies.flatMap((spy) =>
                    spy.mock.calls.map((args) =>
                        args
                            .map((arg) =>
                                typeof arg === "string"
                                    ? arg
                                    : arg instanceof Error
                                      ? `${arg.message} ${arg.stack ?? ""}`
                                      : JSON.stringify(arg),
                            )
                            .join(" "),
                    ),
                )
                for (const logged of loggedValues) {
                    expect(logged).not.toContain(validProof)
                    expect(logged).not.toContain(refusedProof)
                }

                const db = await dbClient()
                const stored = await db.query(
                    "SELECT * FROM user_badges WHERE user_id = $1 AND badge_id = $2",
                    [alice.id, definition.id],
                )
                expect(stored.rows).toHaveLength(1)
                expect(stored.rows[0].evidence_url).toBeNull()
                const serialized = JSON.stringify(stored.rows)
                expect(serialized).not.toContain(validProof)
                expect(serialized).not.toContain(refusedProof)
            } finally {
                for (const spy of spies) spy.mockRestore()
            }
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "the endpoint awards by badge name through the shared function and the committed API document includes the request",
        async () => {
            const recordsSource = readFileSync(
                path.resolve(import.meta.dir, "../records.ts"),
                "utf8",
            )
            const routeStart = recordsSource.indexOf(
                'apiPath("/me/badges/ios-tester")',
            )
            expect(routeStart).toBeGreaterThan(-1)
            const routeBody = recordsSource.slice(routeStart)
            expect(routeBody).toContain("awardBadgeByName(")
            expect(routeBody).toContain("BADGE_NAME.IOS_TESTER")

            const openapi = JSON.parse(
                readFileSync(
                    path.resolve(import.meta.dir, "../../../openapi.json"),
                    "utf8",
                ),
            ) as {
                paths: Record<
                    string,
                    {
                        post?: {
                            requestBody?: {
                                content?: {
                                    "application/json"?: {
                                        schema?: {
                                            required?: string[]
                                            properties?: Record<string, unknown>
                                        }
                                    }
                                }
                            }
                        }
                    }
                >
            }
            const operation = openapi.paths["/v1/me/badges/ios-tester"]?.post
            expect(operation).toBeDefined()
            const schema =
                operation?.requestBody?.content?.["application/json"]?.schema
            expect(schema?.required).toContain("signed_app_transaction")
            expect(schema?.properties).toHaveProperty("signed_app_transaction")
        },
    )
})
