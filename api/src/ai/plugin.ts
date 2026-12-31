import { Elysia, t } from "elysia"
import type { HeaderBag } from "../contract"
import { ApiError } from "../contract/errors"
import {
    createChatEventStream,
    deleteConversation,
    generateExcerptForCaller,
    getOwnedMessage,
    listConversations,
    listModelsForCaller,
    readConversationMessages,
    readUsage,
    startChatGeneration,
    submitFeedback,
    type AiOptions,
} from "./chat"
import { getOwnedOcrJob, ocrJobView, startOcrJob } from "./ocr"
import { resolveAiCaller } from "./subjects"

const nullableString = t.Union([t.String(), t.Null()])

function recordOf(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {}
    return value as Record<string, unknown>
}

function stringField(record: Record<string, unknown>, ...keys: string[]): string | null {
    for (const key of keys) {
        const value = record[key]
        if (typeof value === "string" && value.trim() !== "") return value.trim()
    }
    return null
}

function requireViewer(context: any) {
    if (!context.viewer) throw new ApiError("unauthenticated")
    return context.viewer
}

function requireCaller(context: any) {
    const caller = resolveAiCaller(context.request, context.viewer, {
        allowAnonymousDevice: false,
    })
    if (!caller) throw new ApiError("unauthenticated")
    return caller
}

const chatMessageBodySchema = t.Optional(t.Object({
    message: t.String({ minLength: 1, maxLength: 2000 }),
    conversation_id: t.Optional(t.String()),
    scope: t.Optional(t.String()),
    context: t.Optional(t.Any()),
    client_context: t.Optional(t.Any()),
    history: t.Optional(
        t.Array(
            t.Object({
                role: t.String(),
                content: t.String(),
            }),
        ),
    ),
}))

const chatMessageStartSchema = t.Object({
    message_id: t.String(),
    id: t.String(),
    conversation_id: t.String(),
    stream: t.String(),
    stream_url: t.String(),
    status: t.String(),
})

const conversationSchema = t.Object({
    id: t.String(),
    session_id: t.String(),
    user_id: nullableString,
    title: nullableString,
    started_at: nullableString,
    ended_at: nullableString,
    updated_at: nullableString,
    message_count: t.Number(),
    last_message_at: nullableString,
})

const conversationListQuerySchema = t.Object({
    limit: t.Optional(t.String()),
})

const conversationListSchema = t.Object({
    conversations: t.Array(conversationSchema),
    data: t.Array(conversationSchema),
})

const conversationDeleteSchema = t.Object({
    success: t.Boolean(),
    id: t.String(),
    conversation_id: t.String(),
    deleted: t.Boolean(),
    already_deleted: t.Boolean(),
})

const chatMessageSchema = t.Object({
    id: t.String(),
    conversation_id: t.String(),
    role: t.String(),
    content: nullableString,
    status: t.String(),
    error: nullableString,
    tool_calls: t.Any(),
    created_at: nullableString,
    updated_at: nullableString,
})

const chatMessagesQuerySchema = t.Object({
    conversation_id: t.Optional(t.String()),
    since: t.Optional(t.String()),
})

const chatMessagesListSchema = t.Object({
    conversation_id: t.String(),
    messages: t.Array(chatMessageSchema),
    data: t.Array(chatMessageSchema),
})

const feedbackBodySchema = t.Optional(t.Object({
    message_id: t.Optional(t.String()),
    messageId: t.Optional(t.String()),
    rating: t.Union([t.Literal(1), t.Literal(-1)]),
    comment: t.Optional(t.String({ maxLength: 2000 })),
}))

const feedbackResponseSchema = t.Object({
    success: t.Boolean(),
    feedback_id: t.String(),
    message_id: t.String(),
    rating: t.Number(),
})

const usageQuerySchema = t.Object({
    feature: t.Optional(t.String()),
})

const usageResponseSchema = t.Object({
    limit: t.Number({
        description: "200 for an active Supporter, otherwise 30.",
    }),
    used: t.Number(),
    remaining: t.Number(),
    window: t.String(),
    window_started_at: nullableString,
    resets_at: t.String(),
    reset_at: t.String(),
    scope: t.String(),
    feature: t.String(),
    on_device: t.Object({
        unlimited: t.Boolean(),
        consults_quota: t.Boolean(),
    }),
})

const ocrJobBodySchema = t.Optional(t.Object({
    cafe_id: t.Optional(t.String()),
    cafeId: t.Optional(t.String()),
    cafe_slug: t.Optional(t.String()),
    cafeSlug: t.Optional(t.String()),
    slug: t.Optional(t.String()),
    upload_id: t.Optional(t.String()),
    uploadId: t.Optional(t.String()),
    media_upload_id: t.Optional(t.String()),
    object_key: t.Optional(t.String()),
    objectKey: t.Optional(t.String()),
    key: t.Optional(t.String()),
    image_base64: t.Optional(t.String()),
    imageBase64: t.Optional(t.String()),
    image: t.Optional(t.String()),
}))

const ocrJobStartSchema = t.Object({
    job_id: t.String(),
    id: t.String(),
    status: t.String(),
    cafe_id: nullableString,
    cafe_slug: nullableString,
})

const ocrJobSchema = t.Object({
    id: t.String(),
    job_id: t.String(),
    status: t.String(),
    cafe_id: nullableString,
    cafe_slug: nullableString,
    upload_id: nullableString,
    items: t.Array(t.Any()),
    deduplicated: t.Array(t.Any()),
    extracted_items: t.Array(t.Any()),
    duplicates: t.Array(t.String()),
    error: nullableString,
    batch_id: nullableString,
    outcome: nullableString,
    saved: t.Number(),
    queued: t.Number(),
    created_at: t.String(),
    updated_at: t.String(),
})

const excerptBodySchema = t.Optional(t.Object({
    content: t.Optional(t.String({ maxLength: 100000 })),
    text: t.Optional(t.String({ maxLength: 100000 })),
}))

const excerptResponseSchema = t.Object({
    success: t.Boolean(),
    excerpt: nullableString,
    error: nullableString,
})

const modelsResponseSchema = t.Object({
    success: t.Boolean(),
    models: t.Array(t.String()),
    error: nullableString,
})

function parseLimit(raw: unknown, fallback = 50): number {
    if (typeof raw !== "string" || raw.trim() === "") return fallback
    const parsed = Number(raw)
    if (!Number.isFinite(parsed) || parsed < 1) return fallback
    return Math.min(Math.floor(parsed), 100)
}

function parseLastEventId(request: Request): number {
    const header = request.headers.get("last-event-id")
    const queryValue = new URL(request.url).searchParams.get("last_event_id")
    const raw = header ?? queryValue ?? "0"
    const parsed = Number.parseInt(raw.trim(), 10)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

function mergeHeaders(
    base: HeaderBag | undefined,
    additions: Record<string, string>,
): Headers {
    const headers = new Headers()
    for (const [key, value] of Object.entries(base ?? {})) {
        if (value !== undefined) headers.set(key, String(value))
    }
    for (const [key, value] of Object.entries(additions)) headers.set(key, value)
    const vary = headers.get("vary")
    headers.set(
        "vary",
        vary ? `${vary}, Authorization, X-Device-Id` : "Authorization, X-Device-Id",
    )
    return headers
}

export function aiPlugin(options: AiOptions = {}) {
    const databaseUrl = options.databaseUrl

    return new Elysia({ name: "grounds-ai" })
        .post(
            "/v1/ai/chat/messages",
            async (context: any) => {
                const caller = requireCaller(context)
                const body = recordOf(context.body)
                const message = stringField(body, "message")
                if (!message) {
                    throw new ApiError("validation_failed", {
                        details: {
                            issues: [{ path: "message", message: "message is required." }],
                        },
                    })
                }
                const result = await startChatGeneration(
                    databaseUrl,
                    caller,
                    {
                        message,
                        conversationId: stringField(body, "conversation_id", "conversationId"),
                        scope: stringField(body, "scope") ?? context.request.headers.get("x-chat-scope"),
                        context: body.context,
                        clientContext: body.client_context ?? body.clientContext,
                    },
                    options,
                )
                context.set.status = 202
                const streamPath = `/v1/ai/chat/stream/${result.messageId}`
                return {
                    message_id: result.messageId,
                    id: result.messageId,
                    conversation_id: result.conversationId,
                    stream: streamPath,
                    stream_url: streamPath,
                    status: result.message.status,
                }
            },
            {
                body: chatMessageBodySchema,
                response: { 202: chatMessageStartSchema },
                auth: "session_or_device",
                detail: {
                    tags: ["ai"],
                    summary: "Queue a durable chat message and start detached generation",
                },
            } as any,
        )
        .get(
            "/v1/ai/chat/stream/:id",
            async (context: any) => {
                const caller = requireCaller(context)
                const messageId = String(context.params?.id ?? "")
                const { message, conversation } = await getOwnedMessage(
                    databaseUrl,
                    caller,
                    messageId,
                )
                if (message.role !== "assistant") throw new ApiError("not_found")
                const stream = createChatEventStream({
                    databaseUrl,
                    conversationId: conversation.id,
                    messageId,
                    lastEventId: parseLastEventId(context.request),
                    options,
                })
                const headers = mergeHeaders(context.set.headers, {
                    "content-type": "text/event-stream",
                    "cache-control": "no-cache, no-store, no-transform",
                    "x-accel-buffering": "no",
                    "content-encoding": "identity",
                    connection: "keep-alive",
                })
                return new Response(stream as unknown as any, {
                    status: 200,
                    headers,
                })
            },
            {
                params: t.Object({ id: t.String() }),
                response: { 200: t.Any() },
                auth: "session_or_device",
                detail: {
                    tags: ["ai"],
                    summary: "Server-sent event view over the durable chat log",
                    description:
                        "Durable SSE log of one assistant chat message; reconnect with Last-Event-ID. Each data frame is JSON with a `type`: `progress`, `tool` (`toolName`, `params`, optional `error`), `cafes` (`cafes`, optional `cardContext`), `menuItems` (`menuItems`), `events` (`events`), `posts` (`posts`), `crawlDraft` (`crawlDraft`), `delta` (`delta`), `complete` (`message`), `remaining` (`remaining`), `done` (`message_id`, `remaining`, `usage`; also sent as SSE `event: done`) and `error` (`error`). Clients must ignore unknown frame types. Card events are additive and emitted before `complete`: `cafes` cards carry `{ id, slug, title, coverImageUrl, city, province, region, rating, reviewCount, lat, lng, price, filters, flags, custom? }` (`id` is the cafe UUID); `menuItems` cards carry `{ id, name, category, price, description, imageUrl, isSignature, cafe: { id, slug, name, city }, url }`; `events` cards carry `{ id, title, description, imageUrl, startDate, endDate, locationName, city, province, cafeSlug, cafeName, ticketLink, url }`; `posts` cards carry `{ id, slug, title, excerpt, coverImageUrl, category, publishedAt, url }`. Every tool lookup that returns cafes can produce `cafes` cards, and menu item, event and post lookups produce their card arrays. A crawl request referring to the conversation's last cafe list (such as \"make a crawl from those\") emits `crawlDraft` and `complete` from that list without new lookups. Existing HTTP response bodies are unchanged.",
                },
            } as any,
        )
        .get(
            "/v1/ai/chat/conversations",
            async (context: any) => {
                const viewer = requireViewer(context)
                const query = recordOf(context.query)
                const limit = parseLimit(query.limit)
                const conversations = await listConversations(databaseUrl, viewer.id, limit)
                context.set.headers["cache-control"] = "private, no-store"
                return { conversations, data: conversations }
            },
            {
                query: conversationListQuerySchema,
                response: { 200: conversationListSchema },
                auth: "session",
                detail: {
                    tags: ["ai"],
                    summary: "List the caller's chat conversations",
                },
            } as any,
        )
        .delete(
            "/v1/ai/chat/conversations/:id",
            async (context: any) => {
                const caller = requireCaller(context)
                const conversationId = String(context.params?.id ?? "")
                const result = await deleteConversation(databaseUrl, caller, conversationId)
                context.set.headers["cache-control"] = "private, no-store"
                return result
            },
            {
                params: t.Object({ id: t.String() }),
                response: { 200: conversationDeleteSchema },
                auth: "session_or_device",
                detail: {
                    tags: ["ai"],
                    summary: "Delete one of the caller's chat conversations",
                    description:
                        "Deletes a conversation and its messages and stream events for its owner — the signed-in session owner or the conversation's owning device. Owner-scoped: any other session or non-owning device is refused with 404 and the conversation is untouched. Idempotent: replaying the delete, or deleting an already-gone conversation, returns success with already_deleted=true rather than erroring. Also invalidates the conversation's active streams and in-flight generation so late events or completions cannot recreate or append to it. Deletes only the named conversation; no other conversations are touched.",
                },
            } as any,
        )
        .get(
            "/v1/ai/chat/messages",
            async (context: any) => {
                const viewer = requireViewer(context)
                const query = recordOf(context.query)
                const conversationId = stringField(query, "conversation_id", "conversationId")
                if (!conversationId) {
                    throw new ApiError("validation_failed", {
                        details: {
                            issues: [
                                {
                                    path: "conversation_id",
                                    message: "conversation_id is required.",
                                },
                            ],
                        },
                    })
                }
                const messages = await readConversationMessages(
                    databaseUrl,
                    {
                        subjectType: "user",
                        subjectId: viewer.id,
                        key: `user:${viewer.id}`,
                        userId: viewer.id,
                    },
                    conversationId,
                    stringField(query, "since"),
                )
                context.set.headers["cache-control"] = "private, no-store"
                return { conversation_id: conversationId, messages, data: messages }
            },
            {
                query: chatMessagesQuerySchema,
                response: { 200: chatMessagesListSchema },
                auth: "session",
                detail: {
                    tags: ["ai"],
                    summary: "Catch up on chat messages after backgrounding",
                },
            } as any,
        )
        .post(
            "/v1/ai/chat/feedback",
            async (context: any) => {
                const viewer = requireViewer(context)
                const body = recordOf(context.body)
                const messageId = stringField(body, "message_id", "messageId")
                if (!messageId) {
                    throw new ApiError("validation_failed", {
                        details: {
                            issues: [{ path: "message_id", message: "message_id is required." }],
                        },
                    })
                }
                const rating = Number(body.rating)
                const result = await submitFeedback(
                    databaseUrl,
                    {
                        subjectType: "user",
                        subjectId: viewer.id,
                        key: `user:${viewer.id}`,
                        userId: viewer.id,
                    },
                    {
                        messageId,
                        rating,
                        comment:
                            typeof body.comment === "string" ? body.comment : null,
                    },
                )
                context.set.status = 201
                return result
            },
            {
                body: feedbackBodySchema,
                response: { 201: feedbackResponseSchema },
                auth: "session",
                detail: {
                    tags: ["ai"],
                    summary: "Rate an AI answer",
                },
            } as any,
        )
        .get(
            "/v1/ai/chat/usage",
            async (context: any) => {
                const caller = requireCaller(context)
                const query = recordOf(context.query)
                const feature = stringField(query, "feature") ?? "chat"
                const usage = await readUsage(databaseUrl, caller, options, feature)
                context.set.headers["cache-control"] = "private, no-store"
                return usage
            },
            {
                query: usageQuerySchema,
                response: { 200: usageResponseSchema },
                auth: "session_or_device",
                detail: {
                    tags: ["ai"],
                    summary: "Read the server chat allowance (on-device chat is unlimited)",
                    description:
                        "Reports 200 Server chat messages per rolling 7 days for an active Supporter (the stored Supporter flag is true and the end date is empty or still ahead) and 30 for everyone else, including signed-out callers. The limit is judged at each message and a saved counter limit never overrides it.",
                },
            } as any,
        )
        .post(
            "/v1/ai/ocr/jobs",
            async (context: any) => {
                const viewer = requireViewer(context)
                const job = await startOcrJob(
                    databaseUrl,
                    viewer.id,
                    context.body,
                    options,
                )
                context.set.status = 202
                return {
                    job_id: job.id,
                    id: job.id,
                    status: job.status,
                    cafe_id: job.cafeId,
                    cafe_slug: job.cafeSlug,
                }
            },
            {
                body: ocrJobBodySchema,
                response: { 202: ocrJobStartSchema },
                auth: "session",
                detail: {
                    tags: ["ai"],
                    summary: "Start a menu OCR job from an uploaded object",
                },
            } as any,
        )
        .get(
            "/v1/ai/ocr/jobs/:id",
            async (context: any) => {
                const viewer = requireViewer(context)
                const job = await getOwnedOcrJob(
                    databaseUrl,
                    viewer.id,
                    String(context.params?.id ?? ""),
                )
                context.set.headers["cache-control"] = "private, no-store"
                return ocrJobView(job)
            },
            {
                params: t.Object({ id: t.String() }),
                response: { 200: ocrJobSchema },
                auth: "session",
                detail: {
                    tags: ["ai"],
                    summary: "Read an OCR job's status and extracted items",
                },
            } as any,
        )
        .post(
            "/v1/ai/excerpt",
            async (context: any) => {
                requireViewer(context)
                const body = recordOf(context.body)
                const content = stringField(body, "content", "text")
                if (!content) {
                    throw new ApiError("validation_failed", {
                        details: {
                            issues: [{ path: "content", message: "content is required." }],
                        },
                    })
                }
                return generateExcerptForCaller(content, options)
            },
            {
                body: excerptBodySchema,
                response: { 200: excerptResponseSchema },
                auth: "session",
                detail: {
                    tags: ["ai"],
                    summary: "Generate a blog excerpt from draft content",
                },
            } as any,
        )
        .get(
            "/v1/ai/models",
            async (context: any) => {
                requireViewer(context)
                context.set.headers["cache-control"] = "private, no-store"
                return listModelsForCaller(options)
            },
            {
                response: { 200: modelsResponseSchema },
                auth: "session",
                detail: {
                    tags: ["ai"],
                    summary: "List configured AI models",
                },
            } as any,
        )
}
