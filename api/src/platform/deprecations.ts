import type { HeaderBag } from "../contract"
import { apiPath } from "./version"

export const DEPRECATION_DETAIL_KEY = "x-grounds-deprecated"
export const MIN_DEPRECATION_WINDOW_MS = 365 * 24 * 60 * 60 * 1000

export interface DeprecationSpec {
    deprecated_at?: string | Date
    deprecatedAt?: string | Date
    sunset_at?: string | Date
    sunsetAt?: string | Date
    replacement?: string | null
    message?: string
}

export interface DeclaredDeprecation extends DeprecationSpec {
    endpoint: string
    method?: string
}

export interface ResolvedDeprecationSpec {
    deprecated_at: string
    sunset_at: string
    replacement: string | null
    message?: string
}

export interface DeprecationEntry extends ResolvedDeprecationSpec {
    endpoint: string
    method: string
    id: string
    path: string
    sunset: string
    description: string
}

export interface RouteRecord {
    method: string
    path: string
    hooks?: {
        detail?: Record<string, unknown>
    }
}

function toDate(value: string | Date): Date {
    const date = value instanceof Date ? value : new Date(value)
    if (Number.isNaN(date.getTime())) {
        throw new Error(`Invalid deprecation date: ${String(value)}`)
    }
    return date
}

export function resolveDeprecationSpec(
    spec: DeprecationSpec = {},
    now: Date = new Date(),
): ResolvedDeprecationSpec {
    const deprecatedRaw = spec.deprecated_at ?? spec.deprecatedAt
    const deprecatedAt = deprecatedRaw === undefined ? now : toDate(deprecatedRaw)
    const sunsetRaw = spec.sunset_at ?? spec.sunsetAt
    const sunsetAt =
        sunsetRaw === undefined
            ? new Date(deprecatedAt.getTime() + MIN_DEPRECATION_WINDOW_MS)
            : toDate(sunsetRaw)
    const resolved: ResolvedDeprecationSpec = {
        deprecated_at: deprecatedAt.toISOString(),
        sunset_at: sunsetAt.toISOString(),
        replacement: spec.replacement ?? null,
    }
    if (spec.message !== undefined) resolved.message = spec.message
    return resolved
}

export function sunsetHeader(entry: Pick<DeprecationEntry, "sunset_at">): string {
    return new Date(entry.sunset_at).toUTCString()
}

export function applyDeprecationHeaders(
    headers: HeaderBag,
    entry: Pick<DeprecationEntry, "sunset_at">,
): void {
    headers.deprecation = "true"
    headers.sunset = sunsetHeader(entry)
}

function withCompatibilityFields(
    entry: Omit<
        DeprecationEntry,
        "id" | "path" | "sunset" | "description"
    >,
): DeprecationEntry {
    const description =
        entry.message ??
        (entry.replacement
            ? `Deprecated; use ${entry.replacement} instead.`
            : "Deprecated.")
    return {
        ...entry,
        id: `${entry.method.toLowerCase()}:${entry.endpoint}`,
        path: entry.endpoint,
        sunset: entry.sunset_at,
        description,
    }
}

export const DEPRECATIONS: readonly DeprecationEntry[] = [
    {
        id: "unversioned-healthz",
        method: "GET",
        path: "/healthz",
        endpoint: "/healthz",
        deprecated_at: "2026-12-11T00:00:00.000Z",
        sunset_at: "2027-12-11T00:00:00.000Z",
        sunset: "2027-12-11T00:00:00.000Z",
        replacement: "/v1/platform/health",
        description:
            "The unversioned liveness endpoint is kept for the container health check; public clients use /v1/platform/health.",
        message:
            "Use /v1/platform/health instead of the unversioned liveness endpoint.",
    },
    {
        id: "unversioned-readyz",
        method: "GET",
        path: "/readyz",
        endpoint: "/readyz",
        deprecated_at: "2026-12-11T00:00:00.000Z",
        sunset_at: "2027-12-11T00:00:00.000Z",
        sunset: "2027-12-11T00:00:00.000Z",
        replacement: "/v1/platform/readyz",
        description:
            "The unversioned readiness endpoint is kept for deployment checks; public clients use /v1/platform/readyz.",
        message:
            "Use /v1/platform/readyz instead of the unversioned readiness endpoint.",
    },
]

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

export function matchesEndpoint(endpoint: string, pathname: string): boolean {
    if (endpoint === pathname) return true
    const normalized = apiPath(endpoint)
    if (normalized === pathname) return true
    const pattern = normalized
        .split("/")
        .map((segment) => {
            if (/^:[A-Za-z0-9_]+$/.test(segment)) return "[^/]+"
            if (segment === "*") return ".*"
            return escapeRegExp(segment)
        })
        .join("/")
    return new RegExp(`^${pattern}$`).test(pathname)
}

export function normalizeDeclaredDeprecation(
    declaration: DeclaredDeprecation,
): DeprecationEntry {
    const endpoint = apiPath(declaration.endpoint)
    const method = (declaration.method ?? "*").toUpperCase()
    return withCompatibilityFields({
        endpoint,
        method,
        ...resolveDeprecationSpec(declaration),
    })
}

export function routeDeprecationEntry(
    route: Pick<RouteRecord, "method" | "path">,
    spec: DeprecationSpec,
): DeprecationEntry {
    return withCompatibilityFields({
        endpoint: apiPath(route.path),
        method: route.method.toUpperCase(),
        ...resolveDeprecationSpec(spec),
    })
}

export function findDeprecation(
    method: string,
    pathname: string,
): DeprecationEntry | undefined {
    const normalizedMethod = method.toUpperCase()
    return DEPRECATIONS.find(
        (entry) => entry.method === normalizedMethod && entry.path === pathname,
    )
}

export function listDeprecations(): DeprecationEntry[] {
    return DEPRECATIONS.map((entry) => ({ ...entry }))
}

export function collectDeprecations(
    routes: readonly RouteRecord[],
    declared: readonly DeclaredDeprecation[] = [],
): DeprecationEntry[] {
    const entries = new Map<string, DeprecationEntry>()
    const add = (entry: DeprecationEntry) => {
        entries.set(`${entry.method}:${entry.endpoint}`, entry)
    }

    for (const entry of DEPRECATIONS) add({ ...entry })

    for (const declaration of declared) {
        add(normalizeDeclaredDeprecation(declaration))
    }

    for (const route of routes) {
        const detail = route.hooks?.detail
        const spec = detail?.[DEPRECATION_DETAIL_KEY]
        if (!spec || typeof spec !== "object") continue
        add(routeDeprecationEntry(route, spec as DeprecationSpec))
    }

    return [...entries.values()].sort(
        (a, b) =>
            a.endpoint.localeCompare(b.endpoint) ||
            a.method.localeCompare(b.method),
    )
}
