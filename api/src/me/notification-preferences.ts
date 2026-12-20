import { t } from "elysia"
import { ApiError } from "../contract/errors"
import { apiPath } from "../platform"
import type { Viewer } from "../identity"
import {
    listNotificationPreferences,
    saveNotificationPreferences,
} from "./device-repository"
import { failField } from "./validation"
import type { RouteRegistrar } from "./types"

const preferenceSchema = t.Object({
    type: t.String(),
    channel: t.String(),
    enabled: t.Boolean(),
    updated_at: t.String(),
})

const preferencesResponseSchema = t.Object({
    preferences: t.Array(preferenceSchema),
})

const preferenceItemBodySchema = t.Object({
    type: t.String({ minLength: 1, maxLength: 100 }),
    channel: t.Optional(t.String({ minLength: 1, maxLength: 32 })),
    enabled: t.Optional(t.Boolean()),
})

const putPreferencesBodySchema = t.Object({
    preferences: t.Optional(t.Array(preferenceItemBodySchema, { maxItems: 200 })),
    notification_preferences: t.Optional(
        t.Array(preferenceItemBodySchema, { maxItems: 200 }),
    ),
    type: t.Optional(t.String({ minLength: 1, maxLength: 100 })),
    channel: t.Optional(t.String({ minLength: 1, maxLength: 32 })),
    enabled: t.Optional(t.Boolean()),
})

function requireViewer(viewer: Viewer | null): Viewer {
    if (!viewer) throw new ApiError("unauthenticated")
    return viewer
}

function normalizeChannel(raw: unknown): string {
    if (raw === undefined || raw === null) return "push"
    if (typeof raw !== "string" || raw.trim().length === 0) {
        failField("channel", "channel must be a non-empty string.")
    }
    return raw.trim().toLowerCase()
}

function normalizeType(raw: unknown): string {
    if (typeof raw !== "string" || raw.trim().length === 0) {
        failField("type", "A notification type is required.")
    }
    return raw.trim()
}

function parseItems(body: Record<string, unknown>) {
    const raw =
        body.preferences !== undefined
            ? body.preferences
            : body.notification_preferences
    const items: Array<{ type: string; channel: string; enabled: boolean }> = []
    if (raw !== undefined) {
        if (!Array.isArray(raw)) {
            failField("preferences", "preferences must be an array.")
        }
        for (const entry of raw) {
            if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
                failField("preferences", "Each preference must be an object.")
            }
            const record = entry as Record<string, unknown>
            items.push({
                type: normalizeType(record.type),
                channel: normalizeChannel(record.channel),
                enabled:
                    typeof record.enabled === "boolean"
                        ? record.enabled
                        : true,
            })
        }
    }
    if (body.type !== undefined || body.enabled !== undefined) {
        if (body.enabled !== undefined && typeof body.enabled !== "boolean") {
            failField("enabled", "enabled must be a boolean.")
        }
        items.push({
            type: normalizeType(body.type),
            channel: normalizeChannel(body.channel),
            enabled: typeof body.enabled === "boolean" ? body.enabled : true,
        })
    }
    if (items.length === 0) {
        failField(
            "preferences",
            "At least one notification preference is required.",
        )
    }
    return items
}

export function registerNotificationPreferenceRoutes(app: RouteRegistrar) {
    app.get(
        apiPath("/me/notification-preferences"),
        async ({ viewer }: { viewer: Viewer | null }) => {
            const current = requireViewer(viewer)
            return {
                preferences: await listNotificationPreferences(current.id),
            }
        },
        {
            auth: "session",
            response: { 200: preferencesResponseSchema },
            detail: {
                tags: ["me"],
                summary: "Read the caller's notification preferences",
            },
        },
    )

    app.put(
        apiPath("/me/notification-preferences"),
        async ({
            viewer,
            body,
        }: {
            viewer: Viewer | null
            body: unknown
        }) => {
            const current = requireViewer(viewer)
            if (!body || typeof body !== "object" || Array.isArray(body)) {
                failField("body", "A JSON object body is required.")
            }
            const items = parseItems(body as Record<string, unknown>)
            return {
                preferences: await saveNotificationPreferences(
                    current.id,
                    items,
                ),
            }
        },
        {
            auth: "session",
            body: putPreferencesBodySchema,
            response: { 200: preferencesResponseSchema },
            detail: {
                tags: ["me"],
                summary: "Change the caller's notification preferences per type and channel",
            },
        },
    )
}
