import { and, desc, eq, isNull } from "drizzle-orm"
import {
    appStoreNotifications,
    entitlementAccountTokens,
    entitlements,
    user,
} from "../../../db/schema"
import { ApiError } from "../contract/errors"
import { isUuid, type AppStoreNotification } from "./app-store"
import { withEntitlementsDatabase } from "./database"

export type EntitlementStatus = "active" | "expired" | "revoked"
export type EntitlementSource = "web" | "iap" | "kofi" | "admin" | "buymeacoffee"

export interface EntitlementView {
    id: string
    product_id: string
    source: EntitlementSource
    status: EntitlementStatus
    expires_at: string | null
    revoked_at: string | null
    original_transaction_id: string | null
    created_at: string
}

export interface SupporterView {
    is_supporter: boolean
    support_since: string | null
    supporter_expires_at: string | null
}

export interface EntitlementsRead {
    entitlements: EntitlementView[]
    supporter: SupporterView
}

interface EntitlementRow {
    id: string
    productId: string
    source: EntitlementSource
    expiresAt: Date | null
    revokedAt: Date | null
    originalTransactionId: string | null
    createdAt: Date
}

function entitlementStatus(row: EntitlementRow, now: Date): EntitlementStatus {
    if (row.revokedAt !== null) return "revoked"
    if (row.expiresAt !== null && row.expiresAt.getTime() <= now.getTime()) {
        return "expired"
    }
    return "active"
}

function toEntitlementView(row: EntitlementRow, now: Date): EntitlementView {
    return {
        id: row.id,
        product_id: row.productId,
        source: row.source,
        status: entitlementStatus(row, now),
        expires_at: row.expiresAt ? row.expiresAt.toISOString() : null,
        revoked_at: row.revokedAt ? row.revokedAt.toISOString() : null,
        original_transaction_id: row.originalTransactionId,
        created_at: row.createdAt.toISOString(),
    }
}

export async function readEntitlements(
    databaseUrl: string | undefined,
    userId: string,
    now: Date = new Date(),
): Promise<EntitlementsRead> {
    return withEntitlementsDatabase(databaseUrl, async (db) => {
        const rows = await db
            .select({
                id: entitlements.id,
                productId: entitlements.productId,
                source: entitlements.source,
                expiresAt: entitlements.expiresAt,
                revokedAt: entitlements.revokedAt,
                originalTransactionId: entitlements.originalTransactionId,
                createdAt: entitlements.createdAt,
            })
            .from(entitlements)
            .where(eq(entitlements.userId, userId))
            .orderBy(desc(entitlements.createdAt))

        const [supporterRow] = await db
            .select({
                isSupporter: user.isSupporter,
                supportSince: user.supportSince,
                supporterExpiresAt: user.supporterExpiresAt,
            })
            .from(user)
            .where(eq(user.id, userId))
            .limit(1)

        return {
            entitlements: rows.map((row) => toEntitlementView(row, now)),
            supporter: {
                is_supporter: Boolean(supporterRow?.isSupporter),
                support_since: supporterRow?.supportSince
                    ? supporterRow.supportSince.toISOString()
                    : null,
                supporter_expires_at: supporterRow?.supporterExpiresAt
                    ? supporterRow.supporterExpiresAt.toISOString()
                    : null,
            },
        }
    })
}

export async function issueAccountToken(
    databaseUrl: string | undefined,
    userId: string | null,
): Promise<{ account_token: string; created_at: string }> {
    return withEntitlementsDatabase(databaseUrl, async (db) => {
        const [row] = await db
            .insert(entitlementAccountTokens)
            .values({ userId })
            .returning({
                id: entitlementAccountTokens.id,
                createdAt: entitlementAccountTokens.createdAt,
            })
        return {
            account_token: row.id,
            created_at: row.createdAt.toISOString(),
        }
    })
}

export async function attachAccountToken(
    databaseUrl: string | undefined,
    userId: string,
    accountToken: string,
    now: Date = new Date(),
): Promise<{ attached_count: number }> {
    if (!isUuid(accountToken)) {
        throw new ApiError("validation_failed", {
            details: {
                issues: [
                    {
                        path: "account_token",
                        message: "The account token must be a UUID.",
                    },
                ],
            },
        })
    }
    const normalized = accountToken.toLowerCase()
    return withEntitlementsDatabase(databaseUrl, async (db) => {
        return db.transaction(async (tx) => {
            const [tokenRow] = await tx
                .select({
                    id: entitlementAccountTokens.id,
                    userId: entitlementAccountTokens.userId,
                })
                .from(entitlementAccountTokens)
                .where(eq(entitlementAccountTokens.id, normalized))
                .limit(1)
            if (!tokenRow) {
                throw new ApiError("not_found", {
                    message: "The account token was not found.",
                })
            }
            if (tokenRow.userId && tokenRow.userId !== userId) {
                throw new ApiError("forbidden", {
                    message: "The account token belongs to another account.",
                })
            }
            if (!tokenRow.userId) {
                await tx
                    .update(entitlementAccountTokens)
                    .set({ userId, attachedAt: now })
                    .where(eq(entitlementAccountTokens.id, normalized))
            }
            const attached = await tx
                .update(entitlements)
                .set({ userId, updatedAt: now })
                .where(
                    and(
                        eq(entitlements.appAccountToken, normalized),
                        isNull(entitlements.userId),
                    ),
                )
                .returning({ id: entitlements.id })
            return { attached_count: attached.length }
        })
    })
}

export interface ApplyNotificationResult {
    accepted: true
    duplicate: boolean
    notification_type: string
    notification_uuid: string
    entitlement_id: string | null
}

const REVOKING_NOTIFICATION_TYPES = new Set(["REFUND", "REVOKE"])

export async function applyAppStoreNotification(
    databaseUrl: string | undefined,
    notification: AppStoreNotification,
    now: Date = new Date(),
): Promise<ApplyNotificationResult> {
    return withEntitlementsDatabase(databaseUrl, async (db) => {
        return db.transaction(async (tx) => {
            const inserted = await tx
                .insert(appStoreNotifications)
                .values({
                    notificationUuid: notification.notificationUuid,
                    notificationType: notification.notificationType,
                    originalTransactionId:
                        notification.transaction?.originalTransactionId ?? null,
                    transactionId: notification.transaction?.transactionId ?? null,
                    receivedAt: now,
                })
                .onConflictDoNothing({
                    target: appStoreNotifications.notificationUuid,
                })
                .returning({
                    notificationUuid: appStoreNotifications.notificationUuid,
                })

            if (inserted.length === 0) {
                const originalTransactionId =
                    notification.transaction?.originalTransactionId ?? null
                const existing = originalTransactionId
                    ? await tx
                          .select({ id: entitlements.id })
                          .from(entitlements)
                          .where(
                              eq(
                                  entitlements.originalTransactionId,
                                  originalTransactionId,
                              ),
                          )
                          .limit(1)
                    : []
                return {
                    accepted: true as const,
                    duplicate: true,
                    notification_type: notification.notificationType,
                    notification_uuid: notification.notificationUuid,
                    entitlement_id: existing[0]?.id ?? null,
                }
            }

            const transaction = notification.transaction
            if (!transaction) {
                return {
                    accepted: true as const,
                    duplicate: false,
                    notification_type: notification.notificationType,
                    notification_uuid: notification.notificationUuid,
                    entitlement_id: null,
                }
            }

            let tokenUserId: string | null = null
            if (transaction.appAccountToken) {
                const [tokenRow] = await tx
                    .select({
                        id: entitlementAccountTokens.id,
                        userId: entitlementAccountTokens.userId,
                    })
                    .from(entitlementAccountTokens)
                    .where(
                        eq(entitlementAccountTokens.id, transaction.appAccountToken),
                    )
                    .limit(1)
                tokenUserId = tokenRow?.userId ?? null
            }

            const isRevoked =
                REVOKING_NOTIFICATION_TYPES.has(notification.notificationType) ||
                transaction.revocationDate !== null
            const revokedAt = isRevoked
                ? (transaction.revocationDate ?? now)
                : null
            const revocationReason = isRevoked
                ? (transaction.revocationReason ?? notification.notificationType)
                : null
            const incomingExpires =
                transaction.expiresDate ??
                (notification.notificationType === "EXPIRED" ? now : null)

            const [existing] = await tx
                .select({
                    id: entitlements.id,
                    userId: entitlements.userId,
                    appAccountToken: entitlements.appAccountToken,
                    expiresAt: entitlements.expiresAt,
                    revokedAt: entitlements.revokedAt,
                    revocationReason: entitlements.revocationReason,
                })
                .from(entitlements)
                .where(
                    eq(
                        entitlements.originalTransactionId,
                        transaction.originalTransactionId,
                    ),
                )
                .limit(1)

            if (existing) {
                let nextExpires = existing.expiresAt
                if (notification.notificationType === "EXPIRED") {
                    nextExpires = incomingExpires
                } else if (incomingExpires) {
                    nextExpires =
                        existing.expiresAt &&
                        existing.expiresAt.getTime() > incomingExpires.getTime()
                            ? existing.expiresAt
                            : incomingExpires
                }
                const nextRevokedAt = isRevoked
                    ? (revokedAt ?? existing.revokedAt ?? now)
                    : existing.revokedAt
                const nextReason = isRevoked
                    ? (revocationReason ?? existing.revocationReason)
                    : existing.revocationReason
                const nextUserId = existing.userId ?? tokenUserId ?? null
                const nextToken =
                    existing.appAccountToken ?? transaction.appAccountToken ?? null

                await tx
                    .update(entitlements)
                    .set({
                        userId: nextUserId,
                        appAccountToken: nextToken,
                        productId: transaction.productId,
                        expiresAt: nextExpires,
                        revokedAt: nextRevokedAt,
                        revocationReason: nextReason,
                        updatedAt: now,
                    })
                    .where(eq(entitlements.id, existing.id))

                return {
                    accepted: true as const,
                    duplicate: false,
                    notification_type: notification.notificationType,
                    notification_uuid: notification.notificationUuid,
                    entitlement_id: existing.id,
                }
            }

            const [created] = await tx
                .insert(entitlements)
                .values({
                    userId: tokenUserId,
                    productId: transaction.productId,
                    source: "iap",
                    appAccountToken: transaction.appAccountToken,
                    originalTransactionId: transaction.originalTransactionId,
                    expiresAt: incomingExpires,
                    revokedAt,
                    revocationReason,
                    createdAt: now,
                    updatedAt: now,
                })
                .returning({ id: entitlements.id })

            return {
                accepted: true as const,
                duplicate: false,
                notification_type: notification.notificationType,
                notification_uuid: notification.notificationUuid,
                entitlement_id: created.id,
            }
        })
    })
}
