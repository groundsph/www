import { Elysia } from "elysia"
import { ApiError } from "../contract/errors"
import {
    DEPRECATION_DETAIL_KEY,
    applyDeprecationHeaders,
    matchesEndpoint,
    normalizeDeclaredDeprecation,
    resolveDeprecationSpec,
    type DeprecationSpec,
} from "./deprecations"
import { readClientVersion, type ResolvedPlatformConfig } from "./meta"
import { API_PREFIX, apiPath, isVersionUnsupported } from "./version"

export const VERSION_GATE_EXEMPT_PATHS = new Set([
    apiPath("/errors"),
    apiPath("/meta"),
    apiPath("/meta/deprecations"),
    apiPath("/platform/deprecations"),
    apiPath("/health"),
    apiPath("/platform/health"),
    apiPath("/platform/meta"),
    apiPath("/platform/readyz"),
    apiPath("/platform/version"),
    apiPath("/readyz"),
    apiPath("/version"),
])

function pathnameOf(request: Request): string {
    try {
        return new URL(request.url).pathname
    } catch {
        return request.url
    }
}

export function versioningPlugin(config: ResolvedPlatformConfig) {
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
            if (!isVersionUnsupported(clientVersion, config.minimumClientVersion)) {
                return
            }

            throw new ApiError("app_version_unsupported", {
                message: `This app version (${clientVersion}) is no longer supported. Update to ${config.minimumClientVersion} or later.`,
                details: {
                    client_version: clientVersion,
                    min_app_version: config.minimumClientVersion,
                    latest_app_version: config.latestClientVersion,
                    min_client_version: config.minimumClientVersion,
                    latest_client_version: config.latestClientVersion,
                    store_url: config.storeUrl,
                    update_url: config.storeUrl,
                },
            })
        })
}
