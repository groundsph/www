import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { reachableDatabaseUrl } from "../../__tests__/support"

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

const databaseUrl = await reachableDatabaseUrl()
if (databaseUrl) process.env.DATABASE_URL = databaseUrl
const { createApp } = await import("../../app")
const {
    buildPushPayload,
    collapseIdentifierFor,
    deliverPushNotification,
    isNotificationEnabled,
    pruneInvalidToken,
} = await import("../index")

const ORIGIN = "https://grounds.ph"

type ErrorEnvelope = {
    error: { code: string; message: string; details: Record<string, unknown> }
    request_id: string
    server_time: string
}

interface DeviceBody {
    id: string
    device_id: string
    apns_token: string | null
    token?: string
    push_enabled: boolean
    app_version: string | null
    locale: string | null
    timezone: string | null
    environment: string
    topics: string[]
}

const createdUsers: string[] = []
let client: Client | null = null

async function db(): Promise<Client> {
    if (!client) {
        client = new Client({ connectionString: databaseUrl! })
        await client.connect()
    }
    return client
}

async function createUser(): Promise<{ id: string; username: string }> {
    const id = randomUUID()
    const username = `t63_${id.replace(/-/g, "").slice(0, 12)}`
    const database = await db()
    await database.query(
        `INSERT INTO "user"
            (id, name, email, username, role, is_private, profile_completed)
         VALUES ($1, $2, $3, $4, 'user', false, true)`,
        [id, `Ticket 63 ${id.slice(0, 8)}`, `${username}@example.test`, username],
    )
    createdUsers.push(id)
    return { id, username }
}

function makeApp() {
    return createApp({
        allowedOrigins: [ORIGIN],
        identity: {
            resolveSession: async (request: Request) => {
                const userId = request.headers.get("x-test-user")
                if (!userId) return null
                return {
                    id: `session-${userId}`,
                    userId,
                    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                    user: {
                        id: userId,
                        email: `${userId}@example.test`,
                        name: "Test User",
                        image: null,
                    },
                }
            },
        },
    })
}

async function request(
    method: string,
    path: string,
    userId?: string,
    body?: unknown,
): Promise<Response> {
    const app = makeApp()
    const headers: Record<string, string> = {}
    if (userId) headers["x-test-user"] = userId
    if (body !== undefined) headers["content-type"] = "application/json"
    return app.handle(
        new Request(`http://localhost${path}`, {
            method,
            headers,
            body: body === undefined ? undefined : JSON.stringify(body),
        }),
    )
}

async function registerDevice(
    userId: string,
    overrides: Record<string, unknown> = {},
): Promise<DeviceBody> {
    const response = await request("POST", "/v1/me/devices", userId, {
        device_id: `device-${randomUUID()}`,
        token: `apns-${randomUUID()}`,
        platform: "ios",
        app_version: "1.0.0",
        os_version: "26.0",
        locale: "en-PH",
        timezone: "Asia/Manila",
        environment: "sandbox",
        ...overrides,
    })
    expect(response.status).toBe(200)
    return (await response.json()) as DeviceBody
}

beforeEach(() => {
    createdUsers.length = 0
})

afterEach(async () => {
    if (!databaseUrl) return
    const database = await db()
    if (createdUsers.length > 0) {
        await database.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [
            createdUsers,
        ])
    }
})

describe("devices and push", () => {
    test.skipIf(databaseUrl === null)(
        "requires a session for every device and preference endpoint",
        async () => {
            const anonymousPost = await request("POST", "/v1/me/devices", undefined, {
                device_id: "d1",
                token: "t1",
            })
            expect(anonymousPost.status).toBe(401)
            expect(
                ((await anonymousPost.json()) as ErrorEnvelope).error.code,
            ).toBe("unauthenticated")

            const anonymousPrefs = await request(
                "GET",
                "/v1/me/notification-preferences",
            )
            expect(anonymousPrefs.status).toBe(401)
            const anonymousPut = await request(
                "PUT",
                "/v1/me/notification-preferences",
                undefined,
                { type: "review_reply", enabled: false },
            )
            expect(anonymousPut.status).toBe(401)
            const missingId = randomUUID()
            expect(
                (
                    await request("PATCH", `/v1/me/devices/${missingId}`, undefined, {
                        locale: "en-PH",
                    })
                ).status,
            ).toBe(401)
            expect(
                (await request("DELETE", `/v1/me/devices/${missingId}`)).status,
            ).toBe(401)
            expect(
                (
                    await request(
                        "PUT",
                        `/v1/me/devices/${missingId}/widget-push`,
                        undefined,
                        { token: "w1" },
                    )
                ).status,
            ).toBe(401)
        },
    )

    test.skipIf(databaseUrl === null)(
        "registering the same device with a new token updates the record rather than creating a second",
        async () => {
            const user = await createUser()
            const device = await registerDevice(user.id, {
                device_id: "same-installation",
                token: "token-first",
            })
            const updated = await registerDevice(user.id, {
                device_id: "same-installation",
                token: "token-second",
                app_version: "1.1.0",
            })
            expect(updated.id).toBe(device.id)
            expect(updated.apns_token).toBe("token-second")
            expect(updated.app_version).toBe("1.1.0")

            const database = await db()
            const rows = await database.query<{ id: string; apns_token: string }>(
                "SELECT id, apns_token FROM devices WHERE user_id = $1",
                [user.id],
            )
            expect(rows.rows).toHaveLength(1)
            expect(rows.rows[0]?.apns_token).toBe("token-second")

            const oldToken = await database.query(
                "SELECT id FROM devices WHERE apns_token = $1",
                ["token-first"],
            )
            expect(oldToken.rowCount).toBe(0)
        },
    )

    test.skipIf(databaseUrl === null)(
        "a widget push token is registered separately from the notification token",
        async () => {
            const user = await createUser()
            const device = await registerDevice(user.id, { token: "alert-token" })
            const first = await request(
                "PUT",
                `/v1/me/devices/${device.id}/widget-push`,
                user.id,
                { token: "widget-token-1", kind: "home" },
            )
            expect(first.status).toBe(200)
            const firstBody = (await first.json()) as {
                id: string
                device_id: string
                kind: string
                token: string
            }
            expect(firstBody.token).toBe("widget-token-1")
            expect(firstBody.kind).toBe("home")

            const second = await request(
                "PUT",
                `/v1/me/devices/${device.id}/widget-push`,
                user.id,
                { token: "widget-token-2", kind: "home" },
            )
            expect(second.status).toBe(200)
            const secondBody = (await second.json()) as { id: string; token: string }
            expect(secondBody.id).toBe(firstBody.id)
            expect(secondBody.token).toBe("widget-token-2")

            const database = await db()
            const deviceRow = await database.query<{ apns_token: string }>(
                "SELECT apns_token FROM devices WHERE id = $1",
                [device.id],
            )
            expect(deviceRow.rows[0]?.apns_token).toBe("alert-token")
            const widgets = await database.query<{ token: string }>(
                "SELECT token FROM widget_push_tokens WHERE device_id = $1",
                [device.id],
            )
            expect(widgets.rows.map((row) => row.token)).toEqual([
                "widget-token-2",
            ])

            const patch = await request(
                "PATCH",
                `/v1/me/devices/${device.id}`,
                user.id,
                {
                    locale: "fil-PH",
                    timezone: "Asia/Manila",
                    push_enabled: false,
                },
            )
            expect(patch.status).toBe(200)
            const patched = (await patch.json()) as DeviceBody
            expect(patched.locale).toBe("fil-PH")
            expect(patched.push_enabled).toBe(false)
        },
    )

    test.skipIf(databaseUrl === null)(
        "deleting a device removes its tokens and topics",
        async () => {
            const user = await createUser()
            const device = await registerDevice(user.id, {
                token: "delete-alert",
                topics: ["review_reply", "blog_new"],
            })
            const widget = await request(
                "PUT",
                `/v1/me/devices/${device.id}/widget-push`,
                user.id,
                { token: "delete-widget" },
            )
            expect(widget.status).toBe(200)

            const deleted = await request(
                "DELETE",
                `/v1/me/devices/${device.id}`,
                user.id,
            )
            expect(deleted.status).toBe(200)
            expect(await deleted.json()).toEqual({
                success: true,
                id: device.id,
                deleted: true,
            })

            const database = await db()
            const devices = await database.query(
                "SELECT id FROM devices WHERE user_id = $1",
                [user.id],
            )
            expect(devices.rowCount).toBe(0)
            const tokens = await database.query(
                "SELECT id FROM widget_push_tokens WHERE device_id = $1",
                [device.id],
            )
            expect(tokens.rowCount).toBe(0)
            const topics = await database.query(
                "SELECT topic FROM device_topics WHERE device_id = $1",
                [device.id],
            )
            expect(topics.rowCount).toBe(0)

            const again = await request(
                "DELETE",
                `/v1/me/devices/${device.id}`,
                user.id,
            )
            expect(again.status).toBe(404)
        },
    )

    test.skipIf(databaseUrl === null)(
        "a person reads and changes notification preferences, and a disabled type is not sent",
        async () => {
            const user = await createUser()
            const device = await registerDevice(user.id, {
                token: "pref-alert-token",
                environment: "production",
            })

            const empty = await request(
                "GET",
                "/v1/me/notification-preferences",
                user.id,
            )
            expect(empty.status).toBe(200)
            expect(await empty.json()).toEqual({ preferences: [] })

            const disabled = await request(
                "PUT",
                "/v1/me/notification-preferences",
                user.id,
                {
                    preferences: [
                        { type: "review_reply", channel: "push", enabled: false },
                        { type: "blog_new", channel: "push", enabled: true },
                    ],
                },
            )
            expect(disabled.status).toBe(200)
            const disabledBody = (await disabled.json()) as {
                preferences: Array<{
                    type: string
                    channel: string
                    enabled: boolean
                }>
            }
            expect(disabledBody.preferences).toHaveLength(2)
            expect(
                disabledBody.preferences.find(
                    (item) => item.type === "review_reply",
                )?.enabled,
            ).toBe(false)

            const read = await request(
                "GET",
                "/v1/me/notification-preferences",
                user.id,
            )
            expect(read.status).toBe(200)
            const readBody = (await read.json()) as {
                preferences: Array<{
                    type: string
                    channel: string
                    enabled: boolean
                }>
            }
            expect(readBody.preferences.map((item) => item.type)).toEqual([
                "blog_new",
                "review_reply",
            ])
            expect(
                await isNotificationEnabled(user.id, "review_reply", "push"),
            ).toBe(false)
            expect(await isNotificationEnabled(user.id, "blog_new", "push")).toBe(
                true,
            )

            const sent: Array<{ token: string; payload: unknown; headers: Record<string, string> }> = []
            const transport = (message: {
                token: string
                payload: unknown
                headers: Record<string, string>
            }) => {
                sent.push(message)
                return { ok: true }
            }
            const notification = {
                type: "review_reply",
                title: "New reply",
                body: "Someone replied to your review",
                deep_link: {
                    type: "cafe",
                    slug: "sample-cafe",
                    params: { tab: "reviews" },
                },
            }

            const skipped = await deliverPushNotification({
                userId: user.id,
                notification,
                transport,
            })
            expect(skipped.sent).toBe(0)
            expect(skipped.skipped_reason).toBe("preference_disabled")
            expect(sent).toHaveLength(0)

            const enabled = await request(
                "PUT",
                "/v1/me/notification-preferences",
                user.id,
                { type: "review_reply", channel: "push", enabled: true },
            )
            expect(enabled.status).toBe(200)

            const delivered = await deliverPushNotification({
                userId: user.id,
                notification,
                transport,
            })
            expect(delivered.sent).toBe(1)
            expect(delivered.skipped_reason).toBeNull()
            expect(sent).toHaveLength(1)
            expect(sent[0]?.token).toBe("pref-alert-token")
            expect(sent[0]?.headers["apns-collapse-id"]).toBe(
                "cafe:sample-cafe:new-review",
            )
            const payload = sent[0]?.payload as {
                deep_link: { type: string; slug: string; params: Record<string, string> }
                grounds: { deep_link: { type: string; slug: string } }
            }
            expect(payload.deep_link).toEqual({
                type: "cafe",
                slug: "sample-cafe",
                params: { tab: "reviews" },
            })
            expect(payload.grounds.deep_link).toEqual(payload.deep_link)
            expect(typeof payload.deep_link).toBe("object")
            expect(JSON.stringify(payload)).not.toContain("\"deep_link\":\"")

            // Another user cannot touch this device.
            const other = await createUser()
            const stranger = await request(
                "PATCH",
                `/v1/me/devices/${device.id}`,
                other.id,
                { locale: "en-US" },
            )
            expect(stranger.status).toBe(404)
        },
    )

    test.skipIf(databaseUrl === null)(
        "an invalid token reported by the push service is pruned",
        async () => {
            const user = await createUser()
            const device = await registerDevice(user.id, {
                token: "invalid-apns-token",
            })
            const widget = await request(
                "PUT",
                `/v1/me/devices/${device.id}/widget-push`,
                user.id,
                { token: "invalid-widget-token" },
            )
            expect(widget.status).toBe(200)

            const attempts: string[] = []
            const delivery = await deliverPushNotification({
                userId: user.id,
                notification: {
                    type: "blog_new",
                    title: "New blog",
                    body: "Read it",
                    deep_link: { type: "blog", slug: "new-post" },
                },
                transport: (message) => {
                    attempts.push(message.token)
                    return { ok: false, status: 410, reason: "Unregistered" }
                },
            })
            expect(attempts).toEqual(["invalid-apns-token"])
            expect(delivery.sent).toBe(0)
            expect(delivery.pruned).toHaveLength(1)
            expect(delivery.pruned[0]?.token).toBe("invalid-apns-token")

            const database = await db()
            const deviceRow = await database.query<{
                apns_token: string | null
                invalidated_at: Date | null
            }>(
                "SELECT apns_token, invalidated_at FROM devices WHERE id = $1",
                [device.id],
            )
            expect(deviceRow.rows[0]?.apns_token).toBeNull()
            expect(deviceRow.rows[0]?.invalidated_at).not.toBeNull()

            const secondAttempts: string[] = []
            const second = await deliverPushNotification({
                userId: user.id,
                notification: {
                    type: "blog_new",
                    title: "New blog",
                    body: "Read it",
                    deep_link: { type: "blog", slug: "new-post" },
                },
                transport: (message) => {
                    secondAttempts.push(message.token)
                    return { ok: true }
                },
            })
            expect(secondAttempts).toHaveLength(0)
            expect(second.sent).toBe(0)

            const prunedWidget = await pruneInvalidToken(
                "invalid-widget-token",
                "BadDeviceToken",
            )
            expect(prunedWidget.widget_tokens).toBe(1)
            const widgets = await database.query(
                "SELECT id FROM widget_push_tokens WHERE device_id = $1",
                [device.id],
            )
            expect(widgets.rowCount).toBe(0)
        },
    )

    test("a notification payload carries a structured deep link, never a URL for the client to parse", () => {
        const request = buildPushPayload({
            type: "new_review",
            title: "New review at Sample Cafe",
            body: "A visitor left a review.",
            deep_link: {
                type: "cafe",
                id: "cafe-1",
                slug: "sample-cafe",
                params: { tab: "reviews" },
            },
        })
        expect(request.payload.deep_link).toEqual({
            type: "cafe",
            id: "cafe-1",
            slug: "sample-cafe",
            params: { tab: "reviews" },
        })
        expect(request.payload.grounds.deep_link).toEqual(
            request.payload.deep_link,
        )
        expect(typeof request.payload.deep_link).not.toBe("string")
        expect(request.payload.aps.alert.title).toBe("New review at Sample Cafe")
        expect(request.payload.aps["mutable-content"]).toBeUndefined()
        expect(request.headers["apns-push-type"]).toBe("alert")
        expect(request.headers["apns-collapse-id"]).toBe(
            "cafe:cafe-1:new-review",
        )
        expect(request.payload.collapse_id).toBe("cafe:cafe-1:new-review")

        const mutable = buildPushPayload({
            type: "badge_earned",
            title: "Badge earned",
            body: "You earned a badge",
            deep_link: { type: "profile", slug: "alice" },
            badge: 3,
            mutable_content: true,
        })
        expect(mutable.payload.aps.badge).toBe(3)
        expect(mutable.payload.aps["mutable-content"]).toBe(1)

        expect(() =>
            buildPushPayload({
                type: "bad",
                title: "Bad",
                body: "Bad",
                deep_link: "https://grounds.ph/cafes/sample" as never,
            }),
        ).toThrow()
    })

    test("a burst of events collapses through one named collapse identifier", () => {
        const base = {
            type: "new_review",
            title: "New review",
            body: "A review landed",
            deep_link: { type: "cafe", id: "cafe-42" },
        }
        const first = collapseIdentifierFor(base)
        const second = collapseIdentifierFor({
            ...base,
            title: "Another review",
            body: "Another review landed",
        })
        expect(first).toBe("cafe:cafe-42:new-review")
        expect(second).toBe(first)
        expect(
            collapseIdentifierFor({
                ...base,
                deep_link: { type: "cafe", id: "cafe-99" },
            }),
        ).not.toBe(first)
        expect(
            collapseIdentifierFor({
                ...base,
                collapse_id: "custom-burst-id",
            }),
        ).toBe("custom-burst-id")
    })
})
