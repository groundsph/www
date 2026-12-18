export const API_VERSION = "v1"
export const API_PREFIX = `/${API_VERSION}`

export const CLIENT_VERSION_HEADER = "x-client-version"
export const CLIENT_VERSION_HEADERS = [
    CLIENT_VERSION_HEADER,
    "x-app-version",
] as const

export const DEFAULT_MIN_CLIENT_VERSION = "1.0.0"
export const DEFAULT_LATEST_CLIENT_VERSION = "1.0.0"
export const DEFAULT_TIMEZONE = "Asia/Manila"
export const DEFAULT_APP_STORE_URL = "https://apps.apple.com/app/groundsph"

export function apiPath(path: string): string {
    if (path === "" || path === "/") return API_PREFIX
    const withLeadingSlash = path.startsWith("/") ? path : `/${path}`
    if (
        withLeadingSlash === API_PREFIX ||
        withLeadingSlash.startsWith(`${API_PREFIX}/`)
    ) {
        return withLeadingSlash
    }
    return `${API_PREFIX}${withLeadingSlash}`
}

export const versionedPath = apiPath

export interface ParsedVersion {
    major: number
    minor: number
    patch: number
    prerelease: string[]
}

const VERSION_PATTERN =
    /^[vV]?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/

export function parseVersion(value: string): ParsedVersion | null {
    const match = VERSION_PATTERN.exec(value.trim())
    if (!match) return null
    const major = Number(match[1])
    const minor = match[2] === undefined ? 0 : Number(match[2])
    const patch = match[3] === undefined ? 0 : Number(match[3])
    if (![major, minor, patch].every(Number.isSafeInteger)) return null
    const prerelease = match[4] ? match[4].split(".") : []
    return { major, minor, patch, prerelease }
}

function comparePrerelease(a: string[], b: string[]): number {
    if (a.length === 0 && b.length === 0) return 0
    if (a.length === 0) return 1
    if (b.length === 0) return -1
    const count = Math.max(a.length, b.length)
    for (let index = 0; index < count; index += 1) {
        const left = a[index]
        const right = b[index]
        if (left === undefined) return -1
        if (right === undefined) return 1
        const leftNumeric = /^\d+$/.test(left)
        const rightNumeric = /^\d+$/.test(right)
        if (leftNumeric && rightNumeric) {
            const delta = Number(left) - Number(right)
            if (delta !== 0) return delta < 0 ? -1 : 1
        } else if (leftNumeric !== rightNumeric) {
            return leftNumeric ? -1 : 1
        } else if (left !== right) {
            return left < right ? -1 : 1
        }
    }
    return 0
}

export function compareVersions(left: string, right: string): number {
    const a = parseVersion(left)
    const b = parseVersion(right)
    if (!a || !b) {
        throw new Error(`Invalid semantic version: ${!a ? left : right}`)
    }
    if (a.major !== b.major) return a.major < b.major ? -1 : 1
    if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1
    if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1
    return comparePrerelease(a.prerelease, b.prerelease)
}

export function isVersionBelowMinimum(
    version: string,
    minimum: string,
): boolean {
    const parsedVersion = parseVersion(version)
    const parsedMinimum = parseVersion(minimum)
    if (!parsedVersion || !parsedMinimum) return false
    return compareVersions(version, minimum) < 0
}

export function isVersionUnsupported(
    version: string,
    minimum: string,
): boolean {
    const parsedVersion = parseVersion(version)
    if (!parsedVersion) return true
    return isVersionBelowMinimum(version, minimum)
}

export function readRequestAppVersion(headers: Headers): string | null {
    for (const name of CLIENT_VERSION_HEADERS) {
        const value = headers.get(name)?.trim()
        if (value) return value
    }
    return null
}

export function parseAppVersion(
    raw: string | null | undefined,
): ParsedVersion | null {
    if (!raw) return null
    return parseVersion(raw)
}

export function compareAppVersions(
    left: string | ParsedVersion,
    right: string | ParsedVersion,
): number {
    const a = typeof left === "string" ? parseVersion(left) : left
    const b = typeof right === "string" ? parseVersion(right) : right
    if (!a || !b) return 0
    if (a.major !== b.major) return a.major < b.major ? -1 : 1
    if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1
    if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1
    return comparePrerelease(a.prerelease, b.prerelease)
}

export function isVersionBelow(
    version: string | null | undefined,
    minimum: string,
): boolean {
    if (!version) return false
    const parsed = parseVersion(version)
    if (!parsed) return false
    return isVersionBelowMinimum(version, minimum)
}
