import { ApiError } from "../contract/errors"
import type { MediaObjectStorage } from "../media/storage"
import type { ExtractMenuItems } from "../menu/ocr"
import {
    AiUnavailableError,
    readAiConfig,
    sanitizeUpstreamError,
} from "./config"
import {
    MAX_CHAT_HISTORY_MESSAGES,
    defaultChatGenerator,
    defaultExcerptGenerator,
    defaultModelLister,
    type ChatGenerationInput,
    type ChatGenerator,
    type ExcerptGenerator,
    type ModelLister,
} from "./generation"
import { notifyMessage, waitForMessageSignal } from "./notify"
import type { ChatCafeCardEvent, ChatCafeList } from "./tool-events"
import {
    invalidateConversation,
    isConversationInvalidated,
    onConversationInvalidated,
} from "./invalidation"
import {
    createConversation,
    deleteConversationById,
    findMessageCreatedAt,
    getChatMessage,
    getConversation,
    getSupporterStatus,
    getUsageCounter,
    incrementUsageCounter,
    insertChatEvent,
    insertChatMessage,
    insertChatFeedback,
    listChatEventsAfter,
    listChatMessages,
    listRecentCafeEvents,
    listConversationsForUser,
    touchConversation,
    updateChatMessage,
    type ChatEventRow,
    type ChatConversationRow,
    type ChatMessageRow,
    type UsageCounter,
} from "./repository"
import { isConversationOwnedBy, type AiCaller } from "./subjects"
import { isActiveSupporter } from "../supporters"

export const DEFAULT_USAGE_LIMIT = 30
export const SUPPORTER_USAGE_LIMIT = 200
export const DEFAULT_USAGE_WINDOW_DAYS = 7

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface AiOptions {
    databaseUrl?: string
    storage?: MediaObjectStorage
    extractMenuItems?: ExtractMenuItems
    chatGenerator?: ChatGenerator
    excerptGenerator?: ExcerptGenerator
    modelLister?: ModelLister
    /** Server feature flag for the grounded tool loop. Defaults to AI_TOOL_LOOP_ENABLED (on). */
    toolLoopEnabled?: boolean
    toolCallTimeoutMs?: number
    modelCallTimeoutMs?: number
    /** Static model list for tests and offline demos. */
    models?: string[]
    now?: () => Date
    keepAliveMs?: number
    pollIntervalMs?: number
    usageLimit?: number
    usageWindowDays?: number
}

export function aiRuntimeOptions(options: AiOptions = {}) {
    const now = options.now ?? (() => new Date())
    const keepAliveMs = Math.max(
        5,
        options.keepAliveMs ?? Number(process.env.AI_STREAM_KEEPALIVE_MS ?? 5_000),
    )
    const pollIntervalMs = Math.max(5, options.pollIntervalMs ?? 200)
    const limit = Math.max(
        1,
        options.usageLimit ?? Number(process.env.AI_CHAT_LIMIT ?? DEFAULT_USAGE_LIMIT),
    )
    const windowDays = Math.max(
        1,
        options.usageWindowDays ??
            Number(process.env.AI_CHAT_WINDOW_DAYS ?? DEFAULT_USAGE_WINDOW_DAYS),
    )
    return { now, keepAliveMs, pollIntervalMs, limit, windowDays }
}

export interface UsageView {
    limit: number
    used: number
    remaining: number
    window: string
    window_started_at: string | null
    resets_at: string
    reset_at: string
    scope: "server"
    feature: string
    on_device: {
        unlimited: true
        consults_quota: false
    }
}

function windowName(windowDays: number): string {
    return `rolling_${windowDays}d`
}

function counterToView(
    counter: UsageCounter | null,
    input: {
        feature: string
        limit: number
        windowDays: number
        now: Date
    },
): { view: UsageView; active: boolean } {
    const windowMs = input.windowDays * 24 * 60 * 60 * 1000
    const active = Boolean(counter && counter.windowEndsAt.getTime() > input.now.getTime())
    const limit = input.limit
    const used = active && counter ? counter.used : 0
    const resetsAt = active && counter
        ? counter.windowEndsAt
        : new Date(input.now.getTime() + windowMs)
    const view: UsageView = {
        limit,
        used,
        remaining: Math.max(0, limit - used),
        window: windowName(input.windowDays),
        window_started_at: active && counter ? counter.windowStartedAt.toISOString() : null,
        resets_at: resetsAt.toISOString(),
        reset_at: resetsAt.toISOString(),
        scope: "server",
        feature: input.feature,
        on_device: {
            unlimited: true,
            consults_quota: false,
        },
    }
    return { view, active }
}

async function callerIsActiveSupporter(
    databaseUrl: string | undefined,
    caller: AiCaller,
    now: Date,
): Promise<boolean> {
    if (!caller.userId) return false
    const status = await getSupporterStatus(databaseUrl, caller.userId)
    return isActiveSupporter(status, now)
}

function usageLimitFor(
    options: AiOptions,
    runtimeLimit: number,
    isSupporter: boolean,
): number {
    if (isSupporter) return SUPPORTER_USAGE_LIMIT
    return options.usageLimit ?? runtimeLimit
}

export async function readUsage(
    databaseUrl: string | undefined,
    caller: AiCaller,
    options: AiOptions = {},
    feature = "chat",
): Promise<UsageView> {
    const runtime = aiRuntimeOptions(options)
    const now = runtime.now()
    const [counter, isSupporter] = await Promise.all([
        getUsageCounter(
            databaseUrl,
            caller.subjectType,
            caller.subjectId,
            feature,
        ),
        callerIsActiveSupporter(databaseUrl, caller, now),
    ])
    return counterToView(counter, {
        feature,
        limit: usageLimitFor(options, runtime.limit, isSupporter),
        windowDays: runtime.windowDays,
        now,
    }).view
}

async function incrementUsage(
    databaseUrl: string | undefined,
    caller: AiCaller,
    options: AiOptions,
    feature = "chat",
): Promise<UsageView> {
    const runtime = aiRuntimeOptions(options)
    const now = runtime.now()
    const [existing, isSupporter] = await Promise.all([
        getUsageCounter(
            databaseUrl,
            caller.subjectType,
            caller.subjectId,
            feature,
        ),
        callerIsActiveSupporter(databaseUrl, caller, now),
    ])
    const limit = usageLimitFor(options, runtime.limit, isSupporter)
    const counter = await incrementUsageCounter(databaseUrl, {
        subjectType: caller.subjectType,
        subjectId: caller.subjectId,
        feature,
        limit,
        windowMs: runtime.windowDays * 24 * 60 * 60 * 1000,
        now,
    })
    return counterToView(counter, {
        feature,
        limit,
        windowDays: runtime.windowDays,
        now,
    }).view
}

export async function assertWithinQuota(
    databaseUrl: string | undefined,
    caller: AiCaller,
    options: AiOptions = {},
): Promise<void> {
    const usage = await readUsage(databaseUrl, caller, options)
    if (usage.used >= usage.limit) {
        const retryAfterSeconds = Math.max(
            1,
            Math.ceil((Date.parse(usage.resets_at) - aiRuntimeOptions(options).now().getTime()) / 1000),
        )
        throw new ApiError("quota_exhausted", { retryAfterSeconds })
    }
}

function chatUnavailableError(): ApiError {
    return new ApiError("service_unavailable", {
        message: "AI service is not configured.",
    })
}

export interface StartChatInput {
    message: string
    conversationId?: string | null
    scope?: string | null
    context?: unknown
    clientContext?: unknown
}

export async function startChatGeneration(
    databaseUrl: string | undefined,
    caller: AiCaller,
    input: StartChatInput,
    options: AiOptions = {},
): Promise<{
    messageId: string
    conversationId: string
    conversation: ChatConversationRow
    message: ChatMessageRow
}> {
    const config = readAiConfig()
    const hasGenerator = typeof options.chatGenerator === "function"
    if (!hasGenerator) {
        if (!config.configured || !config.chatEnabled) throw chatUnavailableError()
    }
    const normalizedScope = (input.scope ?? "").trim().toLowerCase().replace(/-/g, "_")
    const scope = normalizedScope === "on_device" ? "on_device" : "server"
    if (scope !== "on_device") {
        await assertWithinQuota(databaseUrl, caller, options)
    }

    let conversation: ChatConversationRow | null = null
    let previousHistory: Array<{ role: string; content: string }> = []
    let lastList: ChatCafeList | null = null
    if (input.conversationId) {
        if (!UUID_RE.test(input.conversationId)) throw new ApiError("not_found")
        conversation = await getConversation(databaseUrl, input.conversationId)
        if (!conversation || !isConversationOwnedBy(conversation, caller)) {
            throw new ApiError("not_found")
        }
        const [prior, recentCafeEvents] = await Promise.all([
            listChatMessages(databaseUrl, conversation.id, { limit: 100 }),
            listRecentCafeEvents(databaseUrl, conversation.id),
        ])
        previousHistory = prior
            .filter(
                (message) =>
                    (message.role === "user" || message.role === "assistant") &&
                    typeof message.content === "string" &&
                    message.content.length > 0 &&
                    message.status !== "failed",
            )
            .map((message) => ({
                role: message.role,
                content: message.content as string,
            }))
            .slice(-Math.max(0, MAX_CHAT_HISTORY_MESSAGES - 1))
        lastList = pickLastList(recentCafeEvents)
    } else {
        conversation = await createConversation(databaseUrl, {
            sessionId: caller.key,
            userId: caller.userId,
            title: input.message.trim().slice(0, 120),
            metadata: {
                subject_type: caller.subjectType,
                scope,
            },
        })
    }

    const conversationId = conversation.id
    await touchConversation(databaseUrl, conversationId)

    await insertChatMessage(databaseUrl, {
        conversationId,
        role: "user",
        content: input.message,
        status: "completed",
        metadata: {
            context: input.context ?? null,
            client_context: input.clientContext ?? null,
            scope,
        },
    })

    const assistant = await insertChatMessage(databaseUrl, {
        conversationId,
        role: "assistant",
        content: null,
        status: "pending",
        metadata: {
            scope,
            subject_type: caller.subjectType,
        },
    })

    const generationInput: ChatGenerationInput = {
        message: input.message,
        messageId: assistant.id,
        conversationId,
        sessionId: conversation.sessionId,
        subjectKey: caller.key,
        history: previousHistory,
        lastList,
        context: input.context,
        clientContext: input.clientContext,
    }

    void runDetachedGeneration({
        databaseUrl,
        messageId: assistant.id,
        conversationId,
        input: generationInput,
        scope,
        caller,
        options,
    }).catch((error) => {
        console.error(
            "[api] detached chat generation failed",
            error instanceof Error ? error.message : String(error),
        )
    })

    return {
        messageId: assistant.id,
        conversationId,
        conversation,
        message: assistant,
    }
}

/** The newest card event that is not a single-cafe detail lookup. Malformed rows are skipped. */
function pickLastList(events: unknown[]): ChatCafeList | null {
    for (const event of events) {
        if (!event || typeof event !== "object") continue
        const record = event as { cafes?: unknown; cardContext?: unknown }
        if (
            record.cardContext &&
            typeof record.cardContext === "object" &&
            !Array.isArray(record.cardContext) &&
            (record.cardContext as { queryType?: unknown }).queryType === "details"
        ) {
            continue
        }
        const cafes = record.cafes
        if (!Array.isArray(cafes)) continue
        const valid = cafes.filter(
            (cafe): cafe is ChatCafeCardEvent =>
                Boolean(cafe) &&
                typeof cafe === "object" &&
                typeof (cafe as ChatCafeCardEvent).slug === "string" &&
                (cafe as ChatCafeCardEvent).slug.length > 0 &&
                typeof (cafe as ChatCafeCardEvent).title === "string",
        )
        if (valid.length > 0) return { cafes: valid }
    }
    return null
}

async function persistEvent(
    databaseUrl: string | undefined,
    messageId: string,
    eventType: string,
    data: Record<string, unknown>,
): Promise<void> {
    await insertChatEvent(databaseUrl, { messageId, eventType, data })
    notifyMessage(messageId)
}

async function runDetachedGeneration(input: {
    databaseUrl: string | undefined
    messageId: string
    conversationId: string
    input: ChatGenerationInput
    scope: "server" | "on_device"
    caller: AiCaller
    options: AiOptions
}): Promise<void> {
    const { databaseUrl, messageId, conversationId, options } = input
    const toolLoopEnabled =
        options.toolLoopEnabled ?? readAiConfig().toolLoopEnabled
    let invalidated = false
    const isStopped = () => invalidated || isConversationInvalidated(conversationId)
    const releaseInvalidation = onConversationInvalidated(conversationId, () => {
        invalidated = true
        notifyMessage(messageId)
    })
    const emit = async (eventType: string, data: Record<string, unknown>) => {
        if (isStopped()) return
        try {
            await persistEvent(databaseUrl, messageId, eventType, data)
        } catch (error) {
            if (isStopped()) return
            throw error
        }
    }
    try {
        if (isStopped()) return
        await updateChatMessage(databaseUrl, messageId, { status: "streaming" })
        notifyMessage(messageId)
        await emit("progress", {
            type: "progress",
            message: "Thinking...",
            step: 1,
        })
        if (isStopped()) return
        const generator = options.chatGenerator ?? defaultChatGenerator
        const result = await generator(input.input, emit, {
            toolLoopEnabled,
            databaseUrl: databaseUrl ?? process.env.DATABASE_URL,
            toolCallTimeoutMs: options.toolCallTimeoutMs,
            modelCallTimeoutMs: options.modelCallTimeoutMs,
            now: options.now,
        })
        if (isStopped()) return
        const content = typeof result?.content === "string" ? result.content : ""
        await emit("complete", { type: "complete", message: content })
        if (isStopped()) return

        const usage =
            input.scope === "on_device"
                ? await readUsage(databaseUrl, input.caller, options)
                : await incrementUsage(databaseUrl, input.caller, options)
        if (isStopped()) return
        if (toolLoopEnabled) {
            await emit("remaining", {
                type: "remaining",
                remaining: usage.remaining,
            })
        }
        await emit("done", {
            type: "done",
            message_id: messageId,
            remaining: usage.remaining,
            usage,
        })
        if (isStopped()) return

        await updateChatMessage(databaseUrl, messageId, {
            status: "completed",
            content,
            error: null,
            ...(toolLoopEnabled
                ? {
                      toolCalls:
                          result?.toolCalls === undefined ||
                          result.toolCalls === null
                              ? null
                              : result.toolCalls,
                  }
                : {}),
        })
        notifyMessage(messageId)
        if (isStopped()) return
        await touchConversation(databaseUrl, conversationId, { endedAt: new Date() })
    } catch (error) {
        if (isStopped()) return
        const rawMessage =
            error instanceof Error && error.message
                ? error.message
                : "An error occurred while processing your message"
        const message =
            error instanceof AiUnavailableError
                ? "AI service is not configured"
                : sanitizeUpstreamError(0, "", rawMessage).trim() || rawMessage
        try {
            await emit("error", { type: "error", error: message })
        } catch {
            // Persisting the error event is best effort.
        }
        try {
            await updateChatMessage(databaseUrl, messageId, {
                status: "failed",
                error: message,
            })
            notifyMessage(messageId)
        } catch (updateError) {
            console.error(
                "[api] failed to mark chat message failed",
                updateError instanceof Error ? updateError.message : String(updateError),
            )
        }
    } finally {
        releaseInvalidation()
    }
}

export async function getOwnedMessage(
    databaseUrl: string | undefined,
    caller: AiCaller,
    messageId: string,
): Promise<{ message: ChatMessageRow; conversation: ChatConversationRow }> {
    if (!UUID_RE.test(messageId)) throw new ApiError("not_found")
    const message = await getChatMessage(databaseUrl, messageId)
    if (!message) throw new ApiError("not_found")
    const conversation = await getConversation(databaseUrl, message.conversationId)
    if (!conversation || !isConversationOwnedBy(conversation, caller)) {
        throw new ApiError("not_found")
    }
    return { message, conversation }
}

export async function getOwnedConversation(
    databaseUrl: string | undefined,
    caller: AiCaller,
    conversationId: string,
): Promise<ChatConversationRow> {
    if (!UUID_RE.test(conversationId)) throw new ApiError("not_found")
    const conversation = await getConversation(databaseUrl, conversationId)
    if (!conversation || !isConversationOwnedBy(conversation, caller)) {
        throw new ApiError("not_found")
    }
    return conversation
}

export interface DeleteConversationResult {
    success: true
    id: string
    conversation_id: string
    deleted: boolean
    already_deleted: boolean
}

export async function deleteConversation(
    databaseUrl: string | undefined,
    caller: AiCaller,
    conversationId: string,
): Promise<DeleteConversationResult> {
    if (!UUID_RE.test(conversationId)) throw new ApiError("not_found")
    const conversation = await getConversation(databaseUrl, conversationId)
    if (!conversation) {
        invalidateConversation(conversationId)
        return {
            success: true,
            id: conversationId,
            conversation_id: conversationId,
            deleted: false,
            already_deleted: true,
        }
    }
    if (!isConversationOwnedBy(conversation, caller)) {
        throw new ApiError("not_found")
    }
    invalidateConversation(conversationId)
    const deleted = await deleteConversationById(databaseUrl, conversationId)
    return {
        success: true,
        id: conversationId,
        conversation_id: conversationId,
        deleted,
        already_deleted: !deleted,
    }
}

export async function listConversations(
    databaseUrl: string | undefined,
    userId: string,
    limit = 50,
) {
    const rows = await listConversationsForUser(databaseUrl, userId, limit)
    return rows.map((row) => ({
        id: row.id,
        session_id: row.sessionId,
        user_id: row.userId,
        title: row.title,
        started_at: row.startedAt?.toISOString() ?? null,
        ended_at: row.endedAt?.toISOString() ?? null,
        updated_at: row.updatedAt?.toISOString() ?? null,
        message_count: row.messageCount,
        last_message_at: row.lastMessageAt?.toISOString() ?? null,
    }))
}

export async function readConversationMessages(
    databaseUrl: string | undefined,
    caller: AiCaller,
    conversationId: string,
    sinceRaw?: string | null,
) {
    const conversation = await getOwnedConversation(databaseUrl, caller, conversationId)
    let since: Date | null = null
    if (sinceRaw) {
        const trimmed = sinceRaw.trim()
        if (UUID_RE.test(trimmed)) {
            since = await findMessageCreatedAt(databaseUrl, conversation.id, trimmed)
        } else {
            const parsed = new Date(trimmed)
            if (!Number.isNaN(parsed.getTime())) since = parsed
            else {
                throw new ApiError("validation_failed", {
                    details: {
                        issues: [
                            { path: "since", message: "since must be an ISO date-time or message id." },
                        ],
                    },
                })
            }
        }
    }
    const messages = await listChatMessages(databaseUrl, conversation.id, { since })
    return messages.map(messageView)
}

function messageView(message: ChatMessageRow) {
    return {
        id: message.id,
        conversation_id: message.conversationId,
        role: message.role,
        content: message.content,
        status: message.status,
        error: message.error,
        tool_calls: message.toolCalls,
        created_at: message.createdAt?.toISOString() ?? null,
        updated_at: message.updatedAt?.toISOString() ?? null,
    }
}

export async function submitFeedback(
    databaseUrl: string | undefined,
    caller: AiCaller,
    input: { messageId: string; rating: number; comment?: string | null },
) {
    const { message, conversation } = await getOwnedMessage(
        databaseUrl,
        caller,
        input.messageId,
    )
    if (!caller.userId) throw new ApiError("unauthenticated")
    const saved = await insertChatFeedback(databaseUrl, {
        messageId: message.id,
        sessionId: conversation.sessionId,
        userId: caller.userId,
        rating: input.rating,
        comment: input.comment ?? null,
    })
    return {
        success: true,
        feedback_id: saved.id,
        message_id: saved.messageId,
        rating: saved.rating,
    }
}

export async function generateExcerptForCaller(
    content: string,
    options: AiOptions = {},
): Promise<{ success: boolean; excerpt: string | null; error: string | null }> {
    if (content.length < 50) {
        return {
            success: false,
            excerpt: null,
            error: "Content is too short to generate an excerpt. Please write at least 50 characters.",
        }
    }
    try {
        const generator = options.excerptGenerator ?? defaultExcerptGenerator
        const excerpt = await generator(content)
        return { success: true, excerpt, error: null }
    } catch (error) {
        if (error instanceof AiUnavailableError) {
            return {
                success: false,
                excerpt: null,
                error: "AI service is not configured.",
            }
        }
        return {
            success: false,
            excerpt: null,
            error: error instanceof Error ? error.message : "Failed to generate excerpt",
        }
    }
}

export async function listModelsForCaller(
    options: AiOptions = {},
): Promise<{ success: boolean; models: string[]; error: string | null }> {
    if (options.models) {
        return { success: true, models: [...options.models], error: null }
    }
    try {
        const lister = options.modelLister ?? defaultModelLister
        const models = await lister()
        return { success: true, models, error: null }
    } catch (error) {
        if (error instanceof AiUnavailableError) {
            return {
                success: false,
                models: [],
                error: "AI service is not configured.",
            }
        }
        return {
            success: false,
            models: [],
            error: error instanceof Error ? error.message : "Failed to list models",
        }
    }
}

function formatSseEvent(event: ChatEventRow): string {
    const data = JSON.stringify(event.data)
    if (event.eventType === "done") {
        return `id: ${event.id}\nevent: done\ndata: ${data}\n\n`
    }
    return `id: ${event.id}\ndata: ${data}\n\n`
}

export function createChatEventStream(input: {
    databaseUrl: string | undefined
    conversationId: string
    messageId: string
    lastEventId: number
    options: AiOptions
}): ReadableStream<Uint8Array> {
    const runtime = aiRuntimeOptions(input.options)
    const encoder = new TextEncoder()
    let closed = false
    let interval: ReturnType<typeof setInterval> | undefined
    let releaseInvalidation: (() => void) | undefined
    let closeController: (() => void) | undefined

    const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
            closeController = () => {
                if (closed) return
                closed = true
                if (interval) clearInterval(interval)
                try {
                    controller.close()
                } catch {
                    // Already closed by the consumer.
                }
            }
            const enqueue = (text: string) => {
                if (closed) return
                try {
                    controller.enqueue(encoder.encode(text))
                } catch {
                    closed = true
                }
            }
            try {
                interval = setInterval(() => {
                    enqueue(": keep-alive\n\n")
                }, runtime.keepAliveMs)
                releaseInvalidation = onConversationInvalidated(
                    input.conversationId,
                    () => {
                        closeController?.()
                        notifyMessage(input.messageId)
                    },
                )
                if (closed) return
                enqueue("retry: 2000\n\n")
                enqueue(": connected\n\n")
                let lastId = input.lastEventId
                for (;;) {
                    if (closed || isConversationInvalidated(input.conversationId)) break
                    const message = await getChatMessage(input.databaseUrl, input.messageId)
                    const events = await listChatEventsAfter(
                        input.databaseUrl,
                        input.messageId,
                        lastId,
                    )
                    for (const event of events) {
                        if (closed) break
                        enqueue(formatSseEvent(event))
                        lastId = Math.max(lastId, event.id)
                    }
                    if (closed) break
                    if (!message) break
                    const terminal =
                        message.status === "completed" || message.status === "failed"
                    if (terminal && events.length === 0) break
                    if (events.length > 0) continue
                    await waitForMessageSignal(input.messageId, runtime.pollIntervalMs)
                }
                if (!closed) {
                    try {
                        controller.close()
                    } catch {
                        // Already closed by the consumer.
                    }
                }
            } catch (error) {
                console.error(
                    "[api] chat stream failed",
                    error instanceof Error ? error.message : String(error),
                )
                if (!closed) {
                    try {
                        controller.close()
                    } catch {
                        // ignore
                    }
                }
            } finally {
                releaseInvalidation?.()
                if (interval) clearInterval(interval)
            }
        },
        cancel() {
            closed = true
            releaseInvalidation?.()
            notifyMessage(input.messageId)
        },
    })
    return stream
}
