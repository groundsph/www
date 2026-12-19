export const LIFETIME_THRESHOLD_USD = 45
export const ONE_TIME_DURATION_DAYS = 30
export const GRACE_PERIOD_DAYS = 7

const CURRENCY_TO_USD: Record<string, number> = {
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

export function convertToUSD(amount: number, currency: string): number {
    const rate = CURRENCY_TO_USD[currency.toUpperCase()] ?? 1
    return amount * rate
}

/**
 * Mirrors the System's supporter expiry rule: a subscription lasts 30 days
 * plus the grace period, a one-time payment at or above the lifetime
 * threshold is permanent, and any smaller one-time payment lasts 30 days.
 */
export function calculateSupporterExpiry(
    amount: number,
    currency: string,
    isSubscription: boolean,
    now: Date,
): Date | null {
    if (isSubscription) {
        return new Date(
            now.getTime() + (ONE_TIME_DURATION_DAYS + GRACE_PERIOD_DAYS) * 86_400_000,
        )
    }
    if (convertToUSD(amount, currency) >= LIFETIME_THRESHOLD_USD) {
        return null
    }
    return new Date(now.getTime() + ONE_TIME_DURATION_DAYS * 86_400_000)
}
