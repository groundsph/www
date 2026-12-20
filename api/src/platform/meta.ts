import {
    loadPlatformConfig,
    type PlatformConfig,
    type PlatformLimits,
    type PlatformOptions,
} from "./config"
import type { DeclaredDeprecation } from "./deprecations"
import {
    DEFAULT_APP_STORE_URL,
    DEFAULT_TIMEZONE,
    isVersionUnsupported,
    readRequestAppVersion,
} from "./version"

export const DEFAULT_PAGE_SIZE = 20
export const DEFAULT_PRESENCE_PER_DAY = 200
export const DEFAULT_HEARTBEAT_SECONDS = 300
export const DEFAULT_API_BASE = "https://api.grounds.ph"
export const DEFAULT_CDN_BASE = "https://cdn.grounds.ph"

export const DEFAULT_MIN_CLIENT_VERSION = "1.0.0"
export const DEFAULT_LATEST_CLIENT_VERSION = "1.0.0"

export interface MetaLimits extends PlatformLimits {}

export type ResolvedPlatformConfig = PlatformConfig

export type { PlatformOptions }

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

export function resolvePlatformConfig(
    options: PlatformOptions = {},
    env: NodeJS.ProcessEnv = process.env,
): ResolvedPlatformConfig {
    return loadPlatformConfig(env, options)
}

export function readClientVersion(headers: Headers): string | null {
    return readRequestAppVersion(headers)
}

export function buildMetaResponse(
    config: ResolvedPlatformConfig,
    input: {
        serverTime: string
        clientVersion?: string | null
        flags?: Record<string, unknown>
    },
): MetaResponse {
    const clientVersion = input.clientVersion ?? null
    return {
        server_time: input.serverTime,
        api_version: config.apiVersion,
        min_app_version: config.minAppVersion,
        latest_app_version: config.latestAppVersion,
        min_client_version: config.minAppVersion,
        latest_client_version: config.latestAppVersion,
        update_required:
            clientVersion !== null &&
            isVersionUnsupported(clientVersion, config.minAppVersion),
        maintenance: config.maintenance.active,
        flags: input.flags ?? config.flags,
        limits: config.limits,
        timezone: config.timezone,
        tz: config.timezone,
        api_base: config.apiBase,
        cdn_base: config.cdnBase,
        heartbeat_seconds: config.heartbeatSeconds,
    }
}

export type { DeclaredDeprecation }
export {
    DEFAULT_APP_STORE_URL,
    DEFAULT_TIMEZONE,
}
