import { eq } from "drizzle-orm"
import { supporterSubscriptions, user } from "../../../db/schema"
import {
    ONE_TIME_DURATION_DAYS,
    recomputeSupporterForUser,
    type Contribution,
    type SupporterTransaction,
} from "../supporters"
import {
    APP_STORE_ONE_MONTH_PRODUCT_ID,
    type AppStoreTransaction,
} from "./app-store"

export const APP_STORE_PROVIDER = "app_store"
const APP_STORE_GRACE_PERIOD_DAYS = 16

const DAY_MS = 86_400_000

type AppStoreProductKind = "monthly" | "one_month"

export function appStoreProductKind(productId: string): AppStoreProductKind {
    return productId === APP_STORE_ONE_MONTH_PRODUCT_ID
        ? "one_month"
        : "monthly"
}

export function oneMonthSupporterExpiresAt(
    purchaseDate: Date,
    currentEndDate: Date | null,
): Date {
    const base =
        currentEndDate && currentEndDate.getTime() > purchaseDate.getTime()
            ? currentEndDate
            : purchaseDate
    return new Date(base.getTime() + ONE_TIME_DURATION_DAYS * DAY_MS)
}

interface AppStoreContributionOptions {
    /** True when Apple's notice says billing failed but grace period applies. */
    inGracePeriod?: boolean
}

export function appStoreGracePeriodEnd(
    transaction: AppStoreTransaction,
): Date | null {
    if (transaction.gracePeriodExpiresDate) {
        return transaction.gracePeriodExpiresDate
    }
    if (!transaction.expiresDate) return null
    return new Date(
        transaction.expiresDate.getTime() + APP_STORE_GRACE_PERIOD_DAYS * DAY_MS,
    )
}

function calculateAppStoreContribution(
    transaction: AppStoreTransaction,
    currentEndDate: Date | null,
    now: Date,
    options: AppStoreContributionOptions = {},
): Contribution {
    if (appStoreProductKind(transaction.productId) === "one_month") {
        return {
            isLifetime: false,
            supporterExpiresAt: oneMonthSupporterExpiresAt(
                transaction.purchaseDate ?? now,
                currentEndDate,
            ),
        }
    }
    if (options.inGracePeriod) {
        return {
            isLifetime: false,
            supporterExpiresAt: appStoreGracePeriodEnd(transaction),
        }
    }
    return {
        isLifetime: false,
        supporterExpiresAt: transaction.expiresDate,
    }
}

export interface RecordAppStorePaymentInput {
    transaction: AppStoreTransaction
    userId: string | null
    signedAt: Date
    revokedAt: Date | null
    now: Date
    inGracePeriod?: boolean
    clearsRevocation?: boolean
}

export interface RecordedAppStorePayment {
    paymentId: string
    userId: string | null
    applied: boolean
    supporterUpdated: boolean
    badgeAwarded: boolean
    badgeRemoved: boolean
}

interface ExistingAppStorePayment {
    id: string
    userId: string | null
    provider: string
    email: string
    fromName: string
    amount: number
    currency: string | null
    supporterExpiresAt: Date | null
    isLifetime: boolean
    revokedAt: Date | null
    environment: string | null
    signedAt: Date | null
}

async function selectPayment(
    tx: SupporterTransaction,
    externalTransactionId: string,
): Promise<ExistingAppStorePayment | null> {
    const [row] = await tx
        .select({
            id: supporterSubscriptions.id,
            userId: supporterSubscriptions.userId,
            provider: supporterSubscriptions.provider,
            email: supporterSubscriptions.email,
            fromName: supporterSubscriptions.fromName,
            amount: supporterSubscriptions.amount,
            currency: supporterSubscriptions.currency,
            supporterExpiresAt: supporterSubscriptions.supporterExpiresAt,
            isLifetime: supporterSubscriptions.isLifetime,
            revokedAt: supporterSubscriptions.revokedAt,
            environment: supporterSubscriptions.environment,
            signedAt: supporterSubscriptions.signedAt,
        })
        .from(supporterSubscriptions)
        .where(eq(supporterSubscriptions.externalTransactionId, externalTransactionId))
        .limit(1)
    return row ?? null
}

function isOlderThanApplied(
    existing: ExistingAppStorePayment,
    signedAt: Date,
): boolean {
    return (
        existing.signedAt !== null &&
        signedAt.getTime() < existing.signedAt.getTime()
    )
}

function staleResult(existing: ExistingAppStorePayment): RecordedAppStorePayment {
    return {
        paymentId: existing.id,
        userId: existing.userId,
        applied: false,
        supporterUpdated: false,
        badgeAwarded: false,
        badgeRemoved: false,
    }
}

interface LockedAccount {
    id: string
    email: string
    name: string | null
    supporterExpiresAt: Date | null
}

async function lockAccount(
    tx: SupporterTransaction,
    userId: string,
): Promise<LockedAccount | null> {
    const [account] = await tx
        .select({
            id: user.id,
            email: user.email,
            name: user.name,
            supporterExpiresAt: user.supporterExpiresAt,
        })
        .from(user)
        .where(eq(user.id, userId))
        .for("update")
        .limit(1)
    return account ?? null
}

async function updateExistingPayment(
    tx: SupporterTransaction,
    existing: ExistingAppStorePayment,
    input: RecordAppStorePaymentInput,
    contribution: Contribution,
    userId: string | null,
    account: LockedAccount | null,
): Promise<void> {
    const nextSignedAt =
        existing.signedAt && existing.signedAt.getTime() > input.signedAt.getTime()
            ? existing.signedAt
            : input.signedAt
    const nextRevokedAt =
        input.revokedAt !== null
            ? (existing.revokedAt ?? input.revokedAt)
            : input.clearsRevocation
              ? null
              : existing.revokedAt
    const isMonthly =
        appStoreProductKind(input.transaction.productId) === "monthly"
    await tx
        .update(supporterSubscriptions)
        .set({
            userId,
            email: account?.email ?? existing.email,
            fromName: account?.name ?? existing.fromName,
            amount: input.transaction.price ?? existing.amount,
            currency: input.transaction.currency ?? existing.currency,
            revokedAt: nextRevokedAt,
            environment: input.transaction.environment ?? existing.environment,
            signedAt: nextSignedAt,
            ...(isMonthly
                ? {
                      isSubscription: true,
                      periodEndAt: input.transaction.expiresDate,
                      supporterExpiresAt: contribution.isLifetime
                          ? null
                          : contribution.supporterExpiresAt,
                      isLifetime: contribution.isLifetime,
                  }
                : {}),
        })
        .where(eq(supporterSubscriptions.id, existing.id))
}

/**
 * Record one verified App Store transaction as a Supporter payment in the
 * shared ledger and recompute the account's status and badge. A subscription
 * keeps one payment keyed by Apple's original transaction id: a renewal moves
 * its end date, a failing payment's grace period extends it, and a refund
 * revokes only that payment. A notice signed earlier than the newest one
 * already applied changes nothing. Runs inside the caller's transaction so the
 * entitlement and ledger rows commit together.
 */
export async function recordAppStorePayment(
    tx: SupporterTransaction,
    input: RecordAppStorePaymentInput,
): Promise<RecordedAppStorePayment> {
    const originalTransactionId = input.transaction.originalTransactionId
    const initial = await selectPayment(tx, originalTransactionId)
    if (initial && isOlderThanApplied(initial, input.signedAt)) {
        return staleResult(initial)
    }
    let targetUserId = initial?.userId ?? input.userId
    let account: LockedAccount | null = null
    if (targetUserId) {
        account = await lockAccount(tx, targetUserId)
        if (!account) targetUserId = null
    }

    let existing = initial
    if (targetUserId) {
        existing = await selectPayment(tx, originalTransactionId)
        if (existing && isOlderThanApplied(existing, input.signedAt)) {
            return staleResult(existing)
        }
        const nextUserId = existing?.userId ?? targetUserId
        if (nextUserId !== targetUserId) {
            targetUserId = nextUserId
            account = await lockAccount(tx, targetUserId)
            if (!account) targetUserId = null
        }
    }

    const isMonthly =
        appStoreProductKind(input.transaction.productId) === "monthly"
    const contribution = calculateAppStoreContribution(
        input.transaction,
        account?.supporterExpiresAt ?? null,
        input.now,
        { inGracePeriod: input.inGracePeriod },
    )

    if (existing) {
        await updateExistingPayment(
            tx,
            existing,
            input,
            contribution,
            targetUserId,
            account,
        )
        return settlePayment(tx, existing.id, targetUserId, input.now)
    }

    const inserted = await tx
        .insert(supporterSubscriptions)
        .values({
            userId: targetUserId,
            provider: APP_STORE_PROVIDER,
            externalTransactionId: originalTransactionId,
            email: account?.email ?? "",
            fromName: account?.name ?? "Supporter",
            amount: input.transaction.price ?? 0,
            currency: input.transaction.currency ?? null,
            message: null,
            isSubscription: isMonthly,
            isFirstSubscription: false,
            tierName: null,
            periodEndAt: isMonthly ? input.transaction.expiresDate : null,
            supporterExpiresAt: contribution.isLifetime
                ? null
                : contribution.supporterExpiresAt,
            isLifetime: contribution.isLifetime,
            revokedAt: input.revokedAt,
            environment: input.transaction.environment,
            signedAt: input.signedAt,
            createdAt: input.transaction.purchaseDate ?? input.now,
        })
        .onConflictDoNothing({
            target: supporterSubscriptions.externalTransactionId,
        })
        .returning({ id: supporterSubscriptions.id })

    if (inserted.length > 0) {
        return settlePayment(tx, inserted[0]!.id, targetUserId, input.now)
    }

    const raced = await selectPayment(tx, originalTransactionId)
    if (!raced) {
        throw new Error("App Store supporter payment insert raced without a row")
    }
    if (isOlderThanApplied(raced, input.signedAt)) {
        return staleResult(raced)
    }
    const racedUserId = raced.userId ?? targetUserId
    let racedAccount = account
    if (racedUserId && racedAccount?.id !== racedUserId) {
        racedAccount = await lockAccount(tx, racedUserId)
    }
    await updateExistingPayment(
        tx,
        raced,
        input,
        contribution,
        racedUserId,
        racedAccount,
    )
    return settlePayment(tx, raced.id, racedUserId, input.now)
}

async function settlePayment(
    tx: SupporterTransaction,
    paymentId: string,
    userId: string | null,
    now: Date,
): Promise<RecordedAppStorePayment> {
    if (!userId) {
        return {
            paymentId,
            userId: null,
            applied: true,
            supporterUpdated: false,
            badgeAwarded: false,
            badgeRemoved: false,
        }
    }
    const recomputed = await recomputeSupporterForUser(tx, userId, { now })
    return {
        paymentId,
        userId,
        applied: true,
        supporterUpdated: recomputed?.supporterUpdated ?? false,
        badgeAwarded: recomputed?.badgeAwarded ?? false,
        badgeRemoved: recomputed?.badgeRemoved ?? false,
    }
}
