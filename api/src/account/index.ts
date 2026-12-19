import { t } from "elysia"
import type { AnyElysia } from "elysia"
import { ApiError } from "../contract/errors"
import type { AuthSession } from "../identity"
import { apiPath } from "../platform"
import {
    ACCOUNT_EXPORT_ENTRY_NAME,
    ACCOUNT_EXPORT_FILENAME_PREFIX,
    ACCOUNT_HARD_DELETE_WINDOW_DAYS,
    REAUTH_RECENT_SIGN_IN_MS,
} from "./constants"
import { buildPrivacyInventory } from "./privacy"
import {
    collectAccountExport,
    deleteUserAccount,
    verifyAccountPassword,
} from "./repository"
import { createStoredZip } from "./zip"

export interface DeleteMeInput {
    confirm?: string
    password?: string
    reason?: string
}

export interface ReauthenticationContext {
    request: Request
    session: AuthSession
    userId: string
    body: DeleteMeInput
    databaseUrl?: string
    now: Date
}

export type ReauthenticationVerifier = (
    context: ReauthenticationContext,
) => boolean | Promise<boolean>

export interface AccountOptions {
    databaseUrl?: string
    verifyReauthentication?: ReauthenticationVerifier
    now?: () => Date
    /** Recent Sign-in-with-Apple/password session accepted as step-up proof. */
    sessionFreshMs?: number
}

const deleteMeBodySchema = t.Optional(
    t.Object({
        confirm: t.Optional(t.String({ maxLength: 32 })),
        password: t.Optional(t.String({ minLength: 1, maxLength: 256 })),
        reason: t.Optional(t.String({ maxLength: 500 })),
    }),
)

const deleteMeResponseSchema = t.Object({
    deleted: t.Boolean(),
    account_id: t.String(),
    deleted_at: t.String(),
    hard_delete_at: t.String(),
    hard_delete_within_days: t.Number(),
    sessions_revoked: t.Number(),
    push_tokens_deleted: t.Boolean(),
})

const privacyInventorySchema = t.Object({
    version: t.String(),
    updated_at: t.String(),
    data_collected: t.Array(
        t.Object({
            category: t.String(),
            fields: t.Array(t.String()),
            purpose: t.String(),
            shared_with: t.Array(t.String()),
        }),
    ),
    retention: t.Record(
        t.String(),
        t.Object({
            days: t.Union([t.Number(), t.Null()]),
            description: t.String(),
        }),
    ),
    deletion: t.Object({
        endpoint: t.String(),
        reauthentication_required: t.Boolean(),
        reauthentication_methods: t.Array(t.String()),
        confirmation_required: t.String(),
        hard_delete_within_days: t.Number(),
        hard_delete_description: t.String(),
        sessions_revoked_immediately: t.Boolean(),
        push_tokens_deleted_immediately: t.Boolean(),
        personal_data_anonymised_immediately: t.Boolean(),
        reviews_and_visits_retained_under_tombstone: t.Boolean(),
        export_endpoint: t.String(),
        export_format: t.String(),
    }),
})

function failField(path: string, message: string): never {
    throw new ApiError("validation_failed", {
        details: { issues: [{ path, message }] },
    })
}

function recentSessionProof(
    session: AuthSession,
    now: Date,
    maxAgeMs: number,
): boolean {
    if (!session.createdAt) return false
    const createdAt = new Date(session.createdAt)
    if (Number.isNaN(createdAt.getTime())) return false
    const age = now.getTime() - createdAt.getTime()
    return age >= 0 && age <= maxAgeMs
}

export function registerAccountRoutes(
    app: AnyElysia,
    options: AccountOptions = {},
): void {
    const now = options.now ?? (() => new Date())
    const freshMs = options.sessionFreshMs ?? REAUTH_RECENT_SIGN_IN_MS
    const databaseUrl = options.databaseUrl
    const verify =
        options.verifyReauthentication ??
        (async (context: ReauthenticationContext) => {
            if (context.body.password !== undefined) {
                return verifyAccountPassword(
                    context.databaseUrl,
                    context.userId,
                    context.body.password,
                )
            }
            return recentSessionProof(context.session, context.now, freshMs)
        })

    app.delete(
        apiPath("/me"),
        async ({ request, viewer, authSession, body }) => {
            const session = authSession as AuthSession | null
            if (!viewer || !session) throw new ApiError("unauthenticated")

            const input = (body ?? {}) as DeleteMeInput
            if (input.confirm !== "DELETE") {
                failField("confirm", "confirm must be the string \"DELETE\".")
            }

            const at = now()
            const proven = await verify({
                request,
                session,
                userId: viewer.id,
                body: input,
                databaseUrl,
                now: at,
            })
            if (!proven) {
                throw new ApiError("reauthentication_required", {
                    details: {
                        methods: ["password", "recent_sign_in"],
                    },
                })
            }

            const result = await deleteUserAccount(databaseUrl, viewer.id, {
                now: at,
            })
            if (!result) throw new ApiError("not_found")

            return {
                deleted: true,
                account_id: result.accountId,
                deleted_at: result.deletedAt.toISOString(),
                hard_delete_at: result.hardDeleteAt.toISOString(),
                hard_delete_within_days: ACCOUNT_HARD_DELETE_WINDOW_DAYS,
                sessions_revoked: result.sessionsRevoked,
                push_tokens_deleted: result.pushTokensDeleted,
            }
        },
        {
            auth: "session",
            body: deleteMeBodySchema,
            response: { 200: deleteMeResponseSchema },
            detail: {
                tags: ["me"],
                summary: "Delete and anonymise the caller's account",
            },
        },
    )

    app.get(
        apiPath("/me/export"),
        async ({ viewer, set }) => {
            if (!viewer) throw new ApiError("unauthenticated")
            const data = await collectAccountExport(databaseUrl, viewer.id)
            if (!data) throw new ApiError("not_found")

            const at = now()
            const archive = createStoredZip(
                ACCOUNT_EXPORT_ENTRY_NAME,
                JSON.stringify(data, null, 2),
                at,
            )
            const filename = `${ACCOUNT_EXPORT_FILENAME_PREFIX}-${at
                .toISOString()
                .slice(0, 10)}.zip`

            const headers = new Headers()
            for (const [key, value] of Object.entries(set.headers ?? {})) {
                if (value !== undefined) headers.set(key, String(value))
            }
            headers.set("content-type", "application/zip")
            headers.set(
                "content-disposition",
                `attachment; filename="${filename}"`,
            )
            headers.set("cache-control", "private, no-store")
            const vary = headers.get("vary")
            headers.set("vary", vary ? `${vary}, Authorization` : "Authorization")

            return new Response(archive as unknown as ArrayBuffer, {
                status: 200,
                headers,
            })
        },
        {
            auth: "session",
            response: { 200: t.Any() },
            detail: {
                tags: ["me"],
                summary: "Download the caller's data as a ZIP archive",
            },
        },
    )

    const privacy = () => buildPrivacyInventory()
    const privacyOptions = {
        auth: "public" as const,
        response: { 200: privacyInventorySchema },
        detail: {
            tags: ["platform"],
            summary:
                "What data is collected, how long it is kept and how account deletion works",
        },
    }
    app.get(apiPath("/platform/meta/privacy"), ({ set }) => {
        set.headers["cache-control"] = "public, max-age=3600"
        return privacy()
    }, privacyOptions)
    app.get(apiPath("/meta/privacy"), ({ set }) => {
        set.headers["cache-control"] = "public, max-age=3600"
        return privacy()
    }, privacyOptions)
}
