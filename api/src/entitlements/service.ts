import { and, desc, eq, inArray, isNull } from "drizzle-orm"
import {
    appStoreNotifications,
    entitlementAccountTokens,
    entitlements,
    supporterSubscriptions,
    user,
} from "../../../db/schema"
import { ApiError } from "../contract/errors"
import { isActiveSupporter, recomputeSupporterForUser } from "../supporters"
import { refreshUserWidgetSnapshots } from "../widgets/refresh"
import {
    appStoreNotificationRejectionReason,
    appStoreTransactionRejectionReason,
    isUuid,
    type AppStoreNotification,
    type AppStoreTransaction,
} from "./app-store"
import {
    APP_STORE_PROVIDER,
    appStoreGracePeriodEnd,
    appStoreProductKind,
    oneMonthSupporterExpiresAt,
    recordAppStorePayment,
} from "./app-store-ledger"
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

        const supporterStatus = {
            isSupporter: Boolean(supporterRow?.isSupporter),
            supporterExpiresAt: supporterRow?.supporterExpiresAt ?? null,
        }
        return {
            entitlements: rows.map((row) => toEntitlementView(row, now)),
            supporter: {
                is_supporter: isActiveSupporter(supporterStatus, now),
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
    const outcome = await withEntitlementsDatabase(databaseUrl, async (db) => {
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
                .returning({
                    id: entitlements.id,
                    originalTransactionId: entitlements.originalTransactionId,
                    productId: entitlements.productId,
                })
            let refreshUserId: string | null = null
            const transactionIds = attached
                .map((row) => row.originalTransactionId)
                .filter((id): id is string => id !== null)
            if (transactionIds.length > 0) {
                const productByTransactionId = new Map<string, string>()
                for (const row of attached) {
                    if (row.originalTransactionId) {
                        productByTransactionId.set(
                            row.originalTransactionId,
                            row.productId,
                        )
                    }
                }
                const linked = await tx
                    .update(supporterSubscriptions)
                    .set({ userId })
                    .where(
                        and(
                            eq(supporterSubscriptions.provider, APP_STORE_PROVIDER),
                            isNull(supporterSubscriptions.userId),
                            inArray(
                                supporterSubscriptions.externalTransactionId,
                                transactionIds,
                            ),
                        ),
                    )
                    .returning({
                        id: supporterSubscriptions.id,
                        externalTransactionId:
                            supporterSubscriptions.externalTransactionId,
                        supporterExpiresAt:
                            supporterSubscriptions.supporterExpiresAt,
                        createdAt: supporterSubscriptions.createdAt,
                    })
                if (linked.length > 0) {
                    const oneMonthRows = linked
                        .filter((row) => {
                            const productId = row.externalTransactionId
                                ? productByTransactionId.get(
                                      row.externalTransactionId,
                                  )
                                : undefined
                            return (
                                productId !== undefined &&
                                appStoreProductKind(productId) === "one_month"
                            )
                        })
                        .sort(
                            (a, b) =>
                                (a.createdAt?.getTime() ?? 0) -
                                (b.createdAt?.getTime() ?? 0),
                        )
                    if (oneMonthRows.length > 0) {
                        const [account] = await tx
                            .select({
                                supporterExpiresAt: user.supporterExpiresAt,
                            })
                            .from(user)
                            .where(eq(user.id, userId))
                            .for("update")
                            .limit(1)
                        let currentEnd = account?.supporterExpiresAt ?? null
                        for (const row of oneMonthRows) {
                            const nextExpires = oneMonthSupporterExpiresAt(
                                row.createdAt ?? now,
                                currentEnd,
                            )
                            if (
                                row.supporterExpiresAt?.getTime() !==
                                nextExpires.getTime()
                            ) {
                                await tx
                                    .update(supporterSubscriptions)
                                    .set({ supporterExpiresAt: nextExpires })
                                    .where(
                                        eq(supporterSubscriptions.id, row.id),
                                    )
                            }
                            if (
                                currentEnd === null ||
                                nextExpires.getTime() > currentEnd.getTime()
                            ) {
                                currentEnd = nextExpires
                            }
                        }
                    }
                    const recomputed = await recomputeSupporterForUser(tx, userId, {
                        now,
                    })
                    if (recomputed?.badgeAwarded || recomputed?.badgeRemoved) {
                        refreshUserId = userId
                    }
                }
            }
            return { attached_count: attached.length, refreshUserId }
        })
    })
    if (outcome.refreshUserId) {
        await refreshJourneySnapshot(databaseUrl, outcome.refreshUserId)
    }
    return { attached_count: outcome.attached_count }
}

export interface ApplyNotificationResult {
    accepted: boolean
    duplicate: boolean
    notification_type: string
    notification_uuid: string
    entitlement_id: string | null
}

const REVOKING_NOTIFICATION_TYPES = new Set(["REFUND", "REVOKE"])

async function refreshJourneySnapshot(
    databaseUrl: string | undefined,
    userId: string,
): Promise<void> {
    try {
        await refreshUserWidgetSnapshots({
            userId,
            kinds: ["journey"],
            databaseUrl,
        })
    } catch (error) {
        console.error("[api] widget snapshot refresh failed", error)
    }
}

interface EntitlementMergeExisting {
    expiresAt: Date | null
    revokedAt: Date | null
    revocationReason: string | null
}

interface EntitlementMergeInput {
    existing: EntitlementMergeExisting | null
    incomingExpiresAt: Date | null
    isExpiration: boolean
    isRevoked: boolean
    revokedAt: Date | null
    revocationReason: string | null
    clearsRevocation: boolean
    now: Date
}

interface EntitlementMerge {
    expiresAt: Date | null
    revokedAt: Date | null
    revocationReason: string | null
}

function mergeEntitlement(input: EntitlementMergeInput): EntitlementMerge {
    const { existing, incomingExpiresAt } = input
    let expiresAt = incomingExpiresAt
    if (existing) {
        if (input.isExpiration) {
            expiresAt = incomingExpiresAt
        } else if (incomingExpiresAt) {
            expiresAt =
                existing.expiresAt &&
                existing.expiresAt.getTime() > incomingExpiresAt.getTime()
                    ? existing.expiresAt
                    : incomingExpiresAt
        } else {
            expiresAt = existing.expiresAt
        }
    }
    const revokedAt = input.isRevoked
        ? (input.revokedAt ?? existing?.revokedAt ?? input.now)
        : input.clearsRevocation
          ? null
          : (existing?.revokedAt ?? null)
    const revocationReason = input.isRevoked
        ? (input.revocationReason ?? existing?.revocationReason ?? null)
        : input.clearsRevocation
          ? null
          : (existing?.revocationReason ?? null)
    return { expiresAt, revokedAt, revocationReason }
}

function incomingEntitlementExpiresAt(
    transaction: AppStoreTransaction,
    options: { isExpiration: boolean; inGracePeriod: boolean; now: Date },
): Date | null {
    if (options.inGracePeriod) {
        return appStoreGracePeriodEnd(transaction)
    }
    if (transaction.expiresDate) return transaction.expiresDate
    return options.isExpiration ? options.now : null
}

interface NotificationOutcome {
    result: ApplyNotificationResult
    refreshUserId: string | null
}

export async function applyAppStoreNotification(
    databaseUrl: string | undefined,
    notification: AppStoreNotification,
    now: Date = new Date(),
): Promise<ApplyNotificationResult> {
    const rejection = appStoreNotificationRejectionReason(notification)
    if (rejection !== null) {
        console.warn(
            `[api] App Store notification rejected: ${JSON.stringify({
                notification_type: notification.notificationType,
                notification_uuid: notification.notificationUuid,
                reason: rejection,
                bundle_id: notification.bundleId,
                environment: notification.environment,
                transaction_bundle_id: notification.transaction?.bundleId ?? null,
                transaction_product_id: notification.transaction?.productId ?? null,
                transaction_environment: notification.transaction?.environment ?? null,
            })}`,
        )
        return {
            accepted: false,
            duplicate: false,
            notification_type: notification.notificationType,
            notification_uuid: notification.notificationUuid,
            entitlement_id: null,
        }
    }
    const outcome = await withEntitlementsDatabase(databaseUrl, async (db) => {
        return db.transaction(async (tx): Promise<NotificationOutcome> => {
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
                    result: {
                        accepted: true as const,
                        duplicate: true,
                        notification_type: notification.notificationType,
                        notification_uuid: notification.notificationUuid,
                        entitlement_id: existing[0]?.id ?? null,
                    },
                    refreshUserId: null,
                }
            }

            const transaction = notification.transaction
            if (!transaction) {
                return {
                    result: {
                        accepted: true as const,
                        duplicate: false,
                        notification_type: notification.notificationType,
                        notification_uuid: notification.notificationUuid,
                        entitlement_id: null,
                    },
                    refreshUserId: null,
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
            const isExpiration = notification.notificationType === "EXPIRED"
            const inGracePeriod =
                notification.notificationType === "DID_FAIL_TO_RENEW" &&
                notification.subtype !== "DO_NOT_GRACE_PERIOD"
            const clearsRevocation =
                !isRevoked &&
                (notification.notificationType === "SUBSCRIBED" ||
                    notification.notificationType === "DID_RENEW")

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
            const nextUserId = existing?.userId ?? tokenUserId ?? null

            const recorded = await recordAppStorePayment(tx, {
                transaction,
                userId: nextUserId,
                signedAt: notification.signedDate ?? transaction.signedDate ?? now,
                revokedAt,
                now,
                inGracePeriod,
                clearsRevocation,
            })

            if (!recorded.applied) {
                return {
                    result: {
                        accepted: true as const,
                        duplicate: false,
                        notification_type: notification.notificationType,
                        notification_uuid: notification.notificationUuid,
                        entitlement_id: existing?.id ?? null,
                    },
                    refreshUserId: null,
                }
            }

            const incomingExpires = incomingEntitlementExpiresAt(transaction, {
                isExpiration,
                inGracePeriod,
                now,
            })
            const merged = mergeEntitlement({
                existing: existing ?? null,
                incomingExpiresAt: incomingExpires,
                isExpiration,
                isRevoked,
                revokedAt,
                revocationReason,
                clearsRevocation,
                now,
            })
            let entitlementId: string
            if (existing) {
                const nextToken =
                    existing.appAccountToken ?? transaction.appAccountToken ?? null

                await tx
                    .update(entitlements)
                    .set({
                        userId: nextUserId,
                        appAccountToken: nextToken,
                        productId: transaction.productId,
                        expiresAt: merged.expiresAt,
                        revokedAt: merged.revokedAt,
                        revocationReason: merged.revocationReason,
                        updatedAt: now,
                    })
                    .where(eq(entitlements.id, existing.id))
                entitlementId = existing.id
            } else {
                const [created] = await tx
                    .insert(entitlements)
                    .values({
                        userId: tokenUserId,
                        productId: transaction.productId,
                        source: "iap",
                        appAccountToken: transaction.appAccountToken,
                        originalTransactionId: transaction.originalTransactionId,
                        expiresAt: merged.expiresAt,
                        revokedAt: merged.revokedAt,
                        revocationReason: merged.revocationReason,
                        createdAt: now,
                        updatedAt: now,
                    })
                    .returning({ id: entitlements.id })
                entitlementId = created.id
            }

            return {
                result: {
                    accepted: true as const,
                    duplicate: false,
                    notification_type: notification.notificationType,
                    notification_uuid: notification.notificationUuid,
                    entitlement_id: entitlementId,
                },
                refreshUserId:
                    recorded.badgeAwarded || recorded.badgeRemoved
                        ? recorded.userId
                        : null,
            }
        })
    })
    if (outcome.refreshUserId) {
        await refreshJourneySnapshot(databaseUrl, outcome.refreshUserId)
    }
    return outcome.result
}

export async function submitAppStoreTransaction(
    databaseUrl: string | undefined,
    userId: string,
    transaction: AppStoreTransaction,
    now: Date = new Date(),
): Promise<EntitlementsRead> {
    const rejection = appStoreTransactionRejectionReason(transaction)
    if (rejection !== null) {
        throw new ApiError("forbidden", {
            message: "The App Store transaction is not accepted for GroundsPH.",
            details: { reason: rejection },
        })
    }
    const outcome = await withEntitlementsDatabase(databaseUrl, async (db) => {
        return db.transaction(async (tx) => {
            const token = transaction.appAccountToken
            if (!token) {
                throw new ApiError("validation_failed", {
                    details: {
                        issues: [
                            {
                                path: "app_account_token",
                                message:
                                    "The transaction must carry the signed-in account's token.",
                            },
                        ],
                    },
                })
            }
            const [tokenRow] = await tx
                .select({
                    id: entitlementAccountTokens.id,
                    userId: entitlementAccountTokens.userId,
                })
                .from(entitlementAccountTokens)
                .where(eq(entitlementAccountTokens.id, token))
                .limit(1)
            if (!tokenRow || !tokenRow.userId) {
                throw new ApiError("validation_failed", {
                    details: {
                        issues: [
                            {
                                path: "app_account_token",
                                message:
                                    "The account token is not usable for this purchase.",
                            },
                        ],
                    },
                })
            }
            if (tokenRow.userId !== userId) {
                throw new ApiError("purchase_belongs_to_another_account", {
                    message: "This purchase belongs to another account.",
                })
            }

            const [existingEntitlement] = await tx
                .select({
                    id: entitlements.id,
                    userId: entitlements.userId,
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
            if (existingEntitlement?.userId && existingEntitlement.userId !== userId) {
                throw new ApiError("purchase_belongs_to_another_account", {
                    message: "This purchase belongs to another account.",
                })
            }
            const [existingPayment] = await tx
                .select({
                    id: supporterSubscriptions.id,
                    userId: supporterSubscriptions.userId,
                })
                .from(supporterSubscriptions)
                .where(
                    eq(
                        supporterSubscriptions.externalTransactionId,
                        transaction.originalTransactionId,
                    ),
                )
                .limit(1)
            if (existingPayment?.userId && existingPayment.userId !== userId) {
                throw new ApiError("purchase_belongs_to_another_account", {
                    message: "This purchase belongs to another account.",
                })
            }

            const isRevoked = transaction.revocationDate !== null
            const revokedAt = isRevoked ? transaction.revocationDate : null
            const revocationReason = isRevoked ? transaction.revocationReason : null
            const inGracePeriod = transaction.gracePeriodExpiresDate !== null

            const recorded = await recordAppStorePayment(tx, {
                transaction,
                userId,
                signedAt: transaction.signedDate ?? now,
                revokedAt,
                now,
                inGracePeriod,
                clearsRevocation: !isRevoked,
            })

            if (recorded.applied) {
                const merged = mergeEntitlement({
                    existing: existingEntitlement ?? null,
                    incomingExpiresAt: incomingEntitlementExpiresAt(transaction, {
                        isExpiration: false,
                        inGracePeriod,
                        now,
                    }),
                    isExpiration: false,
                    isRevoked,
                    revokedAt,
                    revocationReason,
                    clearsRevocation: !isRevoked,
                    now,
                })
                if (existingEntitlement) {
                    await tx
                        .update(entitlements)
                        .set({
                            userId,
                            appAccountToken: token,
                            productId: transaction.productId,
                            expiresAt: merged.expiresAt,
                            revokedAt: merged.revokedAt,
                            revocationReason: merged.revocationReason,
                            updatedAt: now,
                        })
                        .where(eq(entitlements.id, existingEntitlement.id))
                } else {
                    await tx.insert(entitlements).values({
                        userId,
                        productId: transaction.productId,
                        source: "iap",
                        appAccountToken: token,
                        originalTransactionId: transaction.originalTransactionId,
                        expiresAt: merged.expiresAt,
                        revokedAt: merged.revokedAt,
                        revocationReason: merged.revocationReason,
                        createdAt: now,
                        updatedAt: now,
                    })
                }
            }
            return {
                refreshUserId:
                    recorded.applied &&
                    (recorded.badgeAwarded || recorded.badgeRemoved)
                        ? recorded.userId
                        : null,
            }
        })
    })
    if (outcome.refreshUserId) {
        await refreshJourneySnapshot(databaseUrl, outcome.refreshUserId)
    }
    return readEntitlements(databaseUrl, userId, now)
}
