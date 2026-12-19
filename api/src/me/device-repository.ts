import { and, asc, eq, inArray, sql } from "drizzle-orm"
import {
    deviceTopics,
    devices,
    notificationPreferences,
    widgetPushTokens,
} from "@/db/schema"
import { getDatabase } from "../db"

const deviceColumns = {
    id: devices.id,
    userId: devices.userId,
    deviceId: devices.deviceId,
    platform: devices.platform,
    appVersion: devices.appVersion,
    osVersion: devices.osVersion,
    locale: devices.locale,
    timezone: devices.timezone,
    apnsToken: devices.apnsToken,
    apnsEnv: devices.apnsEnv,
    bundleId: devices.bundleId,
    pushEnabled: devices.pushEnabled,
    createdAt: devices.createdAt,
    updatedAt: devices.updatedAt,
    lastSeenAt: devices.lastSeenAt,
    invalidatedAt: devices.invalidatedAt,
} as const

const widgetPushTokenColumns = {
    id: widgetPushTokens.id,
    deviceId: widgetPushTokens.deviceId,
    kind: widgetPushTokens.kind,
    token: widgetPushTokens.token,
    environment: widgetPushTokens.environment,
    createdAt: widgetPushTokens.createdAt,
    updatedAt: widgetPushTokens.updatedAt,
} as const

const notificationPreferenceColumns = {
    userId: notificationPreferences.userId,
    type: notificationPreferences.type,
    channel: notificationPreferences.channel,
    enabled: notificationPreferences.enabled,
    updatedAt: notificationPreferences.updatedAt,
} as const

export type ApnsEnvironment = "sandbox" | "production"

export interface DeviceInput {
    deviceId: string
    platform?: string
    appVersion?: string | null
    osVersion?: string | null
    locale?: string | null
    timezone?: string | null
    apnsToken?: string | null
    apnsEnv?: ApnsEnvironment
    bundleId?: string
    pushEnabled?: boolean
    topics?: string[]
}

export interface DevicePatch {
    platform?: string
    appVersion?: string | null
    osVersion?: string | null
    locale?: string | null
    timezone?: string | null
    apnsToken?: string | null
    apnsEnv?: ApnsEnvironment
    pushEnabled?: boolean
    topics?: string[]
}

export interface DeviceRecord {
    id: string
    user_id: string
    device_id: string
    platform: string
    app_version: string | null
    os_version: string | null
    locale: string | null
    timezone: string | null
    apns_token: string | null
    token: string | null
    apns_env: ApnsEnvironment
    environment: ApnsEnvironment
    bundle_id: string
    push_enabled: boolean
    created_at: string
    updated_at: string
    last_seen_at: string
    invalidated_at: string | null
    topics: string[]
}

export interface WidgetPushTokenRecord {
    id: string
    device_id: string
    kind: string
    token: string
    environment: ApnsEnvironment
    created_at: string
    updated_at: string
}

export interface NotificationPreferenceRecord {
    type: string
    channel: string
    enabled: boolean
    updated_at: string
}

type DeviceRow = typeof devices.$inferSelect
type WidgetTokenRow = typeof widgetPushTokens.$inferSelect
type PreferenceRow = typeof notificationPreferences.$inferSelect

function iso(value: Date | string | null | undefined): string | null {
    if (value === null || value === undefined) return null
    if (value instanceof Date) return value.toISOString()
    return new Date(value).toISOString()
}

function serializeDevice(
    row: DeviceRow,
    topics: string[],
): DeviceRecord {
    return {
        id: row.id,
        user_id: row.userId,
        device_id: row.deviceId,
        platform: row.platform,
        app_version: row.appVersion,
        os_version: row.osVersion,
        locale: row.locale,
        timezone: row.timezone,
        apns_token: row.apnsToken,
        token: row.apnsToken,
        apns_env: row.apnsEnv,
        environment: row.apnsEnv,
        bundle_id: row.bundleId,
        push_enabled: row.pushEnabled,
        created_at: iso(row.createdAt) ?? "",
        updated_at: iso(row.updatedAt) ?? "",
        last_seen_at: iso(row.lastSeenAt) ?? "",
        invalidated_at: iso(row.invalidatedAt),
        topics,
    }
}

function serializeWidgetToken(row: WidgetTokenRow): WidgetPushTokenRecord {
    return {
        id: row.id,
        device_id: row.deviceId,
        kind: row.kind,
        token: row.token,
        environment: row.environment,
        created_at: iso(row.createdAt) ?? "",
        updated_at: iso(row.updatedAt) ?? "",
    }
}

function serializePreference(
    row: PreferenceRow,
): NotificationPreferenceRecord {
    return {
        type: row.type,
        channel: row.channel,
        enabled: row.enabled,
        updated_at: iso(row.updatedAt) ?? "",
    }
}

async function topicsForDevice(deviceId: string): Promise<string[]> {
    const rows = await getDatabase()
        .select({ topic: deviceTopics.topic })
        .from(deviceTopics)
        .where(eq(deviceTopics.deviceId, deviceId))
        .orderBy(asc(deviceTopics.topic))
    return rows.map((row) => row.topic)
}

async function replaceTopics(deviceId: string, topics: string[]): Promise<void> {
    const db = getDatabase()
    await db.delete(deviceTopics).where(eq(deviceTopics.deviceId, deviceId))
    if (topics.length === 0) return
    await db
        .insert(deviceTopics)
        .values(topics.map((topic) => ({ deviceId, topic })))
        .onConflictDoNothing()
}

export async function upsertDevice(
    userId: string,
    input: DeviceInput,
): Promise<DeviceRecord> {
    const db = getDatabase()
    const now = new Date()
    const updateSet: Partial<typeof devices.$inferInsert> = {
        updatedAt: now,
        lastSeenAt: now,
        invalidatedAt: null,
    }
    if (input.platform !== undefined) updateSet.platform = input.platform
    if (input.appVersion !== undefined) updateSet.appVersion = input.appVersion
    if (input.osVersion !== undefined) updateSet.osVersion = input.osVersion
    if (input.locale !== undefined) updateSet.locale = input.locale
    if (input.timezone !== undefined) updateSet.timezone = input.timezone
    if (input.apnsToken !== undefined) updateSet.apnsToken = input.apnsToken
    if (input.apnsEnv !== undefined) updateSet.apnsEnv = input.apnsEnv
    if (input.pushEnabled !== undefined) {
        updateSet.pushEnabled = input.pushEnabled
    }

    return db.transaction(async (tx) => {
        const [row] = await tx
            .insert(devices)
            .values({
                userId,
                deviceId: input.deviceId,
                platform: input.platform ?? "ios",
                appVersion: input.appVersion ?? null,
                osVersion: input.osVersion ?? null,
                locale: input.locale ?? null,
                timezone: input.timezone ?? null,
                apnsToken: input.apnsToken ?? null,
                apnsEnv: input.apnsEnv ?? "production",
                bundleId: input.bundleId ?? "ph.grounds.app",
                pushEnabled: input.pushEnabled ?? true,
                createdAt: now,
                updatedAt: now,
                lastSeenAt: now,
            })
            .onConflictDoUpdate({
                target: [devices.userId, devices.deviceId, devices.bundleId],
                set: updateSet,
            })
            .returning(deviceColumns)
        if (!row) throw new Error("Device upsert returned no row")
        if (input.topics !== undefined) {
            await tx
                .delete(deviceTopics)
                .where(eq(deviceTopics.deviceId, row.id))
            if (input.topics.length > 0) {
                await tx
                    .insert(deviceTopics)
                    .values(
                        input.topics.map((topic) => ({
                            deviceId: row.id,
                            topic,
                        })),
                    )
                    .onConflictDoNothing()
            }
        }
        const topics =
            input.topics === undefined
                ? await (async () => {
                      const rows = await tx
                          .select({ topic: deviceTopics.topic })
                          .from(deviceTopics)
                          .where(eq(deviceTopics.deviceId, row.id))
                          .orderBy(asc(deviceTopics.topic))
                      return rows.map((entry) => entry.topic)
                  })()
                : [...new Set(input.topics)].sort()
        return serializeDevice(row, topics)
    })
}

export async function updateDevice(
    userId: string,
    deviceId: string,
    patch: DevicePatch,
): Promise<DeviceRecord | null> {
    const db = getDatabase()
    const now = new Date()
    const updateSet: Partial<typeof devices.$inferInsert> = {
        updatedAt: now,
    }
    if (patch.platform !== undefined) updateSet.platform = patch.platform
    if (patch.appVersion !== undefined) updateSet.appVersion = patch.appVersion
    if (patch.osVersion !== undefined) updateSet.osVersion = patch.osVersion
    if (patch.locale !== undefined) updateSet.locale = patch.locale
    if (patch.timezone !== undefined) updateSet.timezone = patch.timezone
    if (patch.apnsToken !== undefined) {
        updateSet.apnsToken = patch.apnsToken
        updateSet.invalidatedAt = null
    }
    if (patch.apnsEnv !== undefined) updateSet.apnsEnv = patch.apnsEnv
    if (patch.pushEnabled !== undefined) {
        updateSet.pushEnabled = patch.pushEnabled
        updateSet.invalidatedAt = patch.pushEnabled ? null : now
    }

    return db.transaction(async (tx) => {
        const [row] = await tx
            .update(devices)
            .set(updateSet)
            .where(and(eq(devices.id, deviceId), eq(devices.userId, userId)))
            .returning(deviceColumns)
        if (!row) return null
        if (patch.topics !== undefined) {
            await tx
                .delete(deviceTopics)
                .where(eq(deviceTopics.deviceId, row.id))
            if (patch.topics.length > 0) {
                await tx
                    .insert(deviceTopics)
                    .values(
                        patch.topics.map((topic) => ({
                            deviceId: row.id,
                            topic,
                        })),
                    )
                    .onConflictDoNothing()
            }
        }
        const rows = await tx
            .select({ topic: deviceTopics.topic })
            .from(deviceTopics)
            .where(eq(deviceTopics.deviceId, row.id))
            .orderBy(asc(deviceTopics.topic))
        return serializeDevice(
            row,
            rows.map((entry) => entry.topic),
        )
    })
}

export async function deleteDevice(
    userId: string,
    deviceId: string,
): Promise<boolean> {
    const deleted = await getDatabase()
        .delete(devices)
        .where(and(eq(devices.id, deviceId), eq(devices.userId, userId)))
        .returning({ id: devices.id })
    return deleted.length > 0
}

export async function registerWidgetPushToken(
    userId: string,
    deviceId: string,
    input: {
        kind: string
        token: string
        environment: ApnsEnvironment
    },
): Promise<WidgetPushTokenRecord | null> {
    const db = getDatabase()
    const [device] = await db
        .select({ id: devices.id })
        .from(devices)
        .where(and(eq(devices.id, deviceId), eq(devices.userId, userId)))
        .limit(1)
    if (!device) return null
    const now = new Date()
    const [row] = await db
        .insert(widgetPushTokens)
        .values({
            deviceId,
            kind: input.kind,
            token: input.token,
            environment: input.environment,
            createdAt: now,
            updatedAt: now,
        })
        .onConflictDoUpdate({
            target: [widgetPushTokens.deviceId, widgetPushTokens.kind],
            set: {
                token: input.token,
                environment: input.environment,
                updatedAt: now,
            },
        })
        .returning(widgetPushTokenColumns)
    if (!row) return null
    return serializeWidgetToken(row)
}

export async function listNotificationPreferences(
    userId: string,
): Promise<NotificationPreferenceRecord[]> {
    const rows = await getDatabase()
        .select(notificationPreferenceColumns)
        .from(notificationPreferences)
        .where(eq(notificationPreferences.userId, userId))
        .orderBy(
            asc(notificationPreferences.type),
            asc(notificationPreferences.channel),
        )
    return rows.map(serializePreference)
}

export async function saveNotificationPreferences(
    userId: string,
    items: Array<{ type: string; channel: string; enabled: boolean }>,
): Promise<NotificationPreferenceRecord[]> {
    const db = getDatabase()
    const now = new Date()
    await db.transaction(async (tx) => {
        for (const item of items) {
            await tx
                .insert(notificationPreferences)
                .values({
                    userId,
                    type: item.type,
                    channel: item.channel,
                    enabled: item.enabled,
                    updatedAt: now,
                })
                .onConflictDoUpdate({
                    target: [
                        notificationPreferences.userId,
                        notificationPreferences.type,
                        notificationPreferences.channel,
                    ],
                    set: { enabled: item.enabled, updatedAt: now },
                })
        }
    })
    return listNotificationPreferences(userId)
}

export async function isNotificationEnabled(
    userId: string,
    type: string,
    channel = "push",
): Promise<boolean> {
    const [row] = await getDatabase()
        .select({ enabled: notificationPreferences.enabled })
        .from(notificationPreferences)
        .where(
            and(
                eq(notificationPreferences.userId, userId),
                eq(notificationPreferences.type, type),
                eq(notificationPreferences.channel, channel),
            ),
        )
        .limit(1)
    return row?.enabled ?? true
}

export async function loadActiveDevicesForUser(
    userId: string,
): Promise<DeviceRecord[]> {
    const db = getDatabase()
    const rows = await db
        .select(deviceColumns)
        .from(devices)
        .where(
            and(
                eq(devices.userId, userId),
                eq(devices.pushEnabled, true),
                sql`${devices.apnsToken} IS NOT NULL`,
                sql`${devices.invalidatedAt} IS NULL`,
            ),
        )
        .orderBy(asc(devices.createdAt))
    if (rows.length === 0) return []
    const ids = rows.map((row) => row.id)
    const topicRows = await db
        .select({ deviceId: deviceTopics.deviceId, topic: deviceTopics.topic })
        .from(deviceTopics)
        .where(inArray(deviceTopics.deviceId, ids))
        .orderBy(asc(deviceTopics.topic))
    const byDevice = new Map<string, string[]>()
    for (const entry of topicRows) {
        const list = byDevice.get(entry.deviceId) ?? []
        list.push(entry.topic)
        byDevice.set(entry.deviceId, list)
    }
    return rows.map((row) => serializeDevice(row, byDevice.get(row.id) ?? []))
}

export async function pruneInvalidPushToken(
    token: string,
    reason?: string,
): Promise<{ devices: number; widget_tokens: number }> {
    void reason
    const db = getDatabase()
    const now = new Date()
    return db.transaction(async (tx) => {
        const cleared = await tx
            .update(devices)
            .set({
                apnsToken: null,
                invalidatedAt: now,
                updatedAt: now,
            })
            .where(eq(devices.apnsToken, token))
            .returning({ id: devices.id })
        const removed = await tx
            .delete(widgetPushTokens)
            .where(eq(widgetPushTokens.token, token))
            .returning({ id: widgetPushTokens.id })
        return {
            devices: cleared.length,
            widget_tokens: removed.length,
        }
    })
}

export { replaceTopics }
