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
    headers: Record<string, string | number | undefined>,
    entry: Pick<DeprecationEntry, "sunset_at">,
): void {
    headers.deprecation = "true"
    headers.sunset = sunsetHeader(entry)
}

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
    return {
        endpoint,
        method,
        ...resolveDeprecationSpec(declaration),
    }
}

export function routeDeprecationEntry(
    route: Pick<RouteRecord, "method" | "path">,
    spec: DeprecationSpec,
): DeprecationEntry {
    return {
        endpoint: apiPath(route.path),
        method: route.method.toUpperCase(),
        ...resolveDeprecationSpec(spec),
    }
}

export function collectDeprecations(
    routes: readonly RouteRecord[],
    declared: readonly DeclaredDeprecation[] = [],
): DeprecationEntry[] {
    const entries = new Map<string, DeprecationEntry>()
    const add = (entry: DeprecationEntry) => {
        entries.set(`${entry.method}:${entry.endpoint}`, entry)
    }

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
