import { sql } from "drizzle-orm"
import { withPlatformDatabase } from "./database"
import { compareAppVersions, parseAppVersion } from "./version"

export interface FlagRow {
    key: string
    enabled: boolean
    platform: string | null
    minVersion: string | null
    rolloutPct: number
}

export interface FlagContext {
    appVersion: string | null
    platform: string | null
    deviceId: string | null
}

interface FlagRowResult {
    key: string
    enabled: boolean
    platform: string | null
    min_version: string | null
    rollout_pct: number | string
}

function stableBucket(seed: string): number {
    let hash = 2166136261
    for (let index = 0; index < seed.length; index += 1) {
        hash ^= seed.charCodeAt(index)
        hash = Math.imul(hash, 16777619)
    }
    return (hash >>> 0) % 100
}

export function evaluateFlag(row: FlagRow, context: FlagContext): boolean {
    if (!row.enabled) return false

    if (row.platform) {
        const requested = context.platform?.trim().toLowerCase()
        if (!requested || requested !== row.platform.trim().toLowerCase()) {
            return false
        }
    }

    if (row.minVersion) {
        const parsed = parseAppVersion(context.appVersion)
        const minimum = parseAppVersion(row.minVersion)
        if (!parsed || !minimum) return false
        if (compareAppVersions(parsed, minimum) < 0) return false
    }

    const pct = row.rolloutPct ?? 100
    if (pct >= 100) return true
    if (pct <= 0) return false
    const subject = context.deviceId ?? context.appVersion ?? "anonymous"
    return stableBucket(`${row.key}:${subject}`) < pct
}

export async function readFlagsForClient(
    databaseUrl: string | undefined,
    context: FlagContext,
): Promise<Record<string, boolean>> {
    const result = await withPlatformDatabase(databaseUrl, (db) =>
        db.execute(sql`
            SELECT key, enabled, platform, min_version, rollout_pct
            FROM feature_flags
        `),
    )
    const rows =
        (result as unknown as { rows?: FlagRowResult[] }).rows ?? []

    const flags: Record<string, boolean> = {}
    for (const row of rows) {
        flags[row.key] = evaluateFlag(
            {
                key: row.key,
                enabled: Boolean(row.enabled),
                platform: row.platform,
                minVersion: row.min_version,
                rolloutPct: Number(row.rollout_pct ?? 100),
            },
            context,
        )
    }
    return flags
}
