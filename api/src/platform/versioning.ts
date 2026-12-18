import { Elysia } from "elysia"
import { ApiError } from "../contract/errors"
import type { PlatformConfig } from "./config"
import {
    DEPRECATIONS,
    DEPRECATION_DETAIL_KEY,
    applyDeprecationHeaders,
    matchesEndpoint,
    normalizeDeclaredDeprecation,
    resolveDeprecationSpec,
    type DeprecationSpec,
} from "./deprecations"
import { API_PREFIX, apiPath, isVersionUnsupported } from "./version"
import { readClientVersion } from "./meta"

export const VERSION_GATE_EXEMPT_PATHS = new Set([
    apiPath("/meta"),
    apiPath("/meta/deprecations"),
    apiPath("/platform/deprecations"),
    apiPath("/platform/meta"),
    apiPath("/health"),
    apiPath("/readyz"),
    apiPath("/platform/health"),
    apiPath("/platform/readyz"),
    apiPath("/platform/version"),
    apiPath("/version"),
])

function pathnameOf(request: Request): string {
    try {
        return new URL(request.url).pathname
    } catch {
        return request.url
    }
}

export function versioningPlugin(config: PlatformConfig) {
    return new Elysia({ name: "grounds-versioning" })
        .macro({
            deprecated: (spec: DeprecationSpec) => {
                const resolved = resolveDeprecationSpec(spec)
                return {
                    detail: {
                        [DEPRECATION_DETAIL_KEY]: resolved,
                    } as Record<string, unknown>,
                    beforeHandle(context: {
                        set: {
                            headers: Record<
                                string,
                                string | number | undefined
                            >
                        }
                    }) {
                        applyDeprecationHeaders(context.set.headers, {
                            sunset_at: resolved.sunset_at,
                        })
                    },
                }
            },
        })
        .onBeforeHandle({ as: "global" }, (context) => {
            const request = context.request
            const pathname = pathnameOf(request)
            const routePattern =
                typeof context.route === "string" ? context.route : pathname
            const method = request.method.toUpperCase()

            for (const builtin of DEPRECATIONS) {
                if (builtin.method !== method && builtin.method !== "*") continue
                if (
                    matchesEndpoint(builtin.endpoint, pathname) ||
                    matchesEndpoint(builtin.endpoint, routePattern)
                ) {
                    applyDeprecationHeaders(context.set.headers, builtin)
                }
            }

            for (const declaration of config.deprecations) {
                const normalized = normalizeDeclaredDeprecation(declaration)
                if (
                    normalized.method !== "*" &&
                    normalized.method !== method
                ) {
                    continue
                }
                if (
                    matchesEndpoint(normalized.endpoint, pathname) ||
                    matchesEndpoint(normalized.endpoint, routePattern)
                ) {
                    applyDeprecationHeaders(context.set.headers, normalized)
                }
            }

            if (!pathname.startsWith(`${API_PREFIX}/`) && pathname !== API_PREFIX) {
                return
            }
            if (VERSION_GATE_EXEMPT_PATHS.has(pathname)) return

            const clientVersion = readClientVersion(request.headers)
            if (clientVersion === null) return
            if (!isVersionUnsupported(clientVersion, config.minAppVersion)) {
                return
            }

            throw new ApiError("app_version_unsupported", {
                message: `This app version (${clientVersion}) is no longer supported. Update to version ${config.minAppVersion} or later.`,
                details: {
                    client_version: clientVersion,
                    min_app_version: config.minAppVersion,
                    latest_app_version: config.latestAppVersion,
                    min_client_version: config.minAppVersion,
                    latest_client_version: config.latestAppVersion,
                    store_url: config.storeUrl,
                    update_url: config.storeUrl,
                },
            })
        })
}
