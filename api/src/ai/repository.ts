import { withAiClient } from "./database"
import type { UsageSubjectType } from "./subjects"
import type { SupporterStatus } from "../supporters"

function toIso(value: unknown): string | null {
    if (value === null || value === undefined) return null
    if (value instanceof Date) return value.toISOString()
    const parsed = new Date(String(value))
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}

function toDate(value: unknown): Date | null {
    if (value === null || value === undefined) return null
    if (value instanceof Date) return value
    const parsed = new Date(String(value))
    return Number.isNaN(parsed.getTime()) ? null : parsed
}

function parseJson<T>(value: unknown, fallback: T): T {
    if (value === null || value === undefined) return fallback
    if (typeof value === "string") {
        try {
            return JSON.parse(value) as T
        } catch {
            return fallback
        }
    }
    return value as T
}

export interface ChatConversationRow {
    id: string
    sessionId: string
    userId: string | null
    startedAt: Date | null
    endedAt: Date | null
    updatedAt: Date | null
    title: string | null
    metadata: Record<string, unknown> | null
}

export interface ChatMessageRow {
    id: string
    conversationId: string
    role: string
    content: string | null
    toolCalls: unknown
    toolCallId: string | null
    status: string
    error: string | null
    metadata: Record<string, unknown> | null
    createdAt: Date | null
    updatedAt: Date | null
}

export interface ChatEventRow {
    id: number
    messageId: string
    eventType: string
    data: unknown
    createdAt: Date | null
}

function mapConversation(row: Record<string, unknown>): ChatConversationRow {
    return {
        id: String(row.id),
        sessionId: String(row.session_id),
        userId: row.user_id === null || row.user_id === undefined ? null : String(row.user_id),
        startedAt: toDate(row.started_at),
        endedAt: toDate(row.ended_at),
        updatedAt: toDate(row.updated_at),
        title: row.title === null || row.title === undefined ? null : String(row.title),
        metadata:
            row.metadata === null || row.metadata === undefined
                ? null
                : parseJson<Record<string, unknown>>(row.metadata, {}),
    }
}

function mapMessage(row: Record<string, unknown>): ChatMessageRow {
    return {
        id: String(row.id),
        conversationId: String(row.conversation_id),
        role: String(row.role),
        content: row.content === null || row.content === undefined ? null : String(row.content),
        toolCalls: parseJson<unknown>(row.tool_calls, null),
        toolCallId:
            row.tool_call_id === null || row.tool_call_id === undefined
                ? null
                : String(row.tool_call_id),
        status: String(row.status ?? "completed"),
        error: row.error === null || row.error === undefined ? null : String(row.error),
        metadata:
            row.metadata === null || row.metadata === undefined
                ? null
                : parseJson<Record<string, unknown>>(row.metadata, {}),
        createdAt: toDate(row.created_at),
        updatedAt: toDate(row.updated_at),
    }
}

function mapEvent(row: Record<string, unknown>): ChatEventRow {
    return {
        id: Number(row.id),
        messageId: String(row.message_id),
        eventType: String(row.event_type),
        data: parseJson<unknown>(row.data, row.data),
        createdAt: toDate(row.created_at),
    }
}

export async function createConversation(
    databaseUrl: string | undefined,
    input: {
        sessionId: string
        userId: string | null
        title?: string | null
        metadata?: Record<string, unknown> | null
    },
): Promise<ChatConversationRow> {
    return withAiClient(databaseUrl, async (client) => {
        const result = await client.query(
            `INSERT INTO chat_conversations (session_id, user_id, title, metadata)
             VALUES ($1, $2, $3, $4)
             RETURNING *`,
            [
                input.sessionId,
                input.userId,
                input.title ?? null,
                input.metadata ? JSON.stringify(input.metadata) : null,
            ],
        )
        return mapConversation(result.rows[0])
    })
}

export async function getConversation(
    databaseUrl: string | undefined,
    id: string,
): Promise<ChatConversationRow | null> {
    return withAiClient(databaseUrl, async (client) => {
        const result = await client.query(
            "SELECT * FROM chat_conversations WHERE id = $1 LIMIT 1",
            [id],
        )
        return result.rows[0] ? mapConversation(result.rows[0]) : null
    })
}

export async function deleteConversationById(
    databaseUrl: string | undefined,
    id: string,
): Promise<boolean> {
    return withAiClient(databaseUrl, async (client) => {
        const result = await client.query(
            "DELETE FROM chat_conversations WHERE id = $1 RETURNING id",
            [id],
        )
        return result.rows.length > 0
    })
}

export async function touchConversation(
    databaseUrl: string | undefined,
    id: string,
    patch: { endedAt?: Date | null } = {},
): Promise<void> {
    await withAiClient(databaseUrl, async (client) => {
        await client.query(
            `UPDATE chat_conversations
                SET updated_at = now(),
                    ended_at = COALESCE($2, ended_at)
              WHERE id = $1`,
            [id, patch.endedAt ?? null],
        )
    })
}

export async function listConversationsForUser(
    databaseUrl: string | undefined,
    userId: string,
    limit = 50,
): Promise<Array<ChatConversationRow & { messageCount: number; lastMessageAt: Date | null }>> {
    return withAiClient(databaseUrl, async (client) => {
        const result = await client.query(
            `SELECT c.*,
                    (SELECT count(*)::int FROM chat_messages m WHERE m.conversation_id = c.id) AS message_count,
                    (SELECT max(created_at) FROM chat_messages m WHERE m.conversation_id = c.id) AS last_message_at
               FROM chat_conversations c
              WHERE c.user_id = $1
              ORDER BY COALESCE(c.updated_at, c.started_at) DESC, c.id DESC
              LIMIT $2`,
            [userId, limit],
        )
        return result.rows.map((row) => ({
            ...mapConversation(row),
            messageCount: Number(row.message_count ?? 0),
            lastMessageAt: toDate(row.last_message_at),
        }))
    })
}

export async function insertChatMessage(
    databaseUrl: string | undefined,
    input: {
        conversationId: string
        role: string
        content: string | null
        status?: string
        toolCalls?: unknown
        toolCallId?: string | null
        metadata?: Record<string, unknown> | null
    },
): Promise<ChatMessageRow> {
    return withAiClient(databaseUrl, async (client) => {
        const result = await client.query(
            `INSERT INTO chat_messages
                (conversation_id, role, content, tool_calls, tool_call_id, status, metadata)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             RETURNING *`,
            [
                input.conversationId,
                input.role,
                input.content,
                input.toolCalls === undefined || input.toolCalls === null
                    ? null
                    : JSON.stringify(input.toolCalls),
                input.toolCallId ?? null,
                input.status ?? "completed",
                input.metadata ? JSON.stringify(input.metadata) : null,
            ],
        )
        return mapMessage(result.rows[0])
    })
}

export async function getChatMessage(
    databaseUrl: string | undefined,
    id: string,
): Promise<ChatMessageRow | null> {
    return withAiClient(databaseUrl, async (client) => {
        const result = await client.query(
            "SELECT * FROM chat_messages WHERE id = $1 LIMIT 1",
            [id],
        )
        return result.rows[0] ? mapMessage(result.rows[0]) : null
    })
}

export async function updateChatMessage(
    databaseUrl: string | undefined,
    id: string,
    patch: {
        status?: string
        content?: string | null
        error?: string | null
        metadata?: Record<string, unknown> | null
        toolCalls?: unknown
    },
): Promise<ChatMessageRow | null> {
    return withAiClient(databaseUrl, async (client) => {
        const assignments: string[] = ["updated_at = now()"]
        const values: unknown[] = [id]
        const add = (column: string, value: unknown) => {
            values.push(value)
            assignments.push(`${column} = $${values.length}`)
        }
        if (patch.status !== undefined) add("status", patch.status)
        if (patch.content !== undefined) add("content", patch.content)
        if (patch.error !== undefined) add("error", patch.error)
        if (patch.metadata !== undefined) {
            add("metadata", patch.metadata === null ? null : JSON.stringify(patch.metadata))
        }
        if (patch.toolCalls !== undefined) {
            add(
                "tool_calls",
                patch.toolCalls === null ? null : JSON.stringify(patch.toolCalls),
            )
        }
        const result = await client.query(
            `UPDATE chat_messages SET ${assignments.join(", ")} WHERE id = $1 RETURNING *`,
            values,
        )
        return result.rows[0] ? mapMessage(result.rows[0]) : null
    })
}

export async function listChatMessages(
    databaseUrl: string | undefined,
    conversationId: string,
    options: { since?: Date | null; limit?: number } = {},
): Promise<ChatMessageRow[]> {
    return withAiClient(databaseUrl, async (client) => {
        const values: unknown[] = [conversationId]
        let filter = "conversation_id = $1"
        if (options.since) {
            values.push(options.since)
            filter += ` AND created_at > $${values.length}`
        }
        values.push(options.limit ?? 200)
        const result = await client.query(
            `SELECT * FROM chat_messages
              WHERE ${filter}
              ORDER BY created_at ASC, id ASC
              LIMIT $${values.length}`,
            values,
        )
        return result.rows.map(mapMessage)
    })
}

export async function findMessageCreatedAt(
    databaseUrl: string | undefined,
    conversationId: string,
    messageId: string,
): Promise<Date | null> {
    return withAiClient(databaseUrl, async (client) => {
        const result = await client.query(
            `SELECT created_at FROM chat_messages
              WHERE conversation_id = $1 AND id = $2 LIMIT 1`,
            [conversationId, messageId],
        )
        return result.rows[0] ? toDate(result.rows[0].created_at) : null
    })
}

export async function insertChatEvent(
    databaseUrl: string | undefined,
    input: { messageId: string; eventType: string; data: Record<string, unknown> },
): Promise<ChatEventRow> {
    return withAiClient(databaseUrl, async (client) => {
        const result = await client.query(
            `INSERT INTO chat_message_events (message_id, event_type, data)
             VALUES ($1, $2, $3)
             RETURNING *`,
            [input.messageId, input.eventType, JSON.stringify(input.data)],
        )
        return mapEvent(result.rows[0])
    })
}

export async function listChatEventsAfter(
    databaseUrl: string | undefined,
    messageId: string,
    lastEventId: number,
): Promise<ChatEventRow[]> {
    return withAiClient(databaseUrl, async (client) => {
        const result = await client.query(
            `SELECT * FROM chat_message_events
              WHERE message_id = $1 AND id > $2
              ORDER BY id ASC`,
            [messageId, lastEventId],
        )
        return result.rows.map(mapEvent)
    })
}

/** Card payloads of the conversation's recent `cafes` events, newest first. */
export async function listRecentCafeEvents(
    databaseUrl: string | undefined,
    conversationId: string,
): Promise<unknown[]> {
    return withAiClient(databaseUrl, async (client) => {
        const result = await client.query(
            `SELECT events.data
               FROM chat_message_events events
               JOIN chat_messages messages ON messages.id = events.message_id
              WHERE messages.conversation_id = $1 AND events.event_type = 'cafes'
              ORDER BY events.id DESC
              LIMIT 10`,
            [conversationId],
        )
        return result.rows.map((row) => parseJson<unknown>(row.data, null))
    })
}

export async function insertChatFeedback(
    databaseUrl: string | undefined,
    input: {
        messageId: string
        sessionId: string
        userId: string
        rating: number
        comment: string | null
    },
): Promise<{ id: string; messageId: string; rating: number }> {
    return withAiClient(databaseUrl, async (client) => {
        const result = await client.query(
            `INSERT INTO chat_feedback (message_id, session_id, user_id, rating, comment)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING id, message_id, rating`,
            [input.messageId, input.sessionId, input.userId, input.rating, input.comment],
        )
        const row = result.rows[0]
        return {
            id: String(row.id),
            messageId: String(row.message_id),
            rating: Number(row.rating),
        }
    })
}

export async function getSupporterStatus(
    databaseUrl: string | undefined,
    userId: string,
): Promise<SupporterStatus | null> {
    return withAiClient(databaseUrl, async (client) => {
        const result = await client.query(
            `SELECT is_supporter, supporter_expires_at
               FROM "user"
              WHERE id = $1
              LIMIT 1`,
            [userId],
        )
        const row = result.rows[0]
        if (!row) return null
        return {
            isSupporter:
                row.is_supporter === null || row.is_supporter === undefined
                    ? null
                    : Boolean(row.is_supporter),
            supporterExpiresAt: toDate(row.supporter_expires_at),
        }
    })
}

export interface UsageCounter {
    subjectType: UsageSubjectType
    subjectId: string
    feature: string
    windowStartedAt: Date
    windowEndsAt: Date
    used: number
    limit: number
    updatedAt: Date
}

function mapUsage(row: Record<string, unknown>): UsageCounter {
    return {
        subjectType: String(row.subject_type) as UsageSubjectType,
        subjectId: String(row.subject_id),
        feature: String(row.feature),
        windowStartedAt: toDate(row.window_started_at)!,
        windowEndsAt: toDate(row.window_ends_at)!,
        used: Number(row.used),
        limit: Number(row.limit),
        updatedAt: toDate(row.updated_at)!,
    }
}

export async function getUsageCounter(
    databaseUrl: string | undefined,
    subjectType: UsageSubjectType,
    subjectId: string,
    feature: string,
): Promise<UsageCounter | null> {
    return withAiClient(databaseUrl, async (client) => {
        const result = await client.query(
            `SELECT * FROM chat_usage_counters
              WHERE subject_type = $1::usage_subject_type
                AND subject_id = $2
                AND feature = $3
              LIMIT 1`,
            [subjectType, subjectId, feature],
        )
        return result.rows[0] ? mapUsage(result.rows[0]) : null
    })
}

export async function incrementUsageCounter(
    databaseUrl: string | undefined,
    input: {
        subjectType: UsageSubjectType
        subjectId: string
        feature: string
        limit: number
        windowMs: number
        now: Date
    },
): Promise<UsageCounter> {
    const now = input.now
    const windowEnd = new Date(now.getTime() + input.windowMs)
    return withAiClient(databaseUrl, async (client) => {
        const result = await client.query(
            `INSERT INTO chat_usage_counters
                (subject_type, subject_id, feature, window_started_at, window_ends_at, used, "limit", updated_at)
             VALUES ($1::usage_subject_type, $2, $3, $4, $5, 1, $6, $4)
             ON CONFLICT (subject_type, subject_id, feature) DO UPDATE SET
                used = CASE
                    WHEN chat_usage_counters.window_ends_at <= $4 THEN 1
                    ELSE chat_usage_counters.used + 1
                END,
                window_started_at = CASE
                    WHEN chat_usage_counters.window_ends_at <= $4 THEN $4
                    ELSE chat_usage_counters.window_started_at
                END,
                window_ends_at = CASE
                    WHEN chat_usage_counters.window_ends_at <= $4 THEN $5
                    ELSE chat_usage_counters.window_ends_at
                END,
                "limit" = $6,
                updated_at = $4
             RETURNING *`,
            [
                input.subjectType,
                input.subjectId,
                input.feature,
                now,
                windowEnd,
                input.limit,
            ],
        )
        return mapUsage(result.rows[0])
    })
}

export interface OcrJobRow {
    id: string
    userId: string
    cafeId: string | null
    cafeSlug: string | null
    mediaUploadId: string | null
    status: string
    extractedItems: unknown[]
    items: unknown[]
    duplicates: string[]
    error: string | null
    batchId: string | null
    outcome: string | null
    saved: number
    queued: number
    createdAt: Date
    updatedAt: Date
}

function mapOcrJob(row: Record<string, unknown>): OcrJobRow {
    return {
        id: String(row.id),
        userId: String(row.user_id),
        cafeId:
            row.cafe_id === null || row.cafe_id === undefined ? null : String(row.cafe_id),
        cafeSlug:
            row.cafe_slug === null || row.cafe_slug === undefined ? null : String(row.cafe_slug),
        mediaUploadId:
            row.media_upload_id === null || row.media_upload_id === undefined
                ? null
                : String(row.media_upload_id),
        status: String(row.status),
        extractedItems: parseJson<unknown[]>(row.extracted_items, []),
        items: parseJson<unknown[]>(row.items, []),
        duplicates: parseJson<string[]>(row.duplicates, []),
        error: row.error === null || row.error === undefined ? null : String(row.error),
        batchId: row.batch_id === null || row.batch_id === undefined ? null : String(row.batch_id),
        outcome: row.outcome === null || row.outcome === undefined ? null : String(row.outcome),
        saved: Number(row.saved ?? 0),
        queued: Number(row.queued ?? 0),
        createdAt: toDate(row.created_at)!,
        updatedAt: toDate(row.updated_at)!,
    }
}

export async function createOcrJob(
    databaseUrl: string | undefined,
    input: {
        userId: string
        cafeId: string | null
        cafeSlug: string | null
        mediaUploadId: string | null
    },
): Promise<OcrJobRow> {
    return withAiClient(databaseUrl, async (client) => {
        const result = await client.query(
            `INSERT INTO ai_ocr_jobs (user_id, cafe_id, cafe_slug, media_upload_id, status)
             VALUES ($1, $2, $3, $4, 'pending')
             RETURNING *`,
            [input.userId, input.cafeId, input.cafeSlug, input.mediaUploadId],
        )
        return mapOcrJob(result.rows[0])
    })
}

export async function getOcrJob(
    databaseUrl: string | undefined,
    id: string,
): Promise<OcrJobRow | null> {
    return withAiClient(databaseUrl, async (client) => {
        const result = await client.query("SELECT * FROM ai_ocr_jobs WHERE id = $1 LIMIT 1", [
            id,
        ])
        return result.rows[0] ? mapOcrJob(result.rows[0]) : null
    })
}

export async function updateOcrJob(
    databaseUrl: string | undefined,
    id: string,
    patch: {
        status?: string
        extractedItems?: unknown[]
        items?: unknown[]
        duplicates?: string[]
        error?: string | null
        batchId?: string | null
        outcome?: string | null
        saved?: number
        queued?: number
    },
): Promise<OcrJobRow | null> {
    return withAiClient(databaseUrl, async (client) => {
        const assignments: string[] = ["updated_at = now()"]
        const values: unknown[] = [id]
        const add = (column: string, value: unknown) => {
            values.push(value)
            assignments.push(`${column} = $${values.length}`)
        }
        if (patch.status !== undefined) add("status", patch.status)
        if (patch.extractedItems !== undefined) {
            add("extracted_items", JSON.stringify(patch.extractedItems))
        }
        if (patch.items !== undefined) add("items", JSON.stringify(patch.items))
        if (patch.duplicates !== undefined) {
            add("duplicates", JSON.stringify(patch.duplicates))
        }
        if (patch.error !== undefined) add("error", patch.error)
        if (patch.batchId !== undefined) add("batch_id", patch.batchId)
        if (patch.outcome !== undefined) add("outcome", patch.outcome)
        if (patch.saved !== undefined) add("saved", patch.saved)
        if (patch.queued !== undefined) add("queued", patch.queued)
        const result = await client.query(
            `UPDATE ai_ocr_jobs SET ${assignments.join(", ")} WHERE id = $1 RETURNING *`,
            values,
        )
        return result.rows[0] ? mapOcrJob(result.rows[0]) : null
    })
}

export async function fetchMediaUploadForOcr(
    databaseUrl: string | undefined,
    input: { uploadId?: string | null; objectKey?: string | null },
): Promise<{
    id: string
    userId: string
    purpose: string
    bucket: string
    objectPath: string
    status: string
    actualSize: number | null
    declaredSize: number
} | null> {
    return withAiClient(databaseUrl, async (client) => {
        let result
        if (input.uploadId) {
            result = await client.query(
                `SELECT id, user_id, purpose, bucket, object_path, status, actual_size, declared_size
                   FROM media_uploads WHERE id = $1 LIMIT 1`,
                [input.uploadId],
            )
        } else if (input.objectKey) {
            const trimmed = input.objectKey.trim()
            const slash = trimmed.indexOf("/")
            let bucket: string | null = null
            let objectPath = trimmed
            if (slash > 0) {
                const prefix = trimmed.slice(0, slash)
                if (prefix === "menu-photos" || prefix === "menu_photos") {
                    bucket = "menu-photos"
                    objectPath = trimmed.slice(slash + 1)
                }
            }
            result = await client.query(
                `SELECT id, user_id, purpose, bucket, object_path, status, actual_size, declared_size
                   FROM media_uploads
                  WHERE bucket = COALESCE($1, bucket)
                    AND object_path = $2
                  LIMIT 1`,
                [bucket, objectPath],
            )
        } else {
            return null
        }
        const row = result.rows[0]
        if (!row) return null
        return {
            id: String(row.id),
            userId: String(row.user_id),
            purpose: String(row.purpose),
            bucket: String(row.bucket),
            objectPath: String(row.object_path),
            status: String(row.status),
            actualSize: row.actual_size === null ? null : Number(row.actual_size),
            declaredSize: Number(row.declared_size),
        }
    })
}

export async function listExistingMenuItems(
    databaseUrl: string | undefined,
    cafeId: string,
): Promise<Array<{ name: string; category: string; price: number }>> {
    return withAiClient(databaseUrl, async (client) => {
        const result = await client.query(
            `SELECT name, category, price FROM cafe_menu_items WHERE cafe_id = $1`,
            [cafeId],
        )
        return result.rows.map((row) => ({
            name: String(row.name),
            category: String(row.category),
            price: Number(row.price),
        }))
    })
}

export async function findCafeForOcr(
    databaseUrl: string | undefined,
    input: { cafeId?: string | null; cafeSlug?: string | null },
): Promise<{ id: string; slug: string } | null> {
    return withAiClient(databaseUrl, async (client) => {
        if (input.cafeId) {
            const id = input.cafeId.trim()
            if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
                return null
            }
            const result = await client.query(
                "SELECT id, slug FROM cafes WHERE id = $1 AND is_published = true AND is_active = true LIMIT 1",
                [id],
            )
            return result.rows[0]
                ? { id: String(result.rows[0].id), slug: String(result.rows[0].slug) }
                : null
        }
        if (input.cafeSlug) {
            const result = await client.query(
                "SELECT id, slug FROM cafes WHERE slug = $1 AND is_published = true AND is_active = true LIMIT 1",
                [input.cafeSlug.trim()],
            )
            return result.rows[0]
                ? { id: String(result.rows[0].id), slug: String(result.rows[0].slug) }
                : null
        }
        return null
    })
}
