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
    clientErrorsRateLimit: {
        max: number
        windowSeconds: number
    }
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

export function loadPlatformConfig(
    env: NodeJS.ProcessEnv = process.env,
): PlatformConfig {
    return {
        apiVersion: readString(env.API_VERSION, "v1"),
        minAppVersion: readString(env.MIN_APP_VERSION, "1.0.0"),
        latestAppVersion: readString(
            env.LATEST_APP_VERSION,
            readString(env.MIN_APP_VERSION, "1.0.0"),
        ),
        storeUrl: readString(
            env.APP_STORE_URL,
            "https://apps.apple.com/app/groundsph",
        ),
        maintenance: {
            active: readBoolean(env.MAINTENANCE_MODE),
            message: env.MAINTENANCE_MESSAGE?.trim() || null,
        },
        timezone: readString(env.API_TIMEZONE, "Asia/Manila"),
        apiBase: readString(env.API_BASE_URL, "https://api.grounds.ph"),
        cdnBase: readString(
            env.CDN_BASE_URL,
            readString(env.R2_PUBLIC_URL, "https://cdn.grounds.ph"),
        ),
        heartbeatSeconds: readInt(env.HEARTBEAT_SECONDS, 300),
        limits: {
            upload_bytes: readInt(env.MAX_UPLOAD_BYTES, 10 * 1024 * 1024),
            page_size: readInt(env.DEFAULT_PAGE_SIZE, 20),
            presence_per_day: readInt(env.PRESENCE_SAMPLES_PER_DAY, 200),
        },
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
