import { Elysia, t } from "elysia"
import { ApiError } from "../contract/errors"
import { parseAppStoreNotification } from "./app-store"
import {
    applyAppStoreNotification,
    attachAccountToken,
    issueAccountToken,
    readEntitlements,
} from "./service"

export interface EntitlementOptions {
    /** Overrides the pinned Apple Root CA - G3 chain for tests. */
    appStoreRootCertificates?: string[]
    now?: () => Date
}

export interface EntitlementPluginOptions extends EntitlementOptions {
    databaseUrl?: string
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
    const verificationOptions = {
        rootCertificates: options.appStoreRootCertificates,
        get now() {
            return now()
        },
    }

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

    for (const path of [
        "/v1/inbound/webhooks/app-store",
        "/v1/inbound/webhooks/appstore",
    ]) {
        app.post(path, handleAppStoreNotification, {
            auth: "public",
            response: { 200: appStoreNotificationResponseSchema },
            detail: {
                tags: ["inbound"],
                summary: "App Store Server Notifications V2 webhook",
            },
        })
    }

    return app
}
