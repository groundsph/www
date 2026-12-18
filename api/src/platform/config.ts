import type { DeclaredDeprecation } from "./deprecations"
import { compareVersions, parseVersion } from "./version"

export interface PlatformLimits {
    upload_bytes: number
    page_size: number
    presence_per_day: number
}

export interface PlatformConfig {
    apiVersion: string
    minAppVersion: string
    latestAppVersion: string
    storeUrl: string
    maintenance: {
        active: boolean
        message: string | null
    }
    timezone: string
    apiBase: string
    cdnBase: string
    heartbeatSeconds: number
    limits: PlatformLimits
    flags: Record<string, unknown>
    deprecations: readonly DeclaredDeprecation[]
    clientErrorsRateLimit: {
        max: number
        windowSeconds: number
    }
}

export interface PlatformOptions {
    minimumClientVersion?: string
    latestClientVersion?: string
    maintenance?: boolean
    maintenanceMessage?: string | null
    timezone?: string
    limits?: Partial<PlatformLimits>
    flags?: Record<string, unknown>
    apiBase?: string
    cdnBase?: string
    heartbeatSeconds?: number
    storeUrl?: string
    deprecations?: readonly DeclaredDeprecation[]
}

function readInt(raw: string | undefined, fallback: number, minimum = 1): number {
    if (!raw) return fallback
    const value = Number(raw)
    if (!Number.isFinite(value) || value < minimum) return fallback
    return Math.floor(value)
}

function readBoolean(raw: string | undefined): boolean {
    if (!raw) return false
    return ["1", "true", "yes", "on"].includes(raw.trim().toLowerCase())
}

function readString(raw: string | undefined, fallback: string): string {
    const value = raw?.trim()
    return value && value.length > 0 ? value : fallback
}

function firstEnv(
    env: NodeJS.ProcessEnv,
    names: readonly string[],
): string | undefined {
    for (const name of names) {
        const value = env[name]
        if (value !== undefined && value.trim() !== "") return value
    }
    return undefined
}

function positiveNumber(value: unknown, fallback: number): number {
    const parsed = typeof value === "number" ? value : Number(value)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

export function loadPlatformConfig(
    env: NodeJS.ProcessEnv = process.env,
    options: PlatformOptions = {},
): PlatformConfig {
    const minAppVersion = readString(
        options.minimumClientVersion ??
            firstEnv(env, [
                "API_MIN_CLIENT_VERSION",
                "MIN_CLIENT_VERSION",
                "MIN_APP_VERSION",
            ]),
        "1.0.0",
    )
    const requestedLatest = readString(
        options.latestClientVersion ??
            firstEnv(env, [
                "API_LATEST_CLIENT_VERSION",
                "LATEST_CLIENT_VERSION",
                "LATEST_APP_VERSION",
            ]),
        minAppVersion,
    )
    const latestAppVersion =
        parseVersion(requestedLatest) &&
        parseVersion(minAppVersion) &&
        compareVersions(requestedLatest, minAppVersion) < 0
            ? minAppVersion
            : requestedLatest
    const maintenanceActive =
        options.maintenance ??
        (readBoolean(env.API_MAINTENANCE) ||
            readBoolean(env.MAINTENANCE_MODE) ||
            readBoolean(env.MAINTENANCE))

    return {
        apiVersion: readString(env.API_VERSION, "v1"),
        minAppVersion,
        latestAppVersion,
        storeUrl: readString(
            options.storeUrl ??
                firstEnv(env, ["APP_STORE_URL", "STORE_URL"]),
            "https://apps.apple.com/app/groundsph",
        ),
        maintenance: {
            active: maintenanceActive,
            message:
                options.maintenanceMessage ??
                (env.MAINTENANCE_MESSAGE?.trim() || null),
        },
        timezone: readString(
            options.timezone ??
                firstEnv(env, ["API_TIMEZONE", "TIMEZONE"]),
            "Asia/Manila",
        ),
        apiBase: readString(
            options.apiBase ??
                firstEnv(env, ["API_BASE_URL", "API_BASE"]),
            "https://api.grounds.ph",
        ),
        cdnBase: readString(
            options.cdnBase ??
                firstEnv(env, ["CDN_BASE_URL", "CDN_BASE", "R2_PUBLIC_URL"]),
            "https://cdn.grounds.ph",
        ),
        heartbeatSeconds: positiveNumber(
            options.heartbeatSeconds ??
                firstEnv(env, ["API_HEARTBEAT_SECONDS", "HEARTBEAT_SECONDS"]),
            300,
        ),
        limits: {
            upload_bytes: positiveNumber(
                options.limits?.upload_bytes,
                readInt(env.MAX_UPLOAD_BYTES, 10 * 1024 * 1024),
            ),
            page_size: positiveNumber(
                options.limits?.page_size,
                readInt(env.DEFAULT_PAGE_SIZE, 20),
            ),
            presence_per_day: positiveNumber(
                options.limits?.presence_per_day,
                readInt(env.PRESENCE_SAMPLES_PER_DAY, 200),
            ),
        },
        flags: options.flags
            ? { ...options.flags }
            : staticMetaFlags(env),
        deprecations: [...(options.deprecations ?? [])],
        clientErrorsRateLimit: {
            max: readInt(env.CLIENT_ERROR_RATE_LIMIT_MAX, 60),
            windowSeconds: readInt(
                env.CLIENT_ERROR_RATE_LIMIT_WINDOW_SECONDS,
                600,
            ),
        },
    }
}

/** Flags available from the DB-free meta probe. */
export function staticMetaFlags(
    env: NodeJS.ProcessEnv = process.env,
): Record<string, boolean> {
    const chat = env.CHAT_ENABLED?.trim().toLowerCase()
    const discounts = env.DISCOUNTS_ENABLED?.trim().toLowerCase()
    return {
        chat_enabled: !(chat === "false" || chat === "0"),
        discounts_enabled: !(discounts === "false" || discounts === "0"),
    }
}
