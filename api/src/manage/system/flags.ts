import { asc, db, eq } from "@/db"
import { featureFlags } from "@/db/schema"
import { ApiError } from "../../contract/errors"
import type { Viewer } from "../../identity/types"
import { stableEntityId, writeAudit } from "./audit"

export interface FeatureFlagView {
    key: string
    enabled: boolean
    platform: string | null
    min_version: string | null
    rollout_pct: number
    updated_at: string | null
}

interface FeatureFlagRow {
    key: string
    enabled: boolean
    platform: string | null
    minVersion: string | null
    rolloutPct: number
    updatedAt: Date | null
}

function mapFlag(row: FeatureFlagRow): FeatureFlagView {
    return {
        key: row.key,
        enabled: Boolean(row.enabled),
        platform: row.platform,
        min_version: row.minVersion,
        rollout_pct: row.rolloutPct,
        updated_at: row.updatedAt?.toISOString() ?? null,
    }
}

function failValidation(field: string, message: string): never {
    throw new ApiError("validation_failed", {
        details: { issues: [{ path: field, message }] },
    })
}

function asRecord(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {}
    return value as Record<string, unknown>
}

const FLAG_KEY_PATTERN = /^[A-Za-z0-9_.:-]+$/

function normalizeFlagKey(raw: string): string {
    const key = raw.trim()
    if (!key || key.length > 200 || !FLAG_KEY_PATTERN.test(key)) {
        failValidation("key", "Flag key must be a non-empty token of letters, digits, _ . : -")
    }
    return key
}

export async function listFeatureFlags(): Promise<{
    flags: FeatureFlagView[]
    chat_enabled: boolean
}> {
    const rows = await db
        .select({
            key: featureFlags.key,
            enabled: featureFlags.enabled,
            platform: featureFlags.platform,
            minVersion: featureFlags.minVersion,
            rolloutPct: featureFlags.rolloutPct,
            updatedAt: featureFlags.updatedAt,
        })
        .from(featureFlags)
        .orderBy(asc(featureFlags.key))

    const flags = rows.map(mapFlag)
    const chat = flags.find((flag) => flag.key === "chat_enabled")
    return { flags, chat_enabled: chat ? chat.enabled : true }
}

export async function updateFeatureFlag(input: {
    viewer: Viewer
    key: string
    body: unknown
    userAgent?: string | null
}): Promise<FeatureFlagView> {
    const key = normalizeFlagKey(input.key)
    const body = asRecord(input.body)

    let enabled: boolean | undefined
    if (body.enabled !== undefined) {
        if (typeof body.enabled !== "boolean") {
            failValidation("enabled", "enabled must be a boolean.")
        }
        enabled = body.enabled
    }

    let platform: string | null | undefined
    if (body.platform !== undefined) {
        if (body.platform !== null && typeof body.platform !== "string") {
            failValidation("platform", "platform must be a string or null.")
        }
        platform = body.platform === null ? null : body.platform.trim() || null
    }

    const minVersionRaw =
        body.min_version !== undefined ? body.min_version : body.minVersion
    let minVersion: string | null | undefined
    if (minVersionRaw !== undefined) {
        if (minVersionRaw !== null && typeof minVersionRaw !== "string") {
            failValidation("min_version", "min_version must be a string or null.")
        }
        minVersion =
            minVersionRaw === null ? null : minVersionRaw.trim() || null
    }

    const rolloutRaw =
        body.rollout_pct !== undefined ? body.rollout_pct : body.rolloutPct
    let rolloutPct: number | undefined
    if (rolloutRaw !== undefined) {
        if (
            typeof rolloutRaw !== "number" ||
            !Number.isInteger(rolloutRaw) ||
            rolloutRaw < 0 ||
            rolloutRaw > 100
        ) {
            failValidation(
                "rollout_pct",
                "rollout_pct must be an integer between 0 and 100.",
            )
        }
        rolloutPct = rolloutRaw
    }

    if (
        enabled === undefined &&
        platform === undefined &&
        minVersion === undefined &&
        rolloutPct === undefined
    ) {
        failValidation(
            "body",
            "At least one of enabled, platform, min_version or rollout_pct is required.",
        )
    }

    const [existing] = await db
        .select({
            key: featureFlags.key,
            enabled: featureFlags.enabled,
            platform: featureFlags.platform,
            minVersion: featureFlags.minVersion,
            rolloutPct: featureFlags.rolloutPct,
            updatedAt: featureFlags.updatedAt,
        })
        .from(featureFlags)
        .where(eq(featureFlags.key, key))
        .limit(1)

    const next = {
        enabled: enabled ?? existing?.enabled ?? true,
        platform: platform !== undefined ? platform : (existing?.platform ?? null),
        minVersion:
            minVersion !== undefined ? minVersion : (existing?.minVersion ?? null),
        rolloutPct:
            rolloutPct !== undefined ? rolloutPct : (existing?.rolloutPct ?? 100),
    }

    const now = new Date()
    const [row] = await db
        .insert(featureFlags)
        .values({
            key,
            enabled: next.enabled,
            platform: next.platform,
            minVersion: next.minVersion,
            rolloutPct: next.rolloutPct,
            updatedAt: now,
        })
        .onConflictDoUpdate({
            target: featureFlags.key,
            set: {
                enabled: next.enabled,
                platform: next.platform,
                minVersion: next.minVersion,
                rolloutPct: next.rolloutPct,
                updatedAt: now,
            },
        })
        .returning({
            key: featureFlags.key,
            enabled: featureFlags.enabled,
            platform: featureFlags.platform,
            minVersion: featureFlags.minVersion,
            rolloutPct: featureFlags.rolloutPct,
            updatedAt: featureFlags.updatedAt,
        })

    const updated = mapFlag(row)
    await writeAudit({
        userId: input.viewer.id,
        action: "update",
        entityType: "feature_flag",
        entityId: stableEntityId(`feature_flag:${key}`),
        before: existing ? mapFlag(existing) : null,
        after: updated,
        metadata: { key },
        userAgent: input.userAgent,
    })
    return updated
}
