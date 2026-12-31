import { randomUUID } from "node:crypto"
import { Elysia } from "elysia"
import { ApiError, resolveError } from "./errors"
import { buildErrorEnvelope } from "./envelope"

export const DEFAULT_MAX_BODY_BYTES = 10 * 1024 * 1024

export const DEFAULT_ALLOWED_ORIGINS = [
    "https://grounds.ph",
    "https://www.grounds.ph",
    "https://api.grounds.ph",
] as const

const ALLOWED_METHODS = "GET, POST, PUT, PATCH, DELETE, OPTIONS"
const ALLOWED_HEADERS =
    "content-type, authorization, x-request-id, idempotency-key, x-app-version, x-client-version, x-platform, x-device-id, x-visit-token"
const EXPOSED_HEADERS =
    "X-Request-Id, X-Server-Time, Retry-After, RateLimit-Limit, RateLimit-Remaining, RateLimit-Reset, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, Deprecation, Sunset"

export interface ContractOptions {
    allowedOrigins?: readonly string[]
    maxBodyBytes?: number
}

interface RequestMeta {
    requestId: string
    serverTime: string
}

const requestMeta = new WeakMap<Request, RequestMeta>()

type ContractAuthScope = "public" | "private"
const authScopeByRequest = new WeakMap<Request, ContractAuthScope>()

export function setRequestAuthScope(
    request: Request,
    scope: ContractAuthScope,
): void {
    authScopeByRequest.set(request, scope)
}

function getRequestAuthScope(request: Request): ContractAuthScope | undefined {
    return authScopeByRequest.get(request)
}

function hasSessionCookie(request: Request): boolean {
    const cookie = request.headers.get("cookie")
    if (!cookie) return false
    return cookie
        .split(";")
        .map((part) => part.trim())
        .some((part) => /^(?:__Secure-)?better-auth\.session_token=/.test(part))
}

function requestCarriesAuth(request: Request): boolean {
    return request.headers.has("authorization") || hasSessionCookie(request)
}

function isAuthenticatedResponse(request: Request): boolean {
    return getRequestAuthScope(request) === "private" || requestCarriesAuth(request)
}

function applyPrivateCacheHeaders(headers: HeaderBag, request: Request): void {
    if (!isAuthenticatedResponse(request)) return
    if (readHeader(headers, "cache-control") !== undefined) return
    writeHeader(headers, "cache-control", "private, no-store")
    appendVary(headers, "Authorization")
}

export const PUBLIC_READ_CACHE_CONTROL = "public, max-age=60"

export function applyPublicReadCacheHeaders(
    headers: HeaderBag,
    request: Request,
): void {
    if (isAuthenticatedResponse(request)) return
    if (readHeader(headers, "cache-control") !== undefined) return
    writeHeader(headers, "cache-control", PUBLIC_READ_CACHE_CONTROL)
    appendVary(headers, "Authorization")
    appendVary(headers, "Cookie")
}

function getRequestMeta(request: Request): RequestMeta {
    let meta = requestMeta.get(request)
    if (!meta) {
        meta = {
            requestId: randomUUID(),
            serverTime: new Date().toISOString(),
        }
        requestMeta.set(request, meta)
    }
    return meta
}

export function getRequestServerTime(request: Request): string {
    return getRequestMeta(request).serverTime
}

export type HeaderBag = Record<string, string | number | undefined>

function readHeader(headers: HeaderBag, name: string): string | undefined {
    const direct = headers[name]
    if (direct !== undefined) return String(direct)
    const match = Object.keys(headers).find((key) => key.toLowerCase() === name)
    const value = match ? headers[match] : undefined
    return value === undefined ? undefined : String(value)
}

function writeHeader(headers: HeaderBag, name: string, value: string): void {
    const match = Object.keys(headers).find((key) => key.toLowerCase() === name)
    if (match && match !== name) delete headers[match]
    headers[name] = value
}

function appendVary(headers: HeaderBag, token: string): void {
    const existing = readHeader(headers, "vary")
    const tokens = existing
        ? existing
              .split(",")
              .map((part) => part.trim())
              .filter(Boolean)
        : []
    if (!tokens.some((part) => part.toLowerCase() === token.toLowerCase())) {
        tokens.push(token)
    }
    writeHeader(headers, "vary", tokens.join(", "))
}

export function parseAllowedOrigins(
    raw = process.env.CORS_ALLOWED_ORIGINS,
): string[] {
    if (raw === undefined) return [...DEFAULT_ALLOWED_ORIGINS]
    return raw
        .split(",")
        .map((origin) => origin.trim())
        .filter((origin) => origin.length > 0)
}

function applyResponseHeaders(
    headers: HeaderBag,
    request: Request,
    meta: RequestMeta,
    allowedOrigins: readonly string[],
): void {
    writeHeader(headers, "x-request-id", meta.requestId)
    writeHeader(headers, "x-server-time", meta.serverTime)

    const origin = request.headers.get("origin")
    if (!origin) return

    appendVary(headers, "Origin")
    if (allowedOrigins.includes(origin)) {
        writeHeader(headers, "access-control-allow-origin", origin)
        writeHeader(headers, "access-control-allow-credentials", "true")
        writeHeader(headers, "access-control-expose-headers", EXPOSED_HEADERS)
    }
}

function isPreflight(request: Request): boolean {
    return (
        request.method === "OPTIONS" &&
        request.headers.has("origin") &&
        request.headers.has("access-control-request-method")
    )
}

async function enforceBodyLimit(request: Request, maxBodyBytes: number): Promise<void> {
    if (!Number.isFinite(maxBodyBytes) || maxBodyBytes < 0) return

    const contentLength = request.headers.get("content-length")
    if (contentLength !== null) {
        const length = Number(contentLength)
        if (Number.isFinite(length) && length > maxBodyBytes) {
            throw new ApiError("payload_too_large")
        }
        return
    }

    if (request.method === "GET" || request.method === "HEAD" || request.body === null) {
        return
    }

    const reader = request.clone().body?.getReader()
    if (!reader) return
    let total = 0
    try {
        for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            total += value?.byteLength ?? 0
            if (total > maxBodyBytes) {
                await reader.cancel().catch(() => undefined)
                throw new ApiError("payload_too_large")
            }
        }
    } finally {
        reader.releaseLock()
    }
}

export function contractPlugin(options: ContractOptions = {}) {
    const allowedOrigins = options.allowedOrigins
        ? [...options.allowedOrigins]
        : parseAllowedOrigins()
    const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES

    return new Elysia({ name: "grounds-contract" })
        .onRequest(async ({ request, set }) => {
            const meta = getRequestMeta(request)
            applyResponseHeaders(set.headers, request, meta, allowedOrigins)

            if (isPreflight(request)) {
                const origin = request.headers.get("origin") ?? ""
                if (allowedOrigins.includes(origin)) {
                    appendVary(set.headers, "Access-Control-Request-Method")
                    appendVary(set.headers, "Access-Control-Request-Headers")
                    writeHeader(set.headers, "access-control-allow-methods", ALLOWED_METHODS)
                    writeHeader(set.headers, "access-control-allow-headers", ALLOWED_HEADERS)
                    writeHeader(set.headers, "access-control-max-age", "600")
                }
                return new Response(null, { status: 204 })
            }

            await enforceBodyLimit(request, maxBodyBytes)
        })
        .onAfterHandle(({ request, set }) => {
            applyPrivateCacheHeaders(set.headers, request)
        })
        .onError(({ request, set, error }) => {
            const meta = getRequestMeta(request)
            applyResponseHeaders(set.headers, request, meta, allowedOrigins)
            applyPrivateCacheHeaders(set.headers, request)

            const resolved = resolveError(error)
            set.status = resolved.publicError.status
            for (const [key, value] of Object.entries(resolved.publicError.headers)) {
                writeHeader(set.headers, key.toLowerCase(), value)
            }
            if (resolved.shouldLog) {
                const detail = error instanceof Error ? error.stack ?? error.message : String(error)
                console.error(`[api] ${meta.requestId} request failed: ${detail.slice(0, 2000)}`)
            }
            return buildErrorEnvelope(resolved.publicError, meta.requestId, meta.serverTime)
        })
        .as("global")
}
