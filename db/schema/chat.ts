import { pgTable, uuid, text, timestamp, jsonb, integer, bigserial, index } from "drizzle-orm/pg-core"
import { user } from "./auth"

export const chatConversations = pgTable("chat_conversations", {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: text("session_id").notNull(),
    userId: uuid("user_id").references(() => user.id),
    startedAt: timestamp("started_at", { withTimezone: true }).defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    title: text("title"),
    metadata: jsonb("metadata"),
})

export const chatMessages = pgTable("chat_messages", {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
        .notNull()
        .references(() => chatConversations.id, { onDelete: "cascade" }),
    role: text("role").notNull(), // 'user' | 'assistant' | 'tool'
    content: text("content"),
    toolCalls: jsonb("tool_calls"), // array of tool call data
    toolCallId: text("tool_call_id"),
    status: text("status").notNull().default("completed"), // pending | streaming | completed | failed
    error: text("error"),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
})

export const chatFeedback = pgTable("chat_feedback", {
    id: uuid("id").primaryKey().defaultRandom(),
    messageId: uuid("message_id")
        .notNull()
        .references(() => chatMessages.id, { onDelete: "cascade" }),
    sessionId: text("session_id").notNull(),
    userId: uuid("user_id").references(() => user.id),
    rating: integer("rating").notNull(), // 1 = thumbs up, -1 = thumbs down
    comment: text("comment"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
})

/** Ordered, durable log of stream events for one assistant message. */
export const chatMessageEvents = pgTable(
    "chat_message_events",
    {
        id: bigserial("id", { mode: "number" }).primaryKey(),
        messageId: uuid("message_id")
            .notNull()
            .references(() => chatMessages.id, { onDelete: "cascade" }),
        eventType: text("event_type").notNull(),
        data: jsonb("data").notNull(),
        createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    },
    (table) => [
        index("chat_message_events_message_id_id_idx").on(table.messageId, table.id),
    ],
)
