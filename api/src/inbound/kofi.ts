import { createHash, timingSafeEqual } from "node:crypto"
import { eq } from "drizzle-orm"
import { Elysia, t } from "elysia"
import {
    badgeDefinitions,
    profiles,
    supporterSubscriptions,
    user,
    userBadges,
} from "../../../db/schema"
import { ApiError } from "../contract/errors"
import { getDatabase } from "../db"

export interface KofiWebhookPayload {
    verification_token: string
    message_id: string
    timestamp: string
    type: string
    is_public: boolean
    from_name: string
    message: string | null
    amount: string
    url: string
    email: string
    currency: string
    is_subscription_payment: boolean
    is_first_subscription_payment: boolean
    kofi_transaction_id: string
    shop_items: unknown
    tier_name: string | null
    shipping: unknown
}

const SUPPORTER_BADGE_NAME = "Grounds Supporter"
const LIFETIME_THRESHOLD_USD = 45
const GRACE_PERIOD_DAYS = 7
const ONE_TIME_DURATION_DAYS = 30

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

function sha256(value: string): Buffer {
    return createHash("sha256").update(value, "utf8").digest()
}

/**
 * Compare the Ko-fi verification token in constant time. Both sides are
 * hashed to fixed-length digests first so differing lengths cannot
 * short-circuit the comparison.
 */
export function verifyKofiWebhookToken(
    provided: string | undefined,
    expected: string | undefined,
): boolean {
    if (typeof expected !== "string" || expected.length === 0) return false
    const providedValue = typeof provided === "string" ? provided : ""
    return timingSafeEqual(sha256(providedValue), sha256(expected))
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value)
}

function requireString(record: Record<string, unknown>, key: string): string {
    const value = record[key]
    if (typeof value !== "string") {
        throw new ApiError("malformed_request", {
            message: "The Ko-fi webhook payload is invalid.",
        })
    }
    return value
}

function requireBoolean(record: Record<string, unknown>, key: string): boolean {
    const value = record[key]
    if (typeof value !== "boolean") {
        throw new ApiError("malformed_request", {
            message: "The Ko-fi webhook payload is invalid.",
        })
    }
    return value
}

function optionalNullableString(
    record: Record<string, unknown>,
    key: string,
): string | null {
    const value = record[key]
    if (value === null || value === undefined) return null
    if (typeof value !== "string") {
        throw new ApiError("malformed_request", {
            message: "The Ko-fi webhook payload is invalid.",
        })
    }
    return value
}

export function parseKofiWebhookRequest(body: unknown): KofiWebhookPayload {
    if (!isRecord(body) || typeof body.data !== "string") {
        throw new ApiError("malformed_request", {
            message: "The Ko-fi webhook payload is invalid.",
        })
    }

    let parsed: unknown
    try {
        parsed = JSON.parse(body.data)
    } catch {
        throw new ApiError("malformed_request", {
            message: "The Ko-fi webhook payload is invalid.",
        })
    }

    if (!isRecord(parsed)) {
        throw new ApiError("malformed_request", {
            message: "The Ko-fi webhook payload is invalid.",
        })
    }

    return {
        verification_token: requireString(parsed, "verification_token"),
        message_id: requireString(parsed, "message_id"),
        timestamp: requireString(parsed, "timestamp"),
        type: requireString(parsed, "type"),
        is_public: requireBoolean(parsed, "is_public"),
        from_name: requireString(parsed, "from_name"),
        message: optionalNullableString(parsed, "message"),
        amount: requireString(parsed, "amount"),
        url: requireString(parsed, "url"),
        email: requireString(parsed, "email"),
        currency: requireString(parsed, "currency"),
        is_subscription_payment: requireBoolean(parsed, "is_subscription_payment"),
        is_first_subscription_payment: requireBoolean(
            parsed,
            "is_first_subscription_payment",
        ),
        kofi_transaction_id: requireString(parsed, "kofi_transaction_id"),
        shop_items: parsed.shop_items ?? null,
        tier_name: optionalNullableString(parsed, "tier_name"),
        shipping: parsed.shipping ?? null,
    }
}

export function parseKofiAmount(amount: string): number {
    return Number.parseFloat(amount) || 0
}

export function qualifiesForSupporterStatus(payload: KofiWebhookPayload): boolean {
    return payload.type === "Donation" || payload.type === "Subscription"
}

export function convertToUSD(amount: number, currency: string): number {
    const rate = CURRENCY_TO_USD[currency.toUpperCase()] ?? 1
    return amount * rate
}

export function calculateSupporterExpiry(
    payload: KofiWebhookPayload,
    now: Date = new Date(),
): Date | null {
    const amountUSD = convertToUSD(parseKofiAmount(payload.amount), payload.currency)

    if (payload.is_subscription_payment) {
        return new Date(now.getTime() + (30 + GRACE_PERIOD_DAYS) * 86_400_000)
    }

    if (amountUSD >= LIFETIME_THRESHOLD_USD) {
        return null
    }

    return new Date(now.getTime() + ONE_TIME_DURATION_DAYS * 86_400_000)
}

export interface KofiProcessResult {
    recorded: boolean
    userFound: boolean
    supporterUpdated: boolean
    badgeAwarded: boolean
}

type KofiTxOutcome =
    | { duplicate: true }
    | ({ duplicate: false } & KofiProcessResult)

export async function processKofiPayment(
    payload: KofiWebhookPayload,
): Promise<KofiProcessResult> {
    const db = getDatabase()
    const now = new Date()

    const outcome = await db.transaction(async (tx): Promise<KofiTxOutcome> => {
        const authUsers = await tx
            .select({ id: user.id })
            .from(user)
            .where(eq(user.email, payload.email.toLowerCase()))
            .limit(1)
        const userId = authUsers[0]?.id ?? null

        const inserted = await tx
            .insert(supporterSubscriptions)
            .values({
                userId,
                kofiTransactionId: payload.kofi_transaction_id,
                email: payload.email,
                fromName: payload.from_name,
                amount: parseKofiAmount(payload.amount),
                currency: payload.currency,
                tierName: payload.tier_name,
                isSubscription: payload.is_subscription_payment,
                isFirstSubscription: payload.is_first_subscription_payment,
                message: payload.message,
            })
            .onConflictDoNothing({
                target: supporterSubscriptions.kofiTransactionId,
            })
            .returning({ id: supporterSubscriptions.id })

        if (inserted.length === 0) {
            return { duplicate: true }
        }

        let supporterUpdated = false
        let badgeAwarded = false

        if (userId && qualifiesForSupporterStatus(payload)) {
            const currentProfiles = await tx
                .select({
                    isSupporter: profiles.isSupporter,
                    supportSince: profiles.supportSince,
                    supporterExpiresAt: profiles.supporterExpiresAt,
                })
                .from(profiles)
                .where(eq(profiles.id, userId))
                .limit(1)
            const currentProfile = currentProfiles[0]

            if (currentProfile) {
                const expiryDate = calculateSupporterExpiry(payload, now)
                const currentExpiry = currentProfile.supporterExpiresAt

                let newExpiry: Date | null = expiryDate
                if (currentExpiry === null && currentProfile.isSupporter) {
                    newExpiry = null
                } else if (expiryDate && currentExpiry && expiryDate > currentExpiry) {
                    newExpiry = expiryDate
                } else if (expiryDate && currentExpiry && currentExpiry > expiryDate) {
                    newExpiry = currentExpiry
                }

                const updateData: {
                    isSupporter: boolean
                    supporterExpiresAt: Date | null
                    supportSince?: Date
                } = {
                    isSupporter: true,
                    supporterExpiresAt: newExpiry,
                }
                if (!currentProfile.isSupporter) {
                    updateData.supportSince = now
                }

                await tx
                    .update(profiles)
                    .set(updateData)
                    .where(eq(profiles.id, userId))
                supporterUpdated = true

                const badgeRows = await tx
                    .select({ id: badgeDefinitions.id })
                    .from(badgeDefinitions)
                    .where(eq(badgeDefinitions.name, SUPPORTER_BADGE_NAME))
                    .limit(1)
                const badgeId = badgeRows[0]?.id
                if (badgeId) {
                    const awarded = await tx
                        .insert(userBadges)
                        .values({ userId, badgeId, awardedAt: now })
                        .onConflictDoNothing({
                            target: [userBadges.userId, userBadges.badgeId],
                        })
                        .returning({ id: userBadges.id })
                    badgeAwarded = awarded.length > 0
                }
            }
        }

        return {
            duplicate: false,
            recorded: true,
            userFound: userId !== null,
            supporterUpdated,
            badgeAwarded,
        }
    })

    if (outcome.duplicate) {
        throw new ApiError("duplicate_notification")
    }

    return {
        recorded: outcome.recorded,
        userFound: outcome.userFound,
        supporterUpdated: outcome.supporterUpdated,
        badgeAwarded: outcome.badgeAwarded,
    }
}

function formatKofiPaymentForDiscord(payload: KofiWebhookPayload) {
    const emoji = payload.is_subscription_payment ? "🔄" : "☕"
    const typeLabel = payload.is_subscription_payment
        ? `Subscription${payload.tier_name ? ` (${payload.tier_name})` : ""}`
        : "Donation"

    return {
        title: `${emoji} New Ko-fi ${typeLabel}!`,
        description: [
            `**From:** ${payload.from_name}`,
            `**Amount:** ${payload.amount} ${payload.currency}`,
            payload.message ? `**Message:** "${payload.message}"` : null,
            payload.is_first_subscription_payment ? "🎉 *First-time subscriber!*" : null,
        ]
            .filter(Boolean)
            .join("\n"),
        color: payload.is_subscription_payment ? 0x29abe0 : 0xff5e5b,
    }
}

async function sendKofiDiscordNotification(payload: KofiWebhookPayload): Promise<void> {
    const webhookUrl = process.env.DISCORD_WEBHOOK_URL
    if (!webhookUrl) return

    const embed = formatKofiPaymentForDiscord(payload)
    try {
        const response = await fetch(webhookUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                embeds: [
                    {
                        title: embed.title,
                        description: embed.description,
                        color: embed.color,
                        timestamp: new Date().toISOString(),
                        footer: { text: "Ko-fi • GroundsPH Support" },
                    },
                ],
            }),
        })
        if (!response.ok) {
            console.error(`[Ko-fi Webhook] Discord notification failed: ${response.status}`)
        }
    } catch (error) {
        console.error("[Ko-fi Webhook] Discord notification failed:", error)
    }
}

const kofiResponseSchema = t.Object({
    success: t.Boolean(),
    recorded: t.Boolean(),
    userFound: t.Boolean(),
    supporterUpdated: t.Boolean(),
    badgeAwarded: t.Boolean(),
})

export const inboundRoutes = new Elysia({ name: "inbound" }).post(
    "/v1/inbound/webhooks/kofi",
    async ({ body }) => {
        const payload = parseKofiWebhookRequest(body)
        const expected = process.env.KOFI_WEBHOOK_VERIFICATION_TOKEN
        if (!verifyKofiWebhookToken(payload.verification_token, expected)) {
            throw new ApiError("unauthenticated")
        }

        const result = await processKofiPayment(payload)
        void sendKofiDiscordNotification(payload)
        return { success: true, ...result }
    },
    {
        response: { 200: kofiResponseSchema },
        detail: {
            tags: ["inbound"],
            summary: "Ko-fi payment webhook",
        },
    },
)
