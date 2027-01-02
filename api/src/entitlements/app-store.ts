import { X509Certificate, verify as cryptoVerify } from "node:crypto"
import { ApiError } from "../contract/errors"

/**
 * Apple Root CA - G3, the anchor App Store Server Notifications V2 chains to.
 * Its SHA-256 fingerprint is 63:34:3A:BF:B8:9A:6A:03:EB:B5:7E:9B:3F:5F:A7:BE:
 * 7C:4F:5C:75:6F:30:17:B3:A8:C4:88:C3:65:3E:91:79.
 */
export const APPLE_ROOT_CA_G3_PEM = `-----BEGIN CERTIFICATE-----
MIICQzCCAcmgAwIBAgIILcX8iNLFS5UwCgYIKoZIzj0EAwMwZzEbMBkGA1UEAwwS
QXBwbGUgUm9vdCBDQSAtIEczMSYwJAYDVQQLDB1BcHBsZSBDZXJ0aWZpY2F0aW9u
IEF1dGhvcml0eTETMBEGA1UECgwKQXBwbGUgSW5jLjELMAkGA1UEBhMCVVMwHhcN
MTQwNDMwMTgxOTA2WhcNMzkwNDMwMTgxOTA2WjBnMRswGQYDVQQDDBJBcHBsZSBS
b290IENBIC0gRzMxJjAkBgNVBAsMHUFwcGxlIENlcnRpZmljYXRpb24gQXV0aG9y
aXR5MRMwEQYDVQQKDApBcHBsZSBJbmMuMQswCQYDVQQGEwJVUzB2MBAGByqGSM49
AgEGBSuBBAAiA2IABJjpLz1AcqTtkyJygRMc3RCV8cWjTnHcFBbZDuWmBSp3ZHtf
TjjTuxxEtX/1H7YyYl3J6YRbTzBPEVoA/VhYDKX1DyxNB0cTddqXl5dvMVztK517
IDvYuVTZXpmkOlEKMaNCMEAwHQYDVR0OBBYEFLuw3qFYM4iapIqZ3r6966/ayySr
MA8GA1UdEwEB/wQFMAMBAf8wDgYDVR0PAQH/BAQDAgEGMAoGCCqGSM49BAMDA2gA
MGUCMQCD6cHEFl4aXTQY2e3v9GwOAEZLuN+yRhHFD/3meoyhpmvOwgPUnPWTxnS4
at+qIxUCMG1mihDK1A3UT82NQz60imOlM27jbdoXt2QfyFMm+YhidDkLF1vLUagM
6BgD56KyKA==
-----END CERTIFICATE-----`

export const APP_STORE_ROOT_CERTIFICATES_ENV = "APP_STORE_ROOT_CA_PEM"

export const APP_STORE_BUNDLE_ID = "com.groundsph.app"
export const APP_STORE_MONTHLY_PRODUCT_ID = "com.groundsph.app.supporter.monthly"
export const APP_STORE_ONE_MONTH_PRODUCT_ID = "com.groundsph.app.supporter.onemonth"
const APP_STORE_SUPPORTER_PRODUCT_IDS = new Set([
    APP_STORE_MONTHLY_PRODUCT_ID,
    APP_STORE_ONE_MONTH_PRODUCT_ID,
])
const APP_STORE_ENVIRONMENTS = new Set(["Production", "Sandbox"])

const APPLE_ROOT_CA_G3_FINGERPRINT =
    "63:34:3A:BF:B8:9A:6A:03:EB:B5:7E:9B:3F:5F:A7:BE:7C:4F:5C:75:6F:30:17:B3:A8:C4:88:C3:65:3E:91:79"

export interface AppStoreVerificationOptions {
    rootCertificates?: string[]
    now?: Date
}

export interface AppStoreTransaction {
    transactionId: string | null
    originalTransactionId: string
    bundleId: string | null
    productId: string
    purchaseDate: Date | null
    expiresDate: Date | null
    gracePeriodExpiresDate: Date | null
    signedDate: Date | null
    revocationDate: Date | null
    revocationReason: string | null
    appAccountToken: string | null
    environment: string | null
    /** Price in major currency units, converted from Apple's milliunits. */
    price: number | null
    currency: string | null
}

export interface AppStoreNotification {
    notificationUuid: string
    notificationType: string
    subtype: string | null
    signedDate: Date | null
    bundleId: string | null
    environment: string | null
    transaction: AppStoreTransaction | null
}

export interface AppStoreAppTransaction {
    bundleId: string | null
    /** Apple's `receiptType` field as sent, or undefined when absent. */
    receiptType: unknown
    /** Apple's `environment` field as sent, or undefined when absent. */
    environment: unknown
}

export type AppStoreRejectionReason =
    | "bundle_id_mismatch"
    | "product_mismatch"
    | "environment_mismatch"
    | "missing_transaction"

export type AppStoreAppTransactionRejectionReason = Extract<
    AppStoreRejectionReason,
    "bundle_id_mismatch" | "environment_mismatch"
>

export function appStoreAppTransactionRejectionReason(
    transaction: AppStoreAppTransaction,
): AppStoreAppTransactionRejectionReason | null {
    if (transaction.bundleId !== APP_STORE_BUNDLE_ID) {
        return "bundle_id_mismatch"
    }
    const environments = [transaction.receiptType, transaction.environment].filter(
        (value) => value !== undefined,
    )
    if (environments.length === 0) return "environment_mismatch"
    if (!environments.every((value) => value === "Sandbox")) {
        return "environment_mismatch"
    }
    return null
}

export function appStoreTransactionRejectionReason(
    transaction: AppStoreTransaction,
): AppStoreRejectionReason | null {
    if (transaction.bundleId !== APP_STORE_BUNDLE_ID) {
        return "bundle_id_mismatch"
    }
    if (!APP_STORE_SUPPORTER_PRODUCT_IDS.has(transaction.productId)) {
        return "product_mismatch"
    }
    if (
        transaction.environment === null ||
        !APP_STORE_ENVIRONMENTS.has(transaction.environment)
    ) {
        return "environment_mismatch"
    }
    return null
}

export function appStoreNotificationRejectionReason(
    notification: AppStoreNotification,
): AppStoreRejectionReason | null {
    if (notification.notificationType === "TEST") return null
    if (
        notification.bundleId !== null &&
        notification.bundleId !== APP_STORE_BUNDLE_ID
    ) {
        return "bundle_id_mismatch"
    }
    if (
        notification.environment !== null &&
        !APP_STORE_ENVIRONMENTS.has(notification.environment)
    ) {
        return "environment_mismatch"
    }
    if (!notification.transaction) return "missing_transaction"
    return appStoreTransactionRejectionReason(notification.transaction)
}

function invalidSignature(): ApiError {
    return new ApiError("unauthenticated", {
        message: "The App Store notification signature is invalid.",
    })
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value)
}

function pemCertificates(input: string | string[]): string[] {
    const raw = Array.isArray(input) ? input.join("\n") : input
    const matches = raw.match(
        /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g,
    )
    return matches ?? []
}

function trustedRoots(options: AppStoreVerificationOptions): X509Certificate[] {
    const configured =
        options.rootCertificates && options.rootCertificates.length > 0
            ? options.rootCertificates
            : process.env[APP_STORE_ROOT_CERTIFICATES_ENV]
              ? [process.env[APP_STORE_ROOT_CERTIFICATES_ENV]!]
              : [APPLE_ROOT_CA_G3_PEM]
    const roots: X509Certificate[] = []
    for (const pem of pemCertificates(configured)) {
        try {
            roots.push(new X509Certificate(pem))
        } catch {
            // Ignore an unparseable trust entry rather than trusting it.
        }
    }
    if (roots.length === 0) throw invalidSignature()
    return roots
}

function decodeBase64Url(part: string): Buffer {
    if (!/^[A-Za-z0-9_-]+$/.test(part)) throw invalidSignature()
    try {
        return Buffer.from(part, "base64url")
    } catch {
        throw invalidSignature()
    }
}

function decodeJson(part: string): Record<string, unknown> {
    let parsed: unknown
    try {
        parsed = JSON.parse(decodeBase64Url(part).toString("utf8"))
    } catch {
        throw invalidSignature()
    }
    if (!isRecord(parsed)) throw invalidSignature()
    return parsed
}

function assertCertificateIsValid(cert: X509Certificate, now: Date): void {
    const validFrom = Date.parse(cert.validFrom)
    const validTo = Date.parse(cert.validTo)
    if (!Number.isFinite(validFrom) || !Number.isFinite(validTo)) {
        throw invalidSignature()
    }
    const time = now.getTime()
    if (time < validFrom || time > validTo) throw invalidSignature()
}

function verifyCertificateChain(
    chain: X509Certificate[],
    options: AppStoreVerificationOptions,
): X509Certificate {
    if (chain.length === 0) throw invalidSignature()
    const now = options.now ?? new Date()
    for (const cert of chain) {
        assertCertificateIsValid(cert, now)
    }
    for (let index = 0; index < chain.length - 1; index += 1) {
        const child = chain[index]
        const parent = chain[index + 1]
        if (child.issuer !== parent.subject) throw invalidSignature()
        if (!child.verify(parent.publicKey)) throw invalidSignature()
    }

    const roots = trustedRoots(options)
    const last = chain[chain.length - 1]
    const anchored = roots.some((root) => {
        const fingerprint = root.fingerprint256.toUpperCase()
        if (
            last.fingerprint256.toUpperCase() === fingerprint ||
            last.raw.equals(root.raw)
        ) {
            if (
                fingerprint === APPLE_ROOT_CA_G3_FINGERPRINT &&
                last.fingerprint256.toUpperCase() !== fingerprint
            ) {
                return false
            }
            return last.subject === root.subject
        }
        return last.issuer === root.subject && last.verify(root.publicKey)
    })
    if (!anchored) throw invalidSignature()
    return chain[0]
}

/**
 * Verify an App Store Server API JWS (App Store Server Notifications V2
 * signedPayload and its nested signedTransactionInfo).
 *
 * The header must declare ES256 and carry an X.509 chain (x5c). Every
 * certificate is checked for validity, each child is verified against its
 * parent's public key, and the chain must terminate at a trusted root — by
 * default the embedded Apple Root CA - G3 fingerprint. Only then is the
 * ES256 signature over `header.payload` verified with the leaf key.
 */
export function verifyAppStoreJws(
    token: string,
    options: AppStoreVerificationOptions = {},
): Record<string, unknown> {
    if (typeof token !== "string") throw invalidSignature()
    const parts = token.split(".")
    if (parts.length !== 3) throw invalidSignature()
    const [headerPart, payloadPart, signaturePart] = parts
    if (!headerPart || !payloadPart || !signaturePart) throw invalidSignature()

    const header = decodeJson(headerPart)
    const payload = decodeJson(payloadPart)
    if (header.alg !== "ES256") throw invalidSignature()
    const x5c = header.x5c
    if (!Array.isArray(x5c) || x5c.length === 0) throw invalidSignature()
    if (!x5c.every((entry) => typeof entry === "string" && entry.length > 0)) {
        throw invalidSignature()
    }

    const chain: X509Certificate[] = []
    for (const entry of x5c as string[]) {
        try {
            chain.push(new X509Certificate(Buffer.from(entry, "base64")))
        } catch {
            throw invalidSignature()
        }
    }
    const leaf = verifyCertificateChain(chain, options)
    const signature = decodeBase64Url(signaturePart)
    const signingInput = Buffer.from(`${headerPart}.${payloadPart}`, "utf8")
    let valid = false
    try {
        valid = cryptoVerify(
            "sha256",
            signingInput,
            { key: leaf.publicKey, dsaEncoding: "ieee-p1363" },
            signature,
        )
    } catch {
        valid = false
    }
    if (!valid) throw invalidSignature()
    return payload
}

function optionalString(
    record: Record<string, unknown>,
    key: string,
): string | null {
    const value = record[key]
    return typeof value === "string" && value.length > 0 ? value : null
}

function requiredString(record: Record<string, unknown>, key: string): string {
    const value = optionalString(record, key)
    if (!value) {
        throw new ApiError("malformed_request", {
            message: "The App Store notification payload is invalid.",
        })
    }
    return value
}

function optionalDate(
    record: Record<string, unknown>,
    key: string,
): Date | null {
    const value = record[key]
    if (typeof value !== "number" || !Number.isFinite(value)) return null
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? null : date
}

function optionalNumber(
    record: Record<string, unknown>,
    key: string,
): number | null {
    const value = record[key]
    return typeof value === "number" && Number.isFinite(value) ? value : null
}

function optionalPrice(
    record: Record<string, unknown>,
    key: string,
): number | null {
    const value = optionalNumber(record, key)
    return value === null ? null : value / 1000
}

function optionalStringOrNumber(
    record: Record<string, unknown>,
    key: string,
): string | null {
    const value = record[key]
    if (typeof value === "string" && value.length > 0) return value
    if (typeof value === "number" && Number.isFinite(value)) return String(value)
    return null
}

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isUuid(value: string): boolean {
    return UUID_PATTERN.test(value)
}

function parseTransaction(
    signedTransactionInfo: string,
    options: AppStoreVerificationOptions,
): AppStoreTransaction {
    const transaction = verifyAppStoreJws(signedTransactionInfo, options)
    const originalTransactionId = requiredString(
        transaction,
        "originalTransactionId",
    )
    const productId = requiredString(transaction, "productId")
    const rawToken = optionalString(transaction, "appAccountToken")
    return {
        transactionId: optionalString(transaction, "transactionId"),
        originalTransactionId,
        bundleId: optionalString(transaction, "bundleId"),
        productId,
        purchaseDate: optionalDate(transaction, "purchaseDate"),
        expiresDate: optionalDate(transaction, "expiresDate"),
        gracePeriodExpiresDate: optionalDate(
            transaction,
            "gracePeriodExpiresDate",
        ),
        signedDate: optionalDate(transaction, "signedDate"),
        revocationDate: optionalDate(transaction, "revocationDate"),
        revocationReason: optionalStringOrNumber(transaction, "revocationReason"),
        appAccountToken:
            rawToken && isUuid(rawToken) ? rawToken.toLowerCase() : null,
        environment: optionalString(transaction, "environment"),
        price: optionalPrice(transaction, "price"),
        currency: optionalString(transaction, "currency"),
    }
}

export function parseAppStoreTransaction(
    signedTransaction: string,
    options: AppStoreVerificationOptions = {},
): AppStoreTransaction {
    return parseTransaction(signedTransaction, options)
}

export function parseAppStoreAppTransaction(
    signedAppTransaction: string,
    options: AppStoreVerificationOptions = {},
): AppStoreAppTransaction {
    const payload = verifyAppStoreJws(signedAppTransaction, options)
    return {
        bundleId: optionalString(payload, "bundleId"),
        receiptType: payload.receiptType,
        environment: payload.environment,
    }
}

export function parseAppStoreNotification(
    signedPayload: string,
    options: AppStoreVerificationOptions = {},
): AppStoreNotification {
    const payload = verifyAppStoreJws(signedPayload, options)
    const notificationType = requiredString(payload, "notificationType")
    const notificationUuid = requiredString(payload, "notificationUUID")
    const subtype = optionalString(payload, "subtype")
    const signedDate = optionalDate(payload, "signedDate")
    const data = isRecord(payload.data) ? payload.data : null
    const bundleId = optionalString(data ?? {}, "bundleId")
    const environment = optionalString(data ?? {}, "environment")

    if (notificationType === "TEST") {
        return {
            notificationUuid,
            notificationType,
            subtype,
            signedDate,
            bundleId,
            environment,
            transaction: null,
        }
    }

    if (!data) {
        throw new ApiError("malformed_request", {
            message: "The App Store notification payload is invalid.",
        })
    }
    const signedTransactionInfo = optionalString(data, "signedTransactionInfo")
    if (!signedTransactionInfo) {
        throw new ApiError("malformed_request", {
            message: "The App Store notification payload is invalid.",
        })
    }

    return {
        notificationUuid,
        notificationType,
        subtype,
        signedDate,
        bundleId,
        environment,
        transaction: parseTransaction(signedTransactionInfo, options),
    }
}
