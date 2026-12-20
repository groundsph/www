import { sql } from "drizzle-orm"
import {
    check,
    index,
    integer,
    jsonb,
    pgTable,
    primaryKey,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from "drizzle-orm/pg-core"
import { user } from "./auth"
import { cafes, cafeVisits } from "./tables"

/**
 * One presence judgement submitted for a cafe. The client sends the verdict
 * and the evidence it was derived from; the server stores both verbatim rather
 * than recomputing a prompt from raw samples. The optional App Attest block is
 * stored alongside so enforcement can be switched on without an app release.
 */
export const presenceSessions = pgTable(
    "presence_sessions",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        userId: uuid("user_id")
            .notNull()
            .references(() => user.id, { onDelete: "cascade" }),
        cafeId: uuid("cafe_id")
            .notNull()
            .references(() => cafes.id, { onDelete: "cascade" }),
        verdict: text("verdict").notNull(),
        evidence: jsonb("evidence").notNull(),
        attestation: jsonb("attestation"),
        source: text("source").notNull().default("client"),
        createdAt: timestamp("created_at", { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        check(
            "presence_sessions_verdict_check",
            sql`${table.verdict} IN ('present', 'not_present')`,
        ),
        check(
            "presence_sessions_source_check",
            sql`${table.source} IN ('client', 'server')`,
        ),
        index("presence_sessions_user_id_created_at_idx").on(
            table.userId,
            table.createdAt,
        ),
        index("presence_sessions_cafe_id_created_at_idx").on(
            table.cafeId,
            table.createdAt,
        ),
    ],
)

/**
 * A short-lived, single-use Visit token issued by a presence submission. Only
 * the SHA-256 hash is stored; the raw token is returned once and binds one
 * person to one cafe until it is consumed or expires.
 */
export const visitTokens = pgTable(
    "visit_tokens",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        tokenHash: text("token_hash").notNull(),
        userId: uuid("user_id")
            .notNull()
            .references(() => user.id, { onDelete: "cascade" }),
        cafeId: uuid("cafe_id")
            .notNull()
            .references(() => cafes.id, { onDelete: "cascade" }),
        presenceSessionId: uuid("presence_session_id")
            .notNull()
            .references(() => presenceSessions.id, { onDelete: "cascade" }),
        expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
        usedAt: timestamp("used_at", { withTimezone: true }),
        usedVisitId: uuid("used_visit_id").references(() => cafeVisits.id, {
            onDelete: "set null",
        }),
        createdAt: timestamp("created_at", { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex("visit_tokens_token_hash_unique").on(table.tokenHash),
        uniqueIndex("visit_tokens_presence_session_id_unique").on(
            table.presenceSessionId,
        ),
        index("visit_tokens_user_id_expires_at_idx").on(
            table.userId,
            table.expiresAt,
        ),
        index("visit_tokens_cafe_id_idx").on(table.cafeId),
    ],
)

/**
 * Stored responses for idempotent Visit recording. A retry with the same key
 * replays the original response and does not insert a second row.
 */
export const visitIdempotencyKeys = pgTable(
    "visit_idempotency_keys",
    {
        userId: uuid("user_id")
            .notNull()
            .references(() => user.id, { onDelete: "cascade" }),
        operation: text("operation").notNull().default("record_visit"),
        idempotencyKey: text("idempotency_key").notNull(),
        responseStatus: integer("response_status").notNull().default(201),
        responseBody: jsonb("response_body").notNull(),
        createdAt: timestamp("created_at", { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        primaryKey({
            name: "visit_idempotency_keys_pkey",
            columns: [table.userId, table.operation, table.idempotencyKey],
        }),
        index("visit_idempotency_keys_created_at_idx").on(table.createdAt),
    ],
)
