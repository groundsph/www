export const CLIENT_ADDRESS_HEADER = "cf-connecting-ip"
export const DEVICE_ID_HEADER = "x-device-id"

export type RateLimitSubjectType = "user" | "device" | "ip"

export interface RateLimitIdentity {
    userId?: string | null
    deviceId?: string | null
}

export interface RateLimitIdentityContext {
    request: Request
    viewer?: {
        id?: string | null
        profile?: { id?: string | null } | null
    } | null
    user?: { id?: string | null } | null
    authSession?: {
        userId?: string | null
        user?: { id?: string | null } | null
    } | null
    device?: { id?: string | null } | null
    deviceId?: string | null
}

export interface RateLimitSubject {
    type: RateLimitSubjectType
    id: string
    key: string
}

export const UNKNOWN_CLIENT_ADDRESS = "unknown"

function cleanSubjectValue(value: unknown): string | undefined {
    if (typeof value !== "string") return undefined
    const trimmed = value.trim()
    if (!trimmed) return undefined
    return trimmed.slice(0, 256)
}

/**
 * The client address is read from Cloudflare's single-value CF-Connecting-IP
 * header only. X-Forwarded-For and the socket address are never trusted: the
 * installed tunnel makes the socket localhost, and X-Forwarded-For's left-most
 * entry is caller-controlled.
 */
export function resolveClientAddress(headers: Headers): string {
    const value = headers.get(CLIENT_ADDRESS_HEADER)
    const cleaned = cleanSubjectValue(value)
    return cleaned ?? UNKNOWN_CLIENT_ADDRESS
}

export function identityFromContext(context: RateLimitIdentityContext): RateLimitIdentity {
    const userId =
        cleanSubjectValue(context.viewer?.id) ??
        cleanSubjectValue(context.viewer?.profile?.id) ??
        cleanSubjectValue(context.authSession?.userId) ??
        cleanSubjectValue(context.authSession?.user?.id) ??
        cleanSubjectValue(context.user?.id)
    const deviceId = cleanSubjectValue(context.deviceId) ?? cleanSubjectValue(context.device?.id)
    return { userId, deviceId }
}

/**
 * Buckets are keyed by user first, then device, then address. IP alone would
 * punish every caller behind Philippine carrier-grade NAT.
 */
export function resolveRateLimitSubject(
    request: Request,
    identity: RateLimitIdentity = {},
): RateLimitSubject {
    const userId = cleanSubjectValue(identity.userId)
    if (userId) {
        return { type: "user", id: userId, key: `user:${userId}` }
    }

    const deviceId =
        cleanSubjectValue(identity.deviceId) ??
        cleanSubjectValue(request.headers.get(DEVICE_ID_HEADER))
    if (deviceId) {
        return { type: "device", id: deviceId, key: `device:${deviceId}` }
    }

    const address = resolveClientAddress(request.headers)
    return { type: "ip", id: address, key: `ip:${address}` }
}

export function rateLimitScopeFromPath(pathname: string): string {
    const segments = pathname.split("/").filter(Boolean)
    if (segments[0] === "v1") return segments[1] ?? "v1"
    return segments[0] ?? "root"
}
