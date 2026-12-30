import { createHash, createHmac, timingSafeEqual } from "node:crypto"
import { and, eq, isNull, sql } from "drizzle-orm"
import { Elysia, t } from "elysia"
import {
    supporterSubscriptions,
    user,
    webhookEvents,
} from "../../../db/schema"
import { ApiError } from "../contract/errors"
import { getDatabase } from "../db"
import {
    calculateOneTimeContribution,
    calculateRecurringContribution,
    recomputeSupporterForUser,
    type Contribution,
    type SupporterTransaction,
} from "../supporters"
import { refreshUserWidgetSnapshots } from "../widgets/refresh"

const PROVIDER = "buymeacoffee"
const SIGNATURE_HEADER = "x-signature-sha256"
const DISCORD_ACCENT_COLOR = 0x74512d
const DISCORD_TIMEOUT_MS = 2000

export const BMC_WEBHOOK_SIGNING_SECRET_ENV = "BMC_WEBHOOK_SIGNING_SECRET"

function digest(value: string): Buffer {
    return createHash("sha256").update(value, "utf8").digest()
}

/**
 * Verify Buy Me a Coffee's `x-signature-sha256` header: hex HMAC-SHA256 of the
 * raw request body keyed by the signing secret, compared in constant time.
 */
export function verifyBuyMeACoffeeSignature(
    rawBody: string,
    signature: string | undefined,
    secret: string | undefined,
): boolean {
    if (typeof secret !== "string" || secret.length === 0) return false
    if (typeof signature !== "string") return false
    const provided = signature.trim().toLowerCase()
    if (provided.length === 0) return false
    const expected = createHmac("sha256", secret)
        .update(rawBody, "utf8")
        .digest("hex")
    return timingSafeEqual(digest(expected), digest(provided))
}

export interface BuyMeACoffeeEnvelope {
    eventId: string
    type: string
    liveMode: boolean
    created: number
    attempt: number
    data: Record<string, unknown>
}

export interface DonationEventData {
    transactionId: string
    amount: number
    currency: string
    supporterEmail: string
    supporterName: string
    message: string | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isInteger(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value) && Number.isInteger(value)
}

function malformed(message = "The Buy Me a Coffee webhook payload is invalid."): never {
    throw new ApiError("malformed_request", { message })
}

export function parseBuyMeACoffeeEnvelope(rawBody: string): BuyMeACoffeeEnvelope {
    let parsed: unknown
    try {
        parsed = JSON.parse(rawBody)
    } catch {
        malformed()
    }
    if (!isRecord(parsed)) malformed()

    const eventId = parsed.event_id
    const type = parsed.type
    const liveMode = parsed.live_mode
    const created = parsed.created
    const attempt = parsed.attempt
    const data = parsed.data

    if (!isInteger(eventId)) malformed()
    if (typeof type !== "string" || type.trim().length === 0) malformed()
    if (typeof liveMode !== "boolean") malformed()
    if (!isInteger(created)) malformed()
    if (!isInteger(attempt)) malformed()
    if (!isRecord(data)) malformed()

    return {
        eventId: String(eventId),
        type: type.trim(),
        liveMode,
        created,
        attempt,
        data,
    }
}

export function parseDonationEventData(
    data: Record<string, unknown>,
): DonationEventData {
    const transactionId = data.transaction_id
    const amount = data.amount
    const currency = data.currency
    const supporterEmail = data.supporter_email
    const supporterName = data.supporter_name
    const supportNote = data.support_note
    const noteHidden = data.note_hidden

    if (typeof transactionId !== "string" || transactionId.trim().length === 0) {
        malformed("The Buy Me a Coffee donation payload is invalid.")
    }
    if (typeof amount !== "number" || !Number.isFinite(amount)) {
        malformed("The Buy Me a Coffee donation payload is invalid.")
    }
    if (typeof currency !== "string" || currency.trim().length === 0) {
        malformed("The Buy Me a Coffee donation payload is invalid.")
    }
    if (typeof supporterEmail !== "string" || supporterEmail.trim().length === 0) {
        malformed("The Buy Me a Coffee donation payload is invalid.")
    }
    if (
        supporterName !== undefined &&
        supporterName !== null &&
        typeof supporterName !== "string"
    ) {
        malformed("The Buy Me a Coffee donation payload is invalid.")
    }
    if (
        supportNote !== undefined &&
        supportNote !== null &&
        typeof supportNote !== "string"
    ) {
        malformed("The Buy Me a Coffee donation payload is invalid.")
    }

    const hidden =
        noteHidden === true ||
        (typeof noteHidden === "string" && noteHidden.trim().toLowerCase() === "true")
    const trimmedName =
        typeof supporterName === "string" ? supporterName.trim() : ""
    const message =
        !hidden && typeof supportNote === "string" && supportNote.trim().length > 0
            ? supportNote.trim()
            : null

    return {
        transactionId: transactionId.trim(),
        amount,
        currency: currency.trim(),
        supporterEmail: supporterEmail.trim(),
        supporterName: trimmedName.length > 0 ? trimmedName : "Supporter",
        message,
    }
}

export interface RecurringEventData {
    transactionId: string
    amount: number | null
    currency: string | null
    supporterEmail: string | null
    supporterName: string | null
    message: string | null
    tierName: string | null
    periodEndAt: Date | null
    status: string | null
}

function parsePeriodEnd(value: unknown): Date | null {
    if (value === undefined || value === null) return null
    if (typeof value === "number" && Number.isFinite(value)) {
        return new Date(value * 1000)
    }
    if (typeof value === "string") {
        const trimmed = value.trim()
        if (trimmed.length === 0) return null
        if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
            return new Date(Number(trimmed) * 1000)
        }
        const parsed = Date.parse(trimmed)
        if (!Number.isNaN(parsed)) return new Date(parsed)
    }
    malformed("The Buy Me a Coffee subscription payload is invalid.")
}

function parseSubscriptionTransactionId(
    data: Record<string, unknown>,
): string | null {
    const pspId = data.psp_id
    if (typeof pspId === "string" && pspId.trim().length > 0) {
        return pspId.trim()
    }
    const transactionId = data.transaction_id
    if (typeof transactionId === "string" && transactionId.trim().length > 0) {
        return transactionId.trim()
    }
    const id = data.id
    if (typeof id === "number" && Number.isFinite(id)) return String(id)
    if (typeof id === "string" && id.trim().length > 0) return id.trim()
    return null
}

export function parseRecurringEventData(
    data: Record<string, unknown>,
): RecurringEventData {
    const invalid = (): never =>
        malformed("The Buy Me a Coffee subscription payload is invalid.")

    const transactionId = parseSubscriptionTransactionId(data)
    if (!transactionId) {
        return malformed("The Buy Me a Coffee subscription payload is invalid.")
    }

    const amount = data.amount
    if (
        amount !== undefined &&
        amount !== null &&
        (typeof amount !== "number" || !Number.isFinite(amount))
    ) {
        invalid()
    }

    const currency = data.currency
    if (
        currency !== undefined &&
        currency !== null &&
        typeof currency !== "string"
    ) {
        invalid()
    }
    const trimmedCurrency =
        typeof currency === "string" ? currency.trim() : ""

    const email = data.supporter_email
    if (email !== undefined && email !== null && typeof email !== "string") {
        invalid()
    }
    const trimmedEmail = typeof email === "string" ? email.trim() : ""

    const name = data.supporter_name
    if (name !== undefined && name !== null && typeof name !== "string") {
        invalid()
    }
    const trimmedName = typeof name === "string" ? name.trim() : ""

    const supportNote = data.support_note
    if (
        supportNote !== undefined &&
        supportNote !== null &&
        typeof supportNote !== "string"
    ) {
        invalid()
    }
    const noteHidden =
        data.note_hidden === true ||
        (typeof data.note_hidden === "string" &&
            data.note_hidden.trim().toLowerCase() === "true")
    const message =
        !noteHidden &&
        typeof supportNote === "string" &&
        supportNote.trim().length > 0
            ? supportNote.trim()
            : null

    const levelName = data.membership_level_name
    if (
        levelName !== undefined &&
        levelName !== null &&
        typeof levelName !== "string"
    ) {
        invalid()
    }
    const trimmedLevel = typeof levelName === "string" ? levelName.trim() : ""

    const statusRaw = data.status
    if (
        statusRaw !== undefined &&
        statusRaw !== null &&
        typeof statusRaw !== "string"
    ) {
        invalid()
    }
    const status =
        typeof statusRaw === "string" && statusRaw.trim().length > 0
            ? statusRaw.trim().toLowerCase()
            : null

    const periodEndAt = parsePeriodEnd(data.current_period_end)

    return {
        transactionId,
        amount: typeof amount === "number" ? amount : null,
        currency: trimmedCurrency.length > 0 ? trimmedCurrency : null,
        supporterEmail: trimmedEmail.length > 0 ? trimmedEmail : null,
        supporterName: trimmedName.length > 0 ? trimmedName : null,
        message,
        tierName: trimmedLevel.length > 0 ? trimmedLevel : null,
        periodEndAt,
        status,
    }
}

function isCancelledStatus(status: string | null): boolean {
    return status === "cancelled" || status === "canceled"
}

function parseRefundTransactionId(data: Record<string, unknown>): string {
    const transactionId = data.transaction_id
    if (
        typeof transactionId === "string" &&
        transactionId.trim().length > 0
    ) {
        return transactionId.trim()
    }
    const pspId = data.psp_id
    if (typeof pspId === "string" && pspId.trim().length > 0) {
        return pspId.trim()
    }
    const id = data.id
    if (typeof id === "number" && Number.isFinite(id)) return String(id)
    if (typeof id === "string" && id.trim().length > 0) return id.trim()
    malformed("The Buy Me a Coffee refund payload is invalid.")
}

function mergePeriodEnd(
    existing: Date | null,
    incoming: Date | null,
): Date | null {
    if (!existing) return incoming
    if (!incoming) return existing
    return incoming.getTime() > existing.getTime() ? incoming : existing
}

function mergeContribution(
    existing: { isLifetime: boolean; supporterExpiresAt: Date | null },
    incoming: Contribution,
): Contribution {
    if (existing.isLifetime || incoming.isLifetime) {
        return { isLifetime: true, supporterExpiresAt: null }
    }
    const current = existing.supporterExpiresAt
    const next = incoming.supporterExpiresAt
    if (!current) return { isLifetime: false, supporterExpiresAt: next }
    if (!next) return { isLifetime: false, supporterExpiresAt: current }
    return {
        isLifetime: false,
        supporterExpiresAt: next.getTime() > current.getTime() ? next : current,
    }
}

export interface DiscordNotification {
    title: string
    description: string
    color: number
    footerText: string
    timestamp: string
}

const DISCORD_FOOTER_TEXT = "Buy Me a Coffee • GroundsPH"

function discordNotification(
    title: string,
    description: string,
): DiscordNotification {
    return {
        title,
        description,
        color: DISCORD_ACCENT_COLOR,
        footerText: DISCORD_FOOTER_TEXT,
        timestamp: new Date().toISOString(),
    }
}

export function formatDonationNotification(
    donation: DonationEventData,
): DiscordNotification {
    const description = [
        `**From:** ${donation.supporterName}`,
        `**Amount:** ${donation.amount} ${donation.currency}`,
        donation.message ? `**Message:** "${donation.message}"` : null,
    ]
        .filter(Boolean)
        .join("\n")
    return discordNotification("New Buy Me a Coffee donation!", description)
}

export function formatRecurringGrantNotification(
    data: RecurringEventData,
): DiscordNotification {
    const description = [
        `**From:** ${data.supporterName ?? "Supporter"}`,
        data.amount !== null && data.currency
            ? `**Amount:** ${data.amount} ${data.currency}`
            : null,
        data.tierName ? `**Tier:** ${data.tierName}` : null,
        data.message ? `**Message:** "${data.message}"` : null,
    ]
        .filter(Boolean)
        .join("\n")
    return discordNotification(
        "New Buy Me a Coffee recurring support!",
        description,
    )
}

export function formatRefundNotification(
    transactionId: string,
): DiscordNotification {
    return discordNotification(
        "Buy Me a Coffee donation refunded",
        `**Transaction:** ${transactionId}`,
    )
}

export function formatRecurringCancellationNotification(
    data: RecurringEventData,
): DiscordNotification {
    const description = [
        data.supporterName ? `**From:** ${data.supporterName}` : null,
        `**Transaction:** ${data.transactionId}`,
        data.tierName ? `**Tier:** ${data.tierName}` : null,
    ]
        .filter(Boolean)
        .join("\n")
    return discordNotification(
        "Buy Me a Coffee recurring support cancelled",
        description,
    )
}

async function sendDiscordNotification(
    notification: DiscordNotification | null,
): Promise<void> {
    if (!notification) return
    const webhookUrl = process.env.DISCORD_WEBHOOK_URL
    if (!webhookUrl) return
    try {
        const response = await fetch(webhookUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                embeds: [
                    {
                        title: notification.title,
                        description: notification.description,
                        color: notification.color,
                        timestamp: notification.timestamp,
                        footer: { text: notification.footerText },
                    },
                ],
            }),
            signal: AbortSignal.timeout(DISCORD_TIMEOUT_MS),
        })
        if (!response.ok) {
            console.error(
                `[Buy Me a Coffee Webhook] Discord notification failed: ${response.status}`,
            )
        }
    } catch (error) {
        console.error(
            "[Buy Me a Coffee Webhook] Discord notification failed:",
            error,
        )
    }
}

export interface BuyMeACoffeeWebhookResult {
    recorded: boolean
    userFound: boolean
    supporterUpdated: boolean
    badgeAwarded: boolean
}

type WebhookResultWithRefresh = BuyMeACoffeeWebhookResult & {
    widgetRefreshUserId?: string
}

const EMPTY_SETTLEMENT = {
    userFound: false,
    supporterUpdated: false,
    badgeAwarded: false,
} as const

const EMPTY_RESULT: WebhookResultWithRefresh = {
    recorded: false,
    ...EMPTY_SETTLEMENT,
}

const RECORDED_EMPTY_RESULT: WebhookResultWithRefresh = {
    recorded: true,
    ...EMPTY_SETTLEMENT,
}

async function lockAccount(
    tx: SupporterTransaction,
    userId: string,
): Promise<boolean> {
    const [locked] = await tx
        .select({ id: user.id })
        .from(user)
        .where(eq(user.id, userId))
        .for("update")
        .limit(1)
    return Boolean(locked)
}

async function settleUser(
    tx: SupporterTransaction,
    userId: string | null,
    now: Date,
): Promise<
    Pick<BuyMeACoffeeWebhookResult, "userFound" | "supporterUpdated" | "badgeAwarded"> & {
        widgetRefreshUserId?: string
    }
> {
    if (!userId) return { ...EMPTY_SETTLEMENT }
    const recomputed = await recomputeSupporterForUser(tx, userId, { now })
    if (!recomputed) return { ...EMPTY_SETTLEMENT }
    return {
        userFound: true,
        supporterUpdated: recomputed.supporterUpdated,
        badgeAwarded: recomputed.badgeAwarded,
        ...(recomputed.badgeAwarded || recomputed.badgeRemoved
            ? { widgetRefreshUserId: userId }
            : {}),
    }
}

async function applyDonationGrant(
    tx: SupporterTransaction,
    envelope: BuyMeACoffeeEnvelope,
    donation: DonationEventData,
    now: Date,
): Promise<WebhookResultWithRefresh> {
    const normalizedEmail = donation.supporterEmail.trim().toLowerCase()
    const paymentTime = new Date(envelope.created * 1000)
    const contribution = calculateOneTimeContribution(
        donation.amount,
        donation.currency,
        paymentTime,
    )

    let existing = await selectPayment(tx, donation.transactionId)
    let emailUserId: string | null = null
    if (!existing?.userId) {
        const [account] = await tx
            .select({ id: user.id })
            .from(user)
            .where(sql`lower(btrim(${user.email})) = ${normalizedEmail}`)
            .limit(1)
        emailUserId = account?.id ?? null
    }

    const initialLockUserId = existing?.userId ?? emailUserId
    if (initialLockUserId) {
        const locked = await lockAccount(tx, initialLockUserId)
        if (!locked && !existing?.userId) emailUserId = null
    }

    // Re-read after locking the account so a concurrent delivery that committed
    // while this transaction waited is observed before insert vs update.
    existing = await selectPayment(tx, donation.transactionId)
    let linkUserId = existing?.userId ?? emailUserId
    if (linkUserId && linkUserId !== initialLockUserId) {
        const locked = await lockAccount(tx, linkUserId)
        if (!locked) linkUserId = null
    }

    if (existing) {
        const merged = mergeContribution(existing, contribution)
        const nextUserId = existing.userId ?? linkUserId
        await tx
            .update(supporterSubscriptions)
            .set({
                userId: nextUserId,
                email: donation.supporterEmail,
                fromName: donation.supporterName,
                amount: donation.amount,
                currency: donation.currency,
                message: donation.message,
                isLifetime: merged.isLifetime,
                supporterExpiresAt: merged.isLifetime
                    ? null
                    : merged.supporterExpiresAt,
            })
            .where(eq(supporterSubscriptions.id, existing.id))
        linkUserId = nextUserId
    } else {
        const inserted = await tx
            .insert(supporterSubscriptions)
            .values({
                userId: linkUserId,
                provider: PROVIDER,
                externalTransactionId: donation.transactionId,
                email: donation.supporterEmail,
                fromName: donation.supporterName,
                amount: donation.amount,
                currency: donation.currency,
                message: donation.message,
                isSubscription: false,
                isFirstSubscription: false,
                tierName: null,
                periodEndAt: null,
                supporterExpiresAt: contribution.isLifetime
                    ? null
                    : contribution.supporterExpiresAt,
                isLifetime: contribution.isLifetime,
                revokedAt: null,
                createdAt: paymentTime,
            })
            .onConflictDoNothing({
                target: supporterSubscriptions.externalTransactionId,
            })
            .returning({ id: supporterSubscriptions.id })

        if (inserted.length === 0) {
            // Another unclaimed delivery inserted the same transaction first;
            // merge into that row rather than failing or duplicating.
            const raced = await selectPayment(tx, donation.transactionId)
            if (raced) {
                const merged = mergeContribution(raced, contribution)
                const nextUserId = raced.userId ?? linkUserId
                await tx
                    .update(supporterSubscriptions)
                    .set({
                        userId: nextUserId,
                        email: donation.supporterEmail,
                        fromName: donation.supporterName,
                        amount: donation.amount,
                        currency: donation.currency,
                        message: donation.message,
                        isLifetime: merged.isLifetime,
                        supporterExpiresAt: merged.isLifetime
                            ? null
                            : merged.supporterExpiresAt,
                    })
                    .where(eq(supporterSubscriptions.id, raced.id))
                linkUserId = nextUserId
            }
        }
    }

    return {
        recorded: true,
        ...(await settleUser(tx, linkUserId, now)),
    }
}

interface ExistingPayment {
    id: string
    userId: string | null
    email: string
    fromName: string
    amount: number
    currency: string | null
    message: string | null
    tierName: string | null
    isFirstSubscription: boolean | null
    isLifetime: boolean
    supporterExpiresAt: Date | null
    periodEndAt: Date | null
    revokedAt: Date | null
}

const EXISTING_PAYMENT_COLUMNS = {
    id: supporterSubscriptions.id,
    userId: supporterSubscriptions.userId,
    email: supporterSubscriptions.email,
    fromName: supporterSubscriptions.fromName,
    amount: supporterSubscriptions.amount,
    currency: supporterSubscriptions.currency,
    message: supporterSubscriptions.message,
    tierName: supporterSubscriptions.tierName,
    isFirstSubscription: supporterSubscriptions.isFirstSubscription,
    isLifetime: supporterSubscriptions.isLifetime,
    supporterExpiresAt: supporterSubscriptions.supporterExpiresAt,
    periodEndAt: supporterSubscriptions.periodEndAt,
    revokedAt: supporterSubscriptions.revokedAt,
}

async function selectPayment(
    tx: SupporterTransaction,
    transactionId: string,
): Promise<ExistingPayment | null> {
    const [row] = await tx
        .select(EXISTING_PAYMENT_COLUMNS)
        .from(supporterSubscriptions)
        .where(
            eq(supporterSubscriptions.externalTransactionId, transactionId),
        )
        .limit(1)
    return row ?? null
}

async function findUserIdByEmail(
    tx: SupporterTransaction,
    email: string,
): Promise<string | null> {
    const normalizedEmail = email.trim().toLowerCase()
    const [account] = await tx
        .select({ id: user.id })
        .from(user)
        .where(sql`lower(btrim(${user.email})) = ${normalizedEmail}`)
        .limit(1)
    return account?.id ?? null
}

async function applyRecurringGrant(
    tx: SupporterTransaction,
    envelope: BuyMeACoffeeEnvelope,
    data: RecurringEventData,
    now: Date,
    isStart: boolean,
): Promise<WebhookResultWithRefresh> {
    const paymentTime = new Date(envelope.created * 1000)
    const incomingContribution = calculateRecurringContribution(
        data.periodEndAt,
        paymentTime,
    )

    let existing = await selectPayment(tx, data.transactionId)
    const resolvedEmail = data.supporterEmail ?? existing?.email ?? null
    let emailUserId: string | null = null
    if (!existing?.userId && resolvedEmail) {
        emailUserId = await findUserIdByEmail(tx, resolvedEmail)
    }

    const initialLockUserId = existing?.userId ?? emailUserId
    if (initialLockUserId) {
        const locked = await lockAccount(tx, initialLockUserId)
        if (!locked && !existing?.userId) emailUserId = null
    }

    existing = await selectPayment(tx, data.transactionId)
    let linkUserId = existing?.userId ?? emailUserId
    if (linkUserId && linkUserId !== initialLockUserId) {
        const locked = await lockAccount(tx, linkUserId)
        if (!locked) linkUserId = null
    }

    if (!existing) {
        if (!resolvedEmail) {
            malformed("The Buy Me a Coffee subscription payload is invalid.")
        }
        if (data.amount === null) {
            malformed("The Buy Me a Coffee subscription payload is invalid.")
        }
        if (!data.currency) {
            malformed("The Buy Me a Coffee subscription payload is invalid.")
        }
    }

    const updateExisting = async (row: ExistingPayment): Promise<string | null> => {
        const merged = mergeContribution(row, incomingContribution)
        const nextPeriodEnd = mergePeriodEnd(row.periodEndAt, data.periodEndAt)
        const nextUserId = row.userId ?? linkUserId
        await tx
            .update(supporterSubscriptions)
            .set({
                userId: nextUserId,
                email: resolvedEmail ?? row.email,
                fromName: data.supporterName ?? row.fromName,
                amount: data.amount ?? row.amount,
                currency: data.currency ?? row.currency,
                message: data.message ?? row.message,
                tierName: data.tierName ?? row.tierName,
                isSubscription: true,
                isFirstSubscription:
                    Boolean(row.isFirstSubscription) || isStart,
                periodEndAt: nextPeriodEnd,
                supporterExpiresAt: merged.isLifetime
                    ? null
                    : merged.supporterExpiresAt,
                isLifetime: merged.isLifetime,
            })
            .where(eq(supporterSubscriptions.id, row.id))
        return nextUserId
    }

    if (existing) {
        linkUserId = await updateExisting(existing)
    } else {
        const merged = incomingContribution
        const inserted = await tx
            .insert(supporterSubscriptions)
            .values({
                userId: linkUserId,
                provider: PROVIDER,
                externalTransactionId: data.transactionId,
                email: resolvedEmail as string,
                fromName: data.supporterName ?? "Supporter",
                amount: data.amount as number,
                currency: data.currency as string,
                message: data.message,
                isSubscription: true,
                isFirstSubscription: isStart,
                tierName: data.tierName,
                periodEndAt: data.periodEndAt,
                supporterExpiresAt: merged.isLifetime
                    ? null
                    : merged.supporterExpiresAt,
                isLifetime: merged.isLifetime,
                revokedAt: null,
                createdAt: paymentTime,
            })
            .onConflictDoNothing({
                target: supporterSubscriptions.externalTransactionId,
            })
            .returning({ id: supporterSubscriptions.id })

        if (inserted.length === 0) {
            const raced = await selectPayment(tx, data.transactionId)
            if (raced) {
                linkUserId = await updateExisting(raced)
            }
        }
    }

    return {
        recorded: true,
        ...(await settleUser(tx, linkUserId, now)),
    }
}

async function applyRefund(
    tx: SupporterTransaction,
    transactionId: string,
    now: Date,
): Promise<WebhookResultWithRefresh> {
    let existing = await selectPayment(tx, transactionId)
    if (!existing) {
        console.warn(
            `[Buy Me a Coffee Webhook] Ignoring refund for unmatched transaction ${transactionId}`,
        )
        return { ...RECORDED_EMPTY_RESULT }
    }

    if (existing.userId) {
        await lockAccount(tx, existing.userId)
        existing = await selectPayment(tx, transactionId)
        if (!existing) {
            console.warn(
                `[Buy Me a Coffee Webhook] Ignoring refund for unmatched transaction ${transactionId}`,
            )
            return { ...RECORDED_EMPTY_RESULT }
        }
    }

    if (existing.revokedAt === null) {
        await tx
            .update(supporterSubscriptions)
            .set({ revokedAt: now })
            .where(
                and(
                    eq(supporterSubscriptions.id, existing.id),
                    isNull(supporterSubscriptions.revokedAt),
                ),
            )
    }

    return {
        recorded: true,
        ...(await settleUser(tx, existing.userId, now)),
    }
}

async function applyRecurringCancellation(
    tx: SupporterTransaction,
    envelope: BuyMeACoffeeEnvelope,
    data: RecurringEventData,
    now: Date,
): Promise<WebhookResultWithRefresh> {
    let existing = await selectPayment(tx, data.transactionId)
    if (!existing) {
        console.warn(
            `[Buy Me a Coffee Webhook] Ignoring cancellation for unmatched transaction ${data.transactionId}`,
        )
        return { ...RECORDED_EMPTY_RESULT }
    }

    if (existing.userId) {
        await lockAccount(tx, existing.userId)
        existing = await selectPayment(tx, data.transactionId)
        if (!existing) {
            console.warn(
                `[Buy Me a Coffee Webhook] Ignoring cancellation for unmatched transaction ${data.transactionId}`,
            )
            return { ...RECORDED_EMPTY_RESULT }
        }
    }

    const paidThrough =
        data.periodEndAt ?? existing.periodEndAt ?? existing.supporterExpiresAt
    const isFuture =
        paidThrough !== null && paidThrough.getTime() > now.getTime()

    if (isFuture) {
        if (existing.revokedAt === null) {
            const paymentTime = new Date(envelope.created * 1000)
            const incomingContribution = data.periodEndAt
                ? calculateRecurringContribution(data.periodEndAt, paymentTime)
                : null
            const merged = incomingContribution
                ? mergeContribution(existing, incomingContribution)
                : {
                      isLifetime: existing.isLifetime,
                      supporterExpiresAt: existing.supporterExpiresAt,
                  }
            const nextPeriodEnd = mergePeriodEnd(
                existing.periodEndAt,
                data.periodEndAt,
            )
            await tx
                .update(supporterSubscriptions)
                .set({
                    periodEndAt: nextPeriodEnd,
                    supporterExpiresAt: merged.isLifetime
                        ? null
                        : merged.supporterExpiresAt,
                    isLifetime: merged.isLifetime,
                })
                .where(eq(supporterSubscriptions.id, existing.id))
        }
    } else if (existing.revokedAt === null) {
        await tx
            .update(supporterSubscriptions)
            .set({ revokedAt: now })
            .where(
                and(
                    eq(supporterSubscriptions.id, existing.id),
                    isNull(supporterSubscriptions.revokedAt),
                ),
            )
    }

    return {
        recorded: true,
        ...(await settleUser(tx, existing.userId, now)),
    }
}

type WebhookAction =
    | { kind: "donation"; donation: DonationEventData }
    | { kind: "refund"; transactionId: string }
    | { kind: "recurring-grant"; data: RecurringEventData; isStart: boolean }
    | { kind: "recurring-cancel"; data: RecurringEventData }
    | { kind: "ignore" }

function describeWebhookAction(envelope: BuyMeACoffeeEnvelope): WebhookAction {
    switch (envelope.type) {
        case "donation.created":
            return {
                kind: "donation",
                donation: parseDonationEventData(envelope.data),
            }
        case "donation.refunded":
            return {
                kind: "refund",
                transactionId: parseRefundTransactionId(envelope.data),
            }
        case "membership.started":
        case "recurring_donation.started":
            return {
                kind: "recurring-grant",
                data: parseRecurringEventData(envelope.data),
                isStart: true,
            }
        case "membership.updated":
        case "recurring_donation.updated": {
            const data = parseRecurringEventData(envelope.data)
            if (data.status === "active") {
                return {
                    kind: "recurring-grant",
                    data,
                    isStart: false,
                }
            }
            if (isCancelledStatus(data.status)) {
                return {
                    kind: "recurring-cancel",
                    data,
                }
            }
            return { kind: "ignore" }
        }
        case "membership.cancelled":
        case "recurring_donation.cancelled":
            return {
                kind: "recurring-cancel",
                data: parseRecurringEventData(envelope.data),
            }
        default:
            return { kind: "ignore" }
    }
}

/**
 * Process a validated, live Buy Me a Coffee event. The event id is recorded in
 * the ledger and the dispatch runs in one transaction; a replayed event id is
 * acknowledged without mutation. Discord notification is best-effort after
 * commit.
 */
export async function processBuyMeACoffeeWebhook(
    envelope: BuyMeACoffeeEnvelope,
    now: Date = new Date(),
): Promise<BuyMeACoffeeWebhookResult> {
    if (!envelope.liveMode) return { ...EMPTY_RESULT }

    const action = describeWebhookAction(envelope)

    const db = getDatabase()
    const outcome = await db.transaction<{
        result: WebhookResultWithRefresh
        notification: DiscordNotification | null
    }>(async (tx) => {
        const inserted = await tx
            .insert(webhookEvents)
            .values({
                eventId: envelope.eventId,
                type: envelope.type,
                liveMode: envelope.liveMode,
                attempt: envelope.attempt,
                receivedAt: now,
            })
            .onConflictDoNothing({ target: webhookEvents.eventId })
            .returning({ eventId: webhookEvents.eventId })

        if (inserted.length === 0) {
            return {
                result: { ...EMPTY_RESULT },
                notification: null as DiscordNotification | null,
            }
        }

        if (action.kind === "donation") {
            const result = await applyDonationGrant(
                tx,
                envelope,
                action.donation,
                now,
            )
            return {
                result,
                notification: formatDonationNotification(action.donation),
            }
        }
        if (action.kind === "refund") {
            return {
                result: await applyRefund(tx, action.transactionId, now),
                notification: formatRefundNotification(action.transactionId),
            }
        }
        if (action.kind === "recurring-grant") {
            return {
                result: await applyRecurringGrant(
                    tx,
                    envelope,
                    action.data,
                    now,
                    action.isStart,
                ),
                notification: formatRecurringGrantNotification(action.data),
            }
        }
        if (action.kind === "recurring-cancel") {
            return {
                result: await applyRecurringCancellation(
                    tx,
                    envelope,
                    action.data,
                    now,
                ),
                notification: formatRecurringCancellationNotification(action.data),
            }
        }

        return {
            result: { ...RECORDED_EMPTY_RESULT },
            notification: null as DiscordNotification | null,
        }
    })

    const { widgetRefreshUserId, ...result } = outcome.result
    if (widgetRefreshUserId) {
        try {
            await refreshUserWidgetSnapshots({
                userId: widgetRefreshUserId,
                kinds: ["journey"],
            })
        } catch (error) {
            console.error("[api] widget snapshot refresh failed", error)
        }
    }
    await sendDiscordNotification(outcome.notification)
    return result
}

const buymeacoffeeResponseSchema = t.Object({
    success: t.Boolean(),
    recorded: t.Boolean(),
    userFound: t.Boolean(),
    supporterUpdated: t.Boolean(),
    badgeAwarded: t.Boolean(),
})

export const inboundRoutes = new Elysia({ name: "inbound" }).post(
    "/v1/inbound/webhooks/buymeacoffee",
    async ({ request, body }) => {
        const rawBody = typeof body === "string" ? body : ""
        const signature = request.headers.get(SIGNATURE_HEADER) ?? undefined
        const secret = process.env[BMC_WEBHOOK_SIGNING_SECRET_ENV]
        if (!verifyBuyMeACoffeeSignature(rawBody, signature, secret)) {
            throw new ApiError("unauthenticated")
        }
        const envelope = parseBuyMeACoffeeEnvelope(rawBody)
        const result = await processBuyMeACoffeeWebhook(envelope)
        return { success: true, ...result }
    },
    {
        parse: "text",
        response: { 200: buymeacoffeeResponseSchema },
        auth: "public",
        detail: {
            tags: ["inbound"],
            summary: "Buy Me a Coffee webhook",
        },
    },
)
