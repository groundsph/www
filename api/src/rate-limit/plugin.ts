import { Elysia } from "elysia"
import { ApiError } from "../contract/errors"
import { buildRateLimitHeaders } from "./headers"
import { DatabaseRateLimitStore, type RateLimitStore } from "./store"
import {
    identityFromContext,
    rateLimitScopeFromPath,
    resolveRateLimitSubject,
    type RateLimitIdentity,
    type RateLimitIdentityContext,
} from "./subject"

export type RateLimitCode = "rate_limited" | "quota_exhausted"

export interface RateLimitRule {
    limit?: number
    windowMs?: number
    scope?: string
    code?: RateLimitCode
}

export interface RateLimitPluginOptions {
    store?: RateLimitStore
    connectionString?: string
    defaultRule?: RateLimitRule
    resolveIdentity?: (
        context: RateLimitIdentityContext,
    ) => RateLimitIdentity | Promise<RateLimitIdentity>
}

export const DEFAULT_RATE_LIMIT = {
    limit: 100,
    windowMs: 60_000,
    code: "rate_limited" as RateLimitCode,
}

interface ResolvedRule {
    limit: number
    windowMs: number
    scope?: string
    code: RateLimitCode
}

function normalizeRule(rule: RateLimitRule, defaults: ResolvedRule): ResolvedRule {
    const limit = rule.limit ?? defaults.limit
    const windowMs = rule.windowMs ?? defaults.windowMs
    const code = rule.code ?? defaults.code
    if (!Number.isInteger(limit) || limit <= 0) {
        throw new Error("Rate limit must be a positive integer")
    }
    if (!Number.isFinite(windowMs) || windowMs <= 0) {
        throw new Error("Rate limit window must be positive")
    }
    if (code !== "rate_limited" && code !== "quota_exhausted") {
        throw new Error(`Unknown rate limit code: ${String(code)}`)
    }
    return {
        limit,
        windowMs,
        scope: rule.scope ?? defaults.scope,
        code,
    }
}

export function rateLimitPlugin(options: RateLimitPluginOptions = {}) {
    const store =
        options.store ??
        new DatabaseRateLimitStore({ connectionString: options.connectionString })
    const defaults: ResolvedRule = {
        limit: options.defaultRule?.limit ?? DEFAULT_RATE_LIMIT.limit,
        windowMs: options.defaultRule?.windowMs ?? DEFAULT_RATE_LIMIT.windowMs,
        scope: options.defaultRule?.scope,
        code: options.defaultRule?.code ?? DEFAULT_RATE_LIMIT.code,
    }
    const resolveIdentity =
        options.resolveIdentity ??
        ((context: RateLimitIdentityContext) => identityFromContext(context))

    return new Elysia({ name: "grounds-rate-limit" }).macro({
        rateLimit: (rule: RateLimitRule | boolean) => {
            if (rule === false) return {}
            const resolved = normalizeRule(rule === true ? {} : rule, defaults)
            return {
                async beforeHandle(context) {
                    const request = context.request
                    const identity = await resolveIdentity(
                        context as unknown as RateLimitIdentityContext,
                    )
                    const subject = resolveRateLimitSubject(request, identity)
                    const pathname = new URL(request.url).pathname
                    const scope = resolved.scope ?? rateLimitScopeFromPath(pathname)
                    const result = await store.consume({
                        bucketKey: `${scope}:${subject.key}`,
                        scope,
                        subjectType: subject.type,
                        subjectId: subject.id,
                        limit: resolved.limit,
                        windowMs: resolved.windowMs,
                    })
                    const headers = buildRateLimitHeaders(result)
                    Object.assign(
                        context.set.headers as Record<string, string>,
                        headers,
                    )
                    if (!result.allowed) {
                        throw new ApiError(resolved.code, {
                            headers,
                            retryAfterSeconds: result.resetSeconds,
                        })
                    }
                },
            }
        },
    })
}
