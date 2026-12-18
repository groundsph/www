import { DEFAULT_MAX_BODY_BYTES } from "../contract/plugin"
import {
    resolveDeprecationSpec,
    type DeclaredDeprecation,
} from "./deprecations"
import {
    API_VERSION,
    CLIENT_VERSION_HEADERS,
    DEFAULT_APP_STORE_URL,
    DEFAULT_LATEST_CLIENT_VERSION,
    DEFAULT_MIN_CLIENT_VERSION,
    DEFAULT_TIMEZONE,
    compareVersions,
    isVersionUnsupported,
    parseVersion,
} from "./version"

export const DEFAULT_PAGE_SIZE = 50
export const DEFAULT_PRESENCE_PER_DAY = 100
export const DEFAULT_HEARTBEAT_SECONDS = 300
export const DEFAULT_API_BASE = "https://api.grounds.ph"
export const DEFAULT_CDN_BASE = "https://cdn.grounds.ph"

export interface MetaLimits {
    upload_bytes: number
    page_size: number
    presence_per_day: number
}

export interface PlatformOptions {
    minimumClientVersion?: string
    latestClientVersion?: string
    maintenance?: boolean
    timezone?: string
    limits?: Partial<MetaLimits>
    flags?: Record<string, unknown>
    apiBase?: string
    cdnBase?: string
    heartbeatSeconds?: number
    storeUrl?: string
    deprecations?: readonly DeclaredDeprecation[]
}

export interface ResolvedPlatformConfig {
    minimumClientVersion: string
    latestClientVersion: string
    maintenance: boolean
    timezone: string
    limits: MetaLimits
    flags: Record<string, unknown>
    apiBase: string
    cdnBase: string
    heartbeatSeconds: number
    storeUrl: string
    deprecations: readonly DeclaredDeprecation[]
}

export interface MetaResponse {
    server_time: string
    api_version: string
    min_app_version: string
    latest_app_version: string
    min_client_version: string
    latest_client_version: string
    update_required: boolean
    maintenance: boolean
    flags: Record<string, unknown>
    limits: MetaLimits
    timezone: string
    tz: string
    api_base: string
    cdn_base: string
    heartbeat_seconds: number
}

function envFlag(value: string | undefined): boolean {
    return value === "true" || value === "1"
}

function firstEnv(names: readonly string[]): string | undefined {
    for (const name of names) {
        const value = process.env[name]
        if (value !== undefined && value.trim() !== "") return value
    }
    return undefined
}

function positiveNumber(value: unknown, fallback: number): number {
    const parsed = typeof value === "number" ? value : Number(value)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

function resolveLatestVersion(minimum: string, requested?: string): string {
    const latest =
        requested ??
        firstEnv([
            "API_LATEST_CLIENT_VERSION",
            "LATEST_CLIENT_VERSION",
            "LATEST_APP_VERSION",
        ]) ??
        DEFAULT_LATEST_CLIENT_VERSION
    const parsedMin = parseVersion(minimum)
    const parsedLatest = parseVersion(latest)
    if (parsedMin && parsedLatest && compareVersions(latest, minimum) < 0) {
        return minimum
    }
    return latest
}

export function resolvePlatformConfig(
    options: PlatformOptions = {},
): ResolvedPlatformConfig {
    const minimumClientVersion =
        options.minimumClientVersion ??
        firstEnv([
            "API_MIN_CLIENT_VERSION",
            "MIN_CLIENT_VERSION",
            "MIN_APP_VERSION",
        ]) ??
        DEFAULT_MIN_CLIENT_VERSION
    const latestClientVersion = resolveLatestVersion(
        minimumClientVersion,
        options.latestClientVersion,
    )
    const timezone =
        options.timezone ??
        firstEnv(["API_TIMEZONE", "TIMEZONE"]) ??
        DEFAULT_TIMEZONE
    return {
        minimumClientVersion,
        latestClientVersion,
        maintenance:
            options.maintenance ??
            (envFlag(process.env.API_MAINTENANCE) ||
                envFlag(process.env.MAINTENANCE_MODE) ||
                envFlag(process.env.MAINTENANCE)),
        timezone,
        limits: {
            upload_bytes: positiveNumber(
                options.limits?.upload_bytes,
                DEFAULT_MAX_BODY_BYTES,
            ),
            page_size: positiveNumber(
                options.limits?.page_size,
                DEFAULT_PAGE_SIZE,
            ),
            presence_per_day: positiveNumber(
                options.limits?.presence_per_day,
                DEFAULT_PRESENCE_PER_DAY,
            ),
        },
        flags: { ...(options.flags ?? {}) },
        apiBase:
            options.apiBase ??
            firstEnv(["API_BASE_URL", "API_BASE"]) ??
            DEFAULT_API_BASE,
        cdnBase:
            options.cdnBase ??
            firstEnv(["CDN_BASE_URL", "CDN_BASE"]) ??
            DEFAULT_CDN_BASE,
        heartbeatSeconds: positiveNumber(
            options.heartbeatSeconds ??
                firstEnv(["API_HEARTBEAT_SECONDS", "HEARTBEAT_SECONDS"]),
            DEFAULT_HEARTBEAT_SECONDS,
        ),
        storeUrl:
            options.storeUrl ??
            firstEnv(["APP_STORE_URL", "STORE_URL"]) ??
            DEFAULT_APP_STORE_URL,
        deprecations: (options.deprecations ?? []).map((declaration) => {
            const resolved = resolveDeprecationSpec(declaration)
            return {
                ...declaration,
                deprecated_at: resolved.deprecated_at,
                sunset_at: resolved.sunset_at,
            }
        }),
    }
}

export function readClientVersion(headers: Headers): string | null {
    for (const name of CLIENT_VERSION_HEADERS) {
        const value = headers.get(name)?.trim()
        if (value) return value
    }
    return null
}

export function buildMetaResponse(
    config: ResolvedPlatformConfig,
    input: { serverTime: string; clientVersion?: string | null },
): MetaResponse {
    const clientVersion = input.clientVersion ?? null
    return {
        server_time: input.serverTime,
        api_version: API_VERSION,
        min_app_version: config.minimumClientVersion,
        latest_app_version: config.latestClientVersion,
        min_client_version: config.minimumClientVersion,
        latest_client_version: config.latestClientVersion,
        update_required:
            clientVersion !== null &&
            isVersionUnsupported(clientVersion, config.minimumClientVersion),
        maintenance: config.maintenance,
        flags: config.flags,
        limits: config.limits,
        timezone: config.timezone,
        tz: config.timezone,
        api_base: config.apiBase,
        cdn_base: config.cdnBase,
        heartbeat_seconds: config.heartbeatSeconds,
    }
}
