import { Elysia } from "elysia"
import { ApiError } from "../contract"
import type { PlatformConfig } from "./config"
import { applyDeprecationHeaders } from "./deprecations"
import {
    isVersionGateExempt,
    isVersionBelow,
    readRequestAppVersion,
} from "./version"

export function platformPlugin(config: PlatformConfig) {
    return new Elysia({ name: "grounds-platform" })
        .onRequest(({ request, set }) => {
            const pathname = new URL(request.url).pathname
            applyDeprecationHeaders(request.method, pathname, set.headers)
            if (!pathname.startsWith("/v1/")) return
            if (isVersionGateExempt(pathname)) return

            const version = readRequestAppVersion(request.headers)
            if (!isVersionBelow(version, config.minAppVersion)) return

            throw new ApiError("app_version_unsupported", {
                message: `This app version is no longer supported. Please update to version ${config.latestAppVersion} or later.`,
                details: {
                    min_app_version: config.minAppVersion,
                    latest_app_version: config.latestAppVersion,
                    store_url: config.storeUrl,
                },
            })
        })
        .as("global")
}
