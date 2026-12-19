import { ApiError } from "../contract/errors"
import {
    isNotificationEnabled,
    loadActiveDevicesForUser,
    pruneInvalidPushToken,
    type ApnsEnvironment,
} from "./device-repository"

export interface StructuredDeepLink {
    type: string
    id?: string
    slug?: string
    params?: Record<string, string>
}

export interface PushNotificationInput {
    type: string
    title: string
    body: string
    deep_link: StructuredDeepLink
    collapse_id?: string
    thread_id?: string
    badge?: number
    mutable_content?: boolean
    data?: Record<string, unknown>
}

export interface ApnsPayload {
    aps: {
        alert: { title: string; body: string }
        sound: string
        "thread-id": string
        badge?: number
        "mutable-content"?: 1
    }
    grounds: {
        type: string
        deep_link: StructuredDeepLink
        data?: Record<string, unknown>
    }
    deep_link: StructuredDeepLink
    collapse_id: string
}

export interface ApnsPushRequest {
    headers: Record<string, string>
    payload: ApnsPayload
}

export interface PushTransportMessage {
    token: string
    environment: ApnsEnvironment
    bundleId: string
    headers: Record<string, string>
    payload: ApnsPayload
    deviceId: string
}

export interface PushTransportResult {
    ok?: boolean
    status?: number
    reason?: string
}

export type PushTransport =
    | ((
          message: PushTransportMessage,
      ) => PushTransportResult | void | Promise<PushTransportResult | void>)
    | {
          send: (
              message: PushTransportMessage,
          ) => PushTransportResult | void | Promise<PushTransportResult | void>
      }

const INVALID_TOKEN_REASONS = new Set([
    "unregistered",
    "baddevicetoken",
    "devicetokennotfortopic",
    "expiredtoken",
    "invalidtoken",
])

const ENVIRONMENT_MISMATCH_REASONS = new Set([
    "badenvironmentkeyintoken",
    "devicetokennotfortopic",
])

function truncateCollapse(value: string): string {
    const bytes = Buffer.from(value, "utf8")
    if (bytes.byteLength <= 64) return value
    let result = ""
    for (const char of value) {
        if (Buffer.byteLength(result + char, "utf8") > 64) break
        result += char
    }
    return result
}

/**
 * The collapse identifier groups a burst of the same logical event so APNs
 * replaces the earlier notification rather than stacking them. A busy cafe's
 * new-review burst uses `cafe:{cafe_id}:new-review`; a badge burst uses
 * `badge:{badge_id}`; anything else falls back to
 * `{deep_link.type}:{id-or-slug}:{notification.type}`.
 */
export function collapseIdentifierFor(
    notification: PushNotificationInput,
): string {
    if (
        typeof notification.collapse_id === "string" &&
        notification.collapse_id.trim().length > 0
    ) {
        return truncateCollapse(notification.collapse_id.trim())
    }
    const link = notification.deep_link
    const targetKey = link.id ?? link.slug ?? "global"
    switch (notification.type) {
        case "new_review":
        case "review_reply":
        case "cafe_new_review":
            return truncateCollapse(`cafe:${targetKey}:new-review`)
        case "badge_earned":
            return truncateCollapse(`badge:${targetKey}`)
        case "daily_recommendation":
            return "daily-recommendation"
        case "voucher_expiring":
            return truncateCollapse(`voucher:${targetKey}:expiring`)
        default:
            return truncateCollapse(
                `${link.type}:${targetKey}:${notification.type}`,
            )
    }
}

function normalizeDeepLink(raw: unknown): StructuredDeepLink {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        throw new ApiError("validation_failed", {
            message:
                "deep_link must be a structured object, never a URL string.",
        })
    }
    const record = raw as Record<string, unknown>
    if (typeof record.type !== "string" || record.type.trim().length === 0) {
        throw new ApiError("validation_failed", {
            message: "deep_link.type is required.",
        })
    }
    if (typeof record.url === "string") {
        throw new ApiError("validation_failed", {
            message: "deep_link must not carry a URL for the client to parse.",
        })
    }
    const link: StructuredDeepLink = { type: record.type.trim() }
    if (typeof record.id === "string" && record.id.length > 0) {
        link.id = record.id
    }
    if (typeof record.slug === "string" && record.slug.length > 0) {
        link.slug = record.slug
    }
    if (record.params !== undefined) {
        if (
            !record.params ||
            typeof record.params !== "object" ||
            Array.isArray(record.params)
        ) {
            throw new ApiError("validation_failed", {
                message: "deep_link.params must be a string map.",
            })
        }
        const params: Record<string, string> = {}
        for (const [key, value] of Object.entries(
            record.params as Record<string, unknown>,
        )) {
            params[key] = String(value)
        }
        link.params = params
    }
    return link
}

export function buildPushPayload(
    notification: PushNotificationInput,
    options: {
        bundleId?: string
        environment?: ApnsEnvironment
    } = {},
): ApnsPushRequest {
    const deepLink = normalizeDeepLink(notification.deep_link)
    const collapseId = collapseIdentifierFor({
        ...notification,
        deep_link: deepLink,
    })
    const threadId =
        notification.thread_id && notification.thread_id.trim().length > 0
            ? notification.thread_id.trim()
            : `${deepLink.type}:${deepLink.id ?? deepLink.slug ?? "global"}`
    const aps: ApnsPayload["aps"] = {
        alert: {
            title: notification.title,
            body: notification.body,
        },
        sound: "default",
        "thread-id": threadId,
    }
    if (notification.badge !== undefined) aps.badge = notification.badge
    if (notification.mutable_content === true) {
        aps["mutable-content"] = 1
    }
    const grounds: ApnsPayload["grounds"] = {
        type: notification.type,
        deep_link: deepLink,
    }
    if (notification.data !== undefined) grounds.data = notification.data
    return {
        headers: {
            "apns-push-type": "alert",
            "apns-priority": "10",
            "apns-topic": options.bundleId ?? "ph.grounds.app",
            "apns-collapse-id": collapseId,
        },
        payload: {
            aps,
            grounds,
            deep_link: deepLink,
            collapse_id: collapseId,
        },
    }
}

export function isInvalidTokenResult(
    result: PushTransportResult | void | null | undefined,
): boolean {
    if (!result) return false
    if (result.status === 410) return true
    const reason = result.reason?.trim().toLowerCase() ?? ""
    if (reason.length > 0 && INVALID_TOKEN_REASONS.has(reason)) return true
    return false
}

export function isEnvironmentMismatch(
    result: PushTransportResult | void | null | undefined,
): boolean {
    if (!result) return false
    const reason = result.reason?.trim().toLowerCase() ?? ""
    return ENVIRONMENT_MISMATCH_REASONS.has(reason) && reason !== "devicetokennotfortopic"
}

function transportSend(transport: PushTransport) {
    return typeof transport === "function"
        ? transport
        : (message: PushTransportMessage) => transport.send(message)
}

export interface PrunedToken {
    deviceId: string
    token: string
    reason: string
    kind: "device" | "widget"
}

export interface PushDeliveryAttempt {
    device_id: string
    token: string
    environment: ApnsEnvironment
    status: number | null
    reason: string | null
    pruned: boolean
}

export interface DeliverPushOptions {
    userId: string
    notification: PushNotificationInput
    transport: PushTransport
    channel?: string
}

export interface DeliverPushResult {
    sent: number
    skipped_reason: string | null
    pruned: PrunedToken[]
    deliveries: PushDeliveryAttempt[]
}

export async function deliverPushNotification(
    options: DeliverPushOptions,
): Promise<DeliverPushResult> {
    const channel = options.channel ?? "push"
    const enabled = await isNotificationEnabled(
        options.userId,
        options.notification.type,
        channel,
    )
    if (!enabled) {
        return {
            sent: 0,
            skipped_reason: "preference_disabled",
            pruned: [],
            deliveries: [],
        }
    }
    const devices = await loadActiveDevicesForUser(options.userId)
    const send = transportSend(options.transport)
    const result: DeliverPushResult = {
        sent: 0,
        skipped_reason: null,
        pruned: [],
        deliveries: [],
    }

    for (const device of devices) {
        if (!device.apns_token) continue
        const messageBase = {
            token: device.apns_token,
            bundleId: device.bundle_id,
            deviceId: device.id,
        }
        let environment = device.apns_env
        let request = buildPushPayload(options.notification, {
            bundleId: device.bundle_id,
            environment,
        })
        let outcome = await send({
            ...messageBase,
            environment,
            ...request,
        })
        if (isEnvironmentMismatch(outcome)) {
            environment = environment === "production" ? "sandbox" : "production"
            request = buildPushPayload(options.notification, {
                bundleId: device.bundle_id,
                environment,
            })
            outcome = await send({
                ...messageBase,
                environment,
                ...request,
            })
        }
        const attempt: PushDeliveryAttempt = {
            device_id: device.id,
            token: device.apns_token,
            environment,
            status: outcome?.status ?? null,
            reason: outcome?.reason ?? null,
            pruned: false,
        }
        if (isInvalidTokenResult(outcome)) {
            const reason = outcome?.reason ?? "Unregistered"
            await pruneInvalidPushToken(device.apns_token, reason)
            attempt.pruned = true
            result.pruned.push({
                deviceId: device.id,
                token: device.apns_token,
                reason,
                kind: "device",
            })
        } else if (!outcome || outcome.ok !== false) {
            result.sent += 1
        }
        result.deliveries.push(attempt)
    }
    return result
}
