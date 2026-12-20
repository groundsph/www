import { createHash } from "node:crypto"

export function strongEtagFor(body: string): string {
    return `"${createHash("sha256").update(body, "utf8").digest("hex")}"`
}

export function ifNoneMatchMatches(
    header: string | null,
    etag: string,
): boolean {
    if (!header) return false
    for (const rawCandidate of header.split(",")) {
        const candidate = rawCandidate.trim()
        if (candidate === "*") return true
        const normalized = candidate.startsWith("W/")
            ? candidate.slice(2).trim()
            : candidate
        if (normalized === etag) return true
    }
    return false
}
