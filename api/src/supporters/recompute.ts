import { and, asc, eq, isNull } from "drizzle-orm"
import type { ExtractTablesWithRelations } from "drizzle-orm"
import type { NodePgQueryResultHKT } from "drizzle-orm/node-postgres"
import type { PgTransaction } from "drizzle-orm/pg-core"
import {
    badgeDefinitions,
    supporterSubscriptions,
    user,
    userBadges,
} from "../../../db/schema"
import type * as schema from "../../../db/schema"

export const SUPPORTER_BADGE_NAME = "GroundsPH Supporter"
export const LIFETIME_THRESHOLD_USD = 45
export const ONE_TIME_DURATION_DAYS = 30
export const GRACE_PERIOD_DAYS = 7
export const RECURRING_FALLBACK_DURATION_DAYS = 37

const DAY_MS = 86_400_000

/**
 * Static USD conversion table used only for the lifetime threshold test. Kept
 * in one place so a non-USD payment's converted value is deterministic.
 */
export const CURRENCY_TO_USD: Readonly<Record<string, number>> = {
    USD: 1,
    PHP: 0.018,
    EUR: 1.1,
    GBP: 1.27,
    CAD: 0.74,
    AUD: 0.64,
    JPY: 0.0067,
    KRW: 0.00074,
    SGD: 0.74,
    MYR: 0.21,
}

export type SupporterTransaction = PgTransaction<
    NodePgQueryResultHKT,
    typeof schema,
    ExtractTablesWithRelations<typeof schema>
>

/** USD equivalent, or null when the currency is outside the table. */
export function usdEquivalent(amount: number, currency: string): number | null {
    const rate = CURRENCY_TO_USD[currency.trim().toUpperCase()]
    if (rate === undefined) return null
    return amount * rate
}

export function qualifiesForLifetime(amount: number, currency: string): boolean {
    const usd = usdEquivalent(amount, currency)
    return usd !== null && usd >= LIFETIME_THRESHOLD_USD
}

export interface Contribution {
    isLifetime: boolean
    supporterExpiresAt: Date | null
}

/** One-time donation contribution: lifetime at/above 45 USD-equivalent, else 30 days. */
export function calculateOneTimeContribution(
    amount: number,
    currency: string,
    paymentTime: Date,
): Contribution {
    if (qualifiesForLifetime(amount, currency)) {
        return { isLifetime: true, supporterExpiresAt: null }
    }
    return {
        isLifetime: false,
        supporterExpiresAt: new Date(
            paymentTime.getTime() + ONE_TIME_DURATION_DAYS * DAY_MS,
        ),
    }
}

/**
 * Recurring contribution: the provider's current period end plus the 7-day
 * grace period, or the event time plus 37 days when no period end is supplied.
 */
export function calculateRecurringContribution(
    periodEndAt: Date | null,
    paymentTime: Date,
): Contribution {
    if (periodEndAt) {
        return {
            isLifetime: false,
            supporterExpiresAt: new Date(
                periodEndAt.getTime() + GRACE_PERIOD_DAYS * DAY_MS,
            ),
        }
    }
    return {
        isLifetime: false,
        supporterExpiresAt: new Date(
            paymentTime.getTime() + RECURRING_FALLBACK_DURATION_DAYS * DAY_MS,
        ),
    }
}

export interface RecomputeOptions {
    now: Date
}

export interface RecomputeResult {
    userId: string
    isSupporter: boolean
    supportSince: Date | null
    supporterExpiresAt: Date | null
    /** True when the user row's supporter fields changed. */
    supporterUpdated: boolean
    /** True only when the GroundsPH Supporter badge row was inserted now. */
    badgeAwarded: boolean
    /** True only when the GroundsPH Supporter badge row was removed now. */
    badgeRemoved: boolean
    badgePresent: boolean
}

function sameDate(a: Date | null, b: Date | null): boolean {
    if (a === null || b === null) return a === b
    return a.getTime() === b.getTime()
}

interface RecomputablePayment {
    provider: string
    amount: number
    currency: string | null
    isSubscription: boolean | null
    createdAt: Date | null
    supporterExpiresAt: Date | null
    isLifetime: boolean
}

/**
 * Legacy Ko-fi rows predate the provider-neutral contribution columns, so
 * their expiry was never recorded. Derive the contribution the retired Ko-fi
 * rules would have produced at the payment's created_at: subscriptions last
 * 30 days plus the 7-day grace period, one-time payments at or above 45
 * USD-equivalent are lifetime, and smaller one-time payments last 30 days.
 * Unknown currencies never qualify for lifetime.
 */
function deriveLegacyKofiContribution(
    payment: RecomputablePayment,
): Contribution {
    if (!payment.createdAt) {
        return { isLifetime: false, supporterExpiresAt: null }
    }
    if (payment.isSubscription) {
        return {
            isLifetime: false,
            supporterExpiresAt: new Date(
                payment.createdAt.getTime() +
                    RECURRING_FALLBACK_DURATION_DAYS * DAY_MS,
            ),
        }
    }
    if (qualifiesForLifetime(payment.amount, payment.currency ?? "")) {
        return { isLifetime: true, supporterExpiresAt: null }
    }
    return {
        isLifetime: false,
        supporterExpiresAt: new Date(
            payment.createdAt.getTime() + ONE_TIME_DURATION_DAYS * DAY_MS,
        ),
    }
}

function contributionForPayment(payment: RecomputablePayment): Contribution {
    if (payment.isLifetime) {
        return { isLifetime: true, supporterExpiresAt: null }
    }
    if (payment.supporterExpiresAt) {
        return {
            isLifetime: false,
            supporterExpiresAt: payment.supporterExpiresAt,
        }
    }
    if (payment.provider === "kofi") {
        return deriveLegacyKofiContribution(payment)
    }
    return { isLifetime: false, supporterExpiresAt: null }
}

/**
 * Recompute an account's Supporter status from its unrevoked payments and keep
 * the GroundsPH Supporter badge in step. Locks the account row so concurrent
 * deliveries for the same account serialize. Runs inside the caller's
 * transaction so the mutation that triggered it commits atomically.
 */
export async function recomputeSupporterForUser(
    tx: SupporterTransaction,
    userId: string,
    options: RecomputeOptions,
): Promise<RecomputeResult | null> {
    const now = options.now
    const [account] = await tx
        .select({
            id: user.id,
            isSupporter: user.isSupporter,
            supportSince: user.supportSince,
            supporterExpiresAt: user.supporterExpiresAt,
        })
        .from(user)
        .where(eq(user.id, userId))
        .for("update")
        .limit(1)
    if (!account) return null

    const payments = await tx
        .select({
            id: supporterSubscriptions.id,
            provider: supporterSubscriptions.provider,
            amount: supporterSubscriptions.amount,
            currency: supporterSubscriptions.currency,
            isSubscription: supporterSubscriptions.isSubscription,
            createdAt: supporterSubscriptions.createdAt,
            supporterExpiresAt: supporterSubscriptions.supporterExpiresAt,
            isLifetime: supporterSubscriptions.isLifetime,
        })
        .from(supporterSubscriptions)
        .where(
            and(
                eq(supporterSubscriptions.userId, userId),
                isNull(supporterSubscriptions.revokedAt),
            ),
        )
        .orderBy(asc(supporterSubscriptions.createdAt))

    let hasLifetime = false
    let effectiveExpiry: Date | null = null
    let supportSince: Date | null = null

    for (const payment of payments) {
        if (
            payment.createdAt &&
            (supportSince === null ||
                payment.createdAt.getTime() < supportSince.getTime())
        ) {
            supportSince = payment.createdAt
        }
        const contribution = contributionForPayment(payment)
        if (contribution.isLifetime) {
            hasLifetime = true
            continue
        }
        if (contribution.supporterExpiresAt) {
            if (
                effectiveExpiry === null ||
                contribution.supporterExpiresAt.getTime() >
                    effectiveExpiry.getTime()
            ) {
                effectiveExpiry = contribution.supporterExpiresAt
            }
        }
    }

    let isSupporter = false
    let supporterExpiresAt: Date | null = null
    if (payments.length === 0) {
        isSupporter = false
        supporterExpiresAt = null
        supportSince = null
    } else if (hasLifetime) {
        isSupporter = true
        supporterExpiresAt = null
    } else if (effectiveExpiry) {
        isSupporter = effectiveExpiry.getTime() > now.getTime()
        supporterExpiresAt = effectiveExpiry
    } else {
        // Non-revoked payments exist but carry no usable contribution (for
        // example a row from another provider without a recorded contribution).
        isSupporter = false
        supporterExpiresAt = null
    }

    const supporterUpdated =
        Boolean(account.isSupporter) !== isSupporter ||
        !sameDate(account.supportSince, supportSince) ||
        !sameDate(account.supporterExpiresAt, supporterExpiresAt)

    if (supporterUpdated) {
        await tx
            .update(user)
            .set({
                isSupporter,
                supportSince,
                supporterExpiresAt,
            })
            .where(eq(user.id, userId))
    }

    const [badge] = await tx
        .select({ id: badgeDefinitions.id })
        .from(badgeDefinitions)
        .where(eq(badgeDefinitions.name, SUPPORTER_BADGE_NAME))
        .limit(1)

    let badgeAwarded = false
    let badgeRemoved = false
    let badgePresent = false

    if (badge) {
        const [held] = await tx
            .select({ id: userBadges.id })
            .from(userBadges)
            .where(
                and(
                    eq(userBadges.userId, userId),
                    eq(userBadges.badgeId, badge.id),
                ),
            )
            .limit(1)

        if (isSupporter) {
            if (!held) {
                const inserted = await tx
                    .insert(userBadges)
                    .values({
                        userId,
                        badgeId: badge.id,
                        awardedAt: now,
                    })
                    .onConflictDoNothing({
                        target: [userBadges.userId, userBadges.badgeId],
                    })
                    .returning({ id: userBadges.id })
                badgeAwarded = inserted.length > 0
            }
            badgePresent = true
        } else if (held) {
            await tx
                .delete(userBadges)
                .where(
                    and(
                        eq(userBadges.userId, userId),
                        eq(userBadges.badgeId, badge.id),
                    ),
                )
            badgeRemoved = true
        }
    }

    return {
        userId,
        isSupporter,
        supportSince,
        supporterExpiresAt,
        supporterUpdated,
        badgeAwarded,
        badgeRemoved,
        badgePresent,
    }
}
