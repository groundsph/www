const VERSION_PATTERN = /^\s*v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/

export type ParsedVersion = [number, number, number]

export function parseAppVersion(raw: string | null | undefined): ParsedVersion | null {
    if (!raw) return null
    const match = VERSION_PATTERN.exec(raw)
    if (!match) return null
    return [
        Number(match[1]),
        Number(match[2] ?? 0),
        Number(match[3] ?? 0),
    ]
}

export function compareAppVersions(
    left: string | ParsedVersion,
    right: string | ParsedVersion,
): number {
    const a = typeof left === "string" ? parseAppVersion(left) : left
    const b = typeof right === "string" ? parseAppVersion(right) : right
    if (!a || !b) return 0
    for (let index = 0; index < 3; index += 1) {
        if (a[index] !== b[index]) return a[index] < b[index] ? -1 : 1
    }
    return 0
}

export function isVersionBelow(
    version: string | null | undefined,
    minimum: string,
): boolean {
    const parsed = parseAppVersion(version)
    const min = parseAppVersion(minimum)
    if (!parsed || !min) return false
    return compareAppVersions(parsed, min) < 0
}

export function readRequestAppVersion(headers: Headers): string | null {
    const value =
        headers.get("x-app-version") ?? headers.get("x-client-version")
    return value?.trim() || null
}

const VERSION_GATE_EXEMPT_PATHS = new Set([
    "/healthz",
    "/readyz",
    "/v1/platform/meta",
    "/v1/platform/status",
    "/v1/platform/health",
    "/v1/platform/readyz",
    "/v1/platform/deprecations",
    "/v1/platform/client-errors",
])

export function isVersionGateExempt(pathname: string): boolean {
    return VERSION_GATE_EXEMPT_PATHS.has(pathname)
}
