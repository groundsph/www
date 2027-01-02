import { Elysia, t } from "elysia"
import { ApiError } from "../contract/errors"
import {
    parseAppStoreNotification,
    parseAppStoreTransaction,
    type AppStoreVerificationOptions,
} from "./app-store"
import {
    applyAppStoreNotification,
    attachAccountToken,
    issueAccountToken,
    readEntitlements,
    submitAppStoreTransaction,
} from "./service"

export interface EntitlementOptions {
    /** Overrides the pinned Apple Root CA - G3 chain for tests. */
    appStoreRootCertificates?: string[]
    now?: () => Date
}

export interface EntitlementPluginOptions extends EntitlementOptions {
    databaseUrl?: string
}

export function appStoreVerificationOptionsFor(
    options: EntitlementOptions,
): AppStoreVerificationOptions {
    const now = options.now ?? (() => new Date())
    return {
        rootCertificates: options.appStoreRootCertificates,
        get now() {
            return now()
        },
    }
}

const nullableString = t.Union([t.String(), t.Null()])

const entitlementSchema = t.Object({
    id: t.String(),
    product_id: t.String(),
    source: t.String(),
    status: t.String(),
    expires_at: nullableString,
    revoked_at: nullableString,
    original_transaction_id: nullableString,
    created_at: t.String(),
})

const entitlementsReadSchema = t.Object({
    entitlements: t.Array(entitlementSchema),
    supporter: t.Object({
        is_supporter: t.Boolean(),
        support_since: nullableString,
        supporter_expires_at: nullableString,
    }),
})

const accountTokenResponseSchema = t.Object({
    account_token: t.String(),
    created_at: t.String(),
})

const attachBodySchema = t.Object({
    account_token: t.String({ minLength: 1, maxLength: 64 }),
})

const submitAppStoreTransactionBodySchema = t.Object({
    signed_transaction: t.String({ minLength: 1, maxLength: 16384 }),
})

const attachResponseSchema = t.Object({
    account_token: t.String(),
    attached_count: t.Number(),
})

const appStoreNotificationResponseSchema = t.Object({
    accepted: t.Boolean(),
    duplicate: t.Boolean(),
    notification_type: t.String(),
    notification_uuid: t.String(),
    entitlement_id: nullableString,
})

interface ViewerContext {
    viewer?: { id: string } | null
}

function requireViewer(context: unknown): string {
    const viewer = (context as ViewerContext).viewer
    if (!viewer) throw new ApiError("unauthenticated")
    return viewer.id
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function entitlementRoutes(options: EntitlementPluginOptions = {}) {
    const now = options.now ?? (() => new Date())
    const verificationOptions = appStoreVerificationOptionsFor(options)

    const app = new Elysia({ name: "grounds-entitlements" })

    app.get(
        "/v1/me/entitlements",
        async (context) => {
            const userId = requireViewer(context)
            return readEntitlements(options.databaseUrl, userId, now())
        },
        {
            auth: "session",
            response: { 200: entitlementsReadSchema },
            detail: {
                tags: ["me"],
                summary: "Read the caller's entitlements and supporter status",
            },
        },
    )

    app.post(
        "/v1/entitlements/account-token",
        async () => issueAccountToken(options.databaseUrl, null),
        {
            auth: "public",
            response: { 200: accountTokenResponseSchema },
            detail: {
                tags: ["me"],
                summary: "Issue an anonymous account token for a pre-sign-in purchase",
            },
        },
    )

    app.post(
        "/v1/me/entitlements/account-token",
        async (context) => {
            const userId = requireViewer(context)
            return issueAccountToken(options.databaseUrl, userId)
        },
        {
            auth: "session",
            response: { 200: accountTokenResponseSchema },
            detail: {
                tags: ["me"],
                summary: "Issue an account token bound to the caller",
            },
        },
    )

    app.post(
        "/v1/me/entitlements/attach",
        async (context) => {
            const userId = requireViewer(context)
            const body = context.body as { account_token: string }
            const result = await attachAccountToken(
                options.databaseUrl,
                userId,
                body.account_token,
                now(),
            )
            return {
                account_token: body.account_token.toLowerCase(),
                attached_count: result.attached_count,
            }
        },
        {
            auth: "session",
            body: attachBodySchema,
            response: { 200: attachResponseSchema },
            detail: {
                tags: ["me"],
                summary: "Attach a pre-sign-in purchase to the caller through its account token",
            },
        },
    )

    app.post(
        "/v1/me/entitlements/app-store",
        async (context) => {
            const userId = requireViewer(context)
            const body = context.body as { signed_transaction: string }
            const transaction = parseAppStoreTransaction(
                body.signed_transaction,
                verificationOptions,
            )
            return submitAppStoreTransaction(
                options.databaseUrl,
                userId,
                transaction,
                now(),
            )
        },
        {
            auth: "session",
            body: submitAppStoreTransactionBodySchema,
            response: { 200: entitlementsReadSchema },
            detail: {
                tags: ["me"],
                summary:
                    "Record a verified App Store transaction and return the caller's Supporter status",
                description:
                    "Accepts Apple's signed transaction for a purchase or Restore. Only a transaction for com.groundsph.app, one of its two Supporter products and the Production or Sandbox environment is accepted, and it must carry an account token bound to the caller; another account's token answers 403 purchase_belongs_to_another_account and changes neither account. Repeats and notices for the same transaction leave one Supporter payment; a renewal moves that payment to its new expiry, a failing payment follows Apple's grace period, and a transaction older than one already applied changes nothing.",
            },
        },
    )

    const handleAppStoreNotification = async (context: { body: unknown }) => {
        if (!isRecord(context.body) || typeof context.body.signedPayload !== "string") {
            throw new ApiError("malformed_request", {
                message: "The App Store notification payload is invalid.",
            })
        }
        const notification = parseAppStoreNotification(
            context.body.signedPayload,
            verificationOptions,
        )
        return applyAppStoreNotification(options.databaseUrl, notification, now())
    }

    app.post("/v1/inbound/webhooks/app-store", handleAppStoreNotification, {
        auth: "public",
        response: { 200: appStoreNotificationResponseSchema },
        detail: {
            tags: ["inbound"],
            summary: "App Store Server Notifications V2 webhook",
            description:
                "Accepts notifications only when Apple's signature is valid, the app is com.groundsph.app, the product is com.groundsph.app.supporter.monthly or com.groundsph.app.supporter.onemonth, and the environment is Production or Sandbox; when a notice names the app or environment twice, both must pass. A validly signed notice for anything else is acknowledged with 200, accepted false, changes nothing and is logged without the signed payload. Renewals extend the same payment, a failing payment keeps status through Apple's grace period, a refund revokes only that payment, and a notice signed earlier than the newest one applied changes nothing.",
        },
    })

    return app
}
