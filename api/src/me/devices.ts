import { t } from "elysia"
import { ApiError } from "../contract/errors"
import { apiPath } from "../platform"
import type { Viewer } from "../identity"
import {
    deleteDevice,
    pruneInvalidPushToken,
    registerWidgetPushToken,
    updateDevice,
    upsertDevice,
    type ApnsEnvironment,
    type DevicePatch,
} from "./device-repository"
import { failField } from "./validation"
import type { RouteRegistrar } from "./types"

const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const nullableString = t.Union([t.String(), t.Null()])

const deviceSchema = t.Object({
    id: t.String(),
    user_id: t.String(),
    device_id: t.String(),
    platform: t.String(),
    app_version: nullableString,
    os_version: nullableString,
    locale: nullableString,
    timezone: nullableString,
    apns_token: nullableString,
    token: nullableString,
    apns_env: t.Union([t.Literal("sandbox"), t.Literal("production")]),
    environment: t.Union([t.Literal("sandbox"), t.Literal("production")]),
    bundle_id: t.String(),
    push_enabled: t.Boolean(),
    created_at: t.String(),
    updated_at: t.String(),
    last_seen_at: t.String(),
    invalidated_at: nullableString,
    topics: t.Array(t.String()),
})

const widgetPushTokenSchema = t.Object({
    id: t.String(),
    device_id: t.String(),
    kind: t.String(),
    token: t.String(),
    environment: t.Union([t.Literal("sandbox"), t.Literal("production")]),
    created_at: t.String(),
    updated_at: t.String(),
})

const deleteDeviceResponseSchema = t.Object({
    success: t.Boolean(),
    id: t.String(),
    deleted: t.Boolean(),
})

const postDeviceBodySchema = t.Object({
    device_id: t.Optional(t.String({ minLength: 1, maxLength: 128 })),
    deviceId: t.Optional(t.String({ minLength: 1, maxLength: 128 })),
    token: t.Optional(t.String({ minLength: 1, maxLength: 4096 })),
    apns_token: t.Optional(t.String({ minLength: 1, maxLength: 4096 })),
    push_token: t.Optional(t.String({ minLength: 1, maxLength: 4096 })),
    platform: t.Optional(t.String({ maxLength: 32 })),
    app_version: t.Optional(t.Union([t.String({ maxLength: 64 }), t.Null()])),
    os_version: t.Optional(t.Union([t.String({ maxLength: 64 }), t.Null()])),
    locale: t.Optional(t.Union([t.String({ maxLength: 32 }), t.Null()])),
    timezone: t.Optional(t.Union([t.String({ maxLength: 64 }), t.Null()])),
    tz: t.Optional(t.Union([t.String({ maxLength: 64 }), t.Null()])),
    environment: t.Optional(t.String({ maxLength: 32 })),
    apns_env: t.Optional(t.String({ maxLength: 32 })),
    bundle_id: t.Optional(t.String({ minLength: 1, maxLength: 128 })),
    push_enabled: t.Optional(t.Boolean()),
    topics: t.Optional(t.Array(t.String({ maxLength: 100 }), { maxItems: 100 })),
})

const patchDeviceBodySchema = t.Object({
    platform: t.Optional(t.String({ maxLength: 32 })),
    app_version: t.Optional(t.Union([t.String({ maxLength: 64 }), t.Null()])),
    os_version: t.Optional(t.Union([t.String({ maxLength: 64 }), t.Null()])),
    locale: t.Optional(t.Union([t.String({ maxLength: 32 }), t.Null()])),
    timezone: t.Optional(t.Union([t.String({ maxLength: 64 }), t.Null()])),
    tz: t.Optional(t.Union([t.String({ maxLength: 64 }), t.Null()])),
    token: t.Optional(t.Union([t.String({ maxLength: 4096 }), t.Null()])),
    apns_token: t.Optional(t.Union([t.String({ maxLength: 4096 }), t.Null()])),
    environment: t.Optional(t.String({ maxLength: 32 })),
    apns_env: t.Optional(t.String({ maxLength: 32 })),
    push_enabled: t.Optional(t.Boolean()),
    topics: t.Optional(t.Array(t.String({ maxLength: 100 }), { maxItems: 100 })),
})

const widgetPushBodySchema = t.Object({
    token: t.Optional(t.String({ minLength: 1, maxLength: 4096 })),
    widget_token: t.Optional(t.String({ minLength: 1, maxLength: 4096 })),
    push_token: t.Optional(t.String({ minLength: 1, maxLength: 4096 })),
    kind: t.Optional(t.String({ minLength: 1, maxLength: 64 })),
    environment: t.Optional(t.String({ maxLength: 32 })),
    apns_env: t.Optional(t.String({ maxLength: 32 })),
})

const idParamsSchema = t.Object({ id: t.String({ minLength: 1, maxLength: 64 }) })

function requireViewer(viewer: Viewer | null): Viewer {
    if (!viewer) throw new ApiError("unauthenticated")
    return viewer
}

function parseEnvironment(raw: unknown): ApnsEnvironment | undefined {
    if (raw === undefined || raw === null) return undefined
    const value = String(raw).trim().toLowerCase()
    if (value === "sandbox" || value === "production") return value
    failField("environment", "environment must be sandbox or production.")
}

function parseTopics(raw: unknown): string[] | undefined {
    if (raw === undefined) return undefined
    if (!Array.isArray(raw)) {
        failField("topics", "topics must be an array of strings.")
    }
    const topics: string[] = []
    const seen = new Set<string>()
    for (const entry of raw) {
        if (typeof entry !== "string") {
            failField("topics", "topics must be an array of strings.")
        }
        const topic = entry.trim()
        if (topic.length === 0) {
            failField("topics", "topics must not contain empty entries.")
        }
        if (!seen.has(topic)) {
            seen.add(topic)
            topics.push(topic)
        }
    }
    return topics
}

function nullableTrimmed(raw: unknown): string | null | undefined {
    if (raw === undefined) return undefined
    if (raw === null) return null
    const value = String(raw).trim()
    return value.length === 0 ? null : value
}

function parseDevicePost(body: Record<string, unknown>) {
    const rawDeviceId = body.device_id ?? body.deviceId
    if (typeof rawDeviceId !== "string" || rawDeviceId.trim().length === 0) {
        failField("device_id", "A device_id is required.")
    }
    const deviceId = rawDeviceId.trim()
    const token = body.apns_token ?? body.token ?? body.push_token
    if (typeof token !== "string" || token.trim().length === 0) {
        failField("token", "A push token is required.")
    }
    const platformRaw =
        typeof body.platform === "string" && body.platform.trim().length > 0
            ? body.platform.trim().toLowerCase()
            : "ios"
    const timezone = nullableTrimmed(body.timezone ?? body.tz)
    const environment = parseEnvironment(body.environment ?? body.apns_env)
    const bundleId =
        typeof body.bundle_id === "string" && body.bundle_id.trim().length > 0
            ? body.bundle_id.trim()
            : "ph.grounds.app"
    return {
        deviceId,
        platform: platformRaw,
        appVersion: nullableTrimmed(body.app_version) ?? null,
        osVersion: nullableTrimmed(body.os_version) ?? null,
        locale: nullableTrimmed(body.locale) ?? null,
        timezone: timezone ?? null,
        apnsToken: token.trim(),
        apnsEnv: environment ?? ("production" as const),
        bundleId,
        pushEnabled:
            typeof body.push_enabled === "boolean" ? body.push_enabled : true,
        topics: parseTopics(body.topics),
    }
}

function parseDevicePatch(body: Record<string, unknown>): DevicePatch {
    const patch: DevicePatch = {}
    if (body.platform !== undefined) {
        if (
            typeof body.platform !== "string" ||
            body.platform.trim().length === 0
        ) {
            failField("platform", "platform must be a non-empty string.")
        }
        patch.platform = body.platform.trim().toLowerCase()
    }
    const appVersion = nullableTrimmed(body.app_version)
    if (appVersion !== undefined) patch.appVersion = appVersion
    const osVersion = nullableTrimmed(body.os_version)
    if (osVersion !== undefined) patch.osVersion = osVersion
    const locale = nullableTrimmed(body.locale)
    if (locale !== undefined) patch.locale = locale
    const timezone = nullableTrimmed(body.timezone ?? body.tz)
    if (timezone !== undefined) patch.timezone = timezone
    const token = body.apns_token ?? body.token
    if (token !== undefined) {
        if (token === null) {
            patch.apnsToken = null
        } else if (typeof token === "string" && token.trim().length > 0) {
            patch.apnsToken = token.trim()
        } else {
            failField("token", "token must be a non-empty string or null.")
        }
    }
    const environment = parseEnvironment(body.environment ?? body.apns_env)
    if (environment !== undefined) patch.apnsEnv = environment
    if (body.push_enabled !== undefined) {
        if (typeof body.push_enabled !== "boolean") {
            failField("push_enabled", "push_enabled must be a boolean.")
        }
        patch.pushEnabled = body.push_enabled
    }
    const topics = parseTopics(body.topics)
    if (topics !== undefined) patch.topics = topics
    if (Object.keys(patch).length === 0) {
        failField("body", "At least one editable device field is required.")
    }
    return patch
}

export async function pruneInvalidToken(
    token: string,
    reason?: string,
): Promise<{ devices: number; widget_tokens: number }> {
    if (typeof token !== "string" || token.trim().length === 0) {
        throw new ApiError("validation_failed", {
            message: "A push token is required.",
        })
    }
    return pruneInvalidPushToken(token, reason)
}

export function registerDeviceRoutes(app: RouteRegistrar) {
    app.post(
        apiPath("/me/devices"),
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
            return upsertDevice(
                current.id,
                parseDevicePost(body as Record<string, unknown>),
            )
        },
        {
            auth: "session",
            body: postDeviceBodySchema,
            response: { 200: deviceSchema },
            detail: {
                tags: ["me"],
                summary:
                    "Register or refresh a device and its push token, updating a recycled token in place",
            },
        },
    )

    app.patch(
        apiPath("/me/devices/:id"),
        async ({
            viewer,
            params,
            body,
        }: {
            viewer: Viewer | null
            params: { id: string }
            body: unknown
        }) => {
            const current = requireViewer(viewer)
            if (!UUID_RE.test(params.id)) throw new ApiError("not_found")
            if (!body || typeof body !== "object" || Array.isArray(body)) {
                failField("body", "A JSON object body is required.")
            }
            const device = await updateDevice(
                current.id,
                params.id,
                parseDevicePatch(body as Record<string, unknown>),
            )
            if (!device) throw new ApiError("not_found")
            return device
        },
        {
            auth: "session",
            params: idParamsSchema,
            body: patchDeviceBodySchema,
            response: { 200: deviceSchema },
            detail: {
                tags: ["me"],
                summary: "Update a device's locale, timezone, app version or push setting",
            },
        },
    )

    app.delete(
        apiPath("/me/devices/:id"),
        async ({
            viewer,
            params,
        }: {
            viewer: Viewer | null
            params: { id: string }
        }) => {
            const current = requireViewer(viewer)
            if (!UUID_RE.test(params.id)) throw new ApiError("not_found")
            const deleted = await deleteDevice(current.id, params.id)
            if (!deleted) throw new ApiError("not_found")
            return { success: true, id: params.id, deleted: true }
        },
        {
            auth: "session",
            params: idParamsSchema,
            response: { 200: deleteDeviceResponseSchema },
            detail: {
                tags: ["me"],
                summary: "Delete a device and all of its push tokens",
            },
        },
    )

    app.put(
        apiPath("/me/devices/:id/widget-push"),
        async ({
            viewer,
            params,
            body,
        }: {
            viewer: Viewer | null
            params: { id: string }
            body: unknown
        }) => {
            const current = requireViewer(viewer)
            if (!UUID_RE.test(params.id)) throw new ApiError("not_found")
            const input =
                body && typeof body === "object" && !Array.isArray(body)
                    ? (body as Record<string, unknown>)
                    : {}
            const rawToken =
                input.token ?? input.widget_token ?? input.push_token
            if (typeof rawToken !== "string" || rawToken.trim().length === 0) {
                failField("token", "A widget push token is required.")
            }
            const kind =
                typeof input.kind === "string" && input.kind.trim().length > 0
                    ? input.kind.trim()
                    : "widget"
            const environment =
                parseEnvironment(input.environment ?? input.apns_env) ??
                "production"
            const record = await registerWidgetPushToken(
                current.id,
                params.id,
                {
                    kind,
                    token: rawToken.trim(),
                    environment,
                },
            )
            if (!record) throw new ApiError("not_found")
            return record
        },
        {
            auth: "session",
            params: idParamsSchema,
            body: widgetPushBodySchema,
            response: { 200: widgetPushTokenSchema },
            detail: {
                tags: ["me"],
                summary:
                    "Register a widget push token separately from the notification token",
            },
        },
    )
}
