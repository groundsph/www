import type { Viewer } from "../identity/types"

export type UsageSubjectType = "user" | "device" | "ip"

export interface AiCaller {
    subjectType: UsageSubjectType
    subjectId: string
    /** Identity key stored on chat_conversations.session_id. */
    key: string
    userId: string | null
}

function deviceHeader(request: Request): string | null {
    const raw = request.headers.get("x-device-id")
    if (!raw) return null
    const trimmed = raw.trim()
    return trimmed.length > 0 ? trimmed.slice(0, 256) : null
}

export function resolveAiCaller(
    request: Request,
    viewer: Viewer | null | undefined,
    options: { allowAnonymousDevice?: boolean } = {},
): AiCaller | null {
    if (viewer) {
        return {
            subjectType: "user",
            subjectId: viewer.id,
            key: `user:${viewer.id}`,
            userId: viewer.id,
        }
    }
    const deviceId = deviceHeader(request)
    if (deviceId) {
        return {
            subjectType: "device",
            subjectId: deviceId,
            key: `device:${deviceId}`,
            userId: null,
        }
    }
    if (options.allowAnonymousDevice === false) return null
    const address =
        request.headers.get("cf-connecting-ip")?.trim() ||
        request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
        "unknown"
    return {
        subjectType: "ip",
        subjectId: address.slice(0, 256),
        key: `ip:${address}`,
        userId: null,
    }
}

export function isConversationOwnedBy(
    conversation: { sessionId: string; userId: string | null },
    caller: AiCaller,
): boolean {
    if (caller.userId) {
        return conversation.userId === caller.userId
    }
    return conversation.userId === null && conversation.sessionId === caller.key
}
