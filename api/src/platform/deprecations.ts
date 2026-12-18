export interface DeprecationEntry {
    readonly id: string
    readonly method: string
    readonly path: string
    readonly deprecated_at: string
    readonly sunset: string
    readonly replacement: string | null
    readonly description: string
}

export const DEPRECATIONS: readonly DeprecationEntry[] = [
    {
        id: "unversioned-healthz",
        method: "GET",
        path: "/healthz",
        deprecated_at: "2026-12-11T00:00:00.000Z",
        sunset: "2027-12-11T00:00:00.000Z",
        replacement: "/v1/platform/health",
        description:
            "The unversioned liveness endpoint is kept for the container health check; public clients use /v1/platform/health.",
    },
    {
        id: "unversioned-readyz",
        method: "GET",
        path: "/readyz",
        deprecated_at: "2026-12-11T00:00:00.000Z",
        sunset: "2027-12-11T00:00:00.000Z",
        replacement: "/v1/platform/readyz",
        description:
            "The unversioned readiness endpoint is kept for deployment checks; public clients use /v1/platform/readyz.",
    },
]

type HeaderBag = Record<string, string | number | undefined>

function writeHeader(headers: HeaderBag, name: string, value: string): void {
    const match = Object.keys(headers).find(
        (key) => key.toLowerCase() === name.toLowerCase(),
    )
    if (match && match !== name) delete headers[match]
    headers[name] = value
}

export function findDeprecation(
    method: string,
    pathname: string,
): DeprecationEntry | undefined {
    const normalizedMethod = method.toUpperCase()
    return DEPRECATIONS.find(
        (entry) =>
            entry.method === normalizedMethod &&
            entry.path === pathname,
    )
}

export function applyDeprecationHeaders(
    method: string,
    pathname: string,
    headers: HeaderBag,
): void {
    const entry = findDeprecation(method, pathname)
    if (!entry) return
    writeHeader(headers, "deprecation", "true")
    writeHeader(headers, "sunset", new Date(entry.sunset).toUTCString())
}

export function listDeprecations(): DeprecationEntry[] {
    return DEPRECATIONS.map((entry) => ({ ...entry }))
}
