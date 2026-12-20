const NAMED_ENTITIES: Record<string, string> = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: "\"",
    apos: "'",
    nbsp: " ",
}

function decodeEntities(input: string): string {
    return input.replace(
        /&(?:#(\d+)|#x([0-9a-f]+)|([a-z][a-z0-9]+));/gi,
        (match, decimal: string | undefined, hex: string | undefined, named: string | undefined) => {
            if (decimal) {
                const code = Number(decimal)
                return Number.isFinite(code) && code > 0 && code <= 0x10ffff
                    ? String.fromCodePoint(code)
                    : " "
            }
            if (hex) {
                const code = Number.parseInt(hex, 16)
                return Number.isFinite(code) && code > 0 && code <= 0x10ffff
                    ? String.fromCodePoint(code)
                    : " "
            }
            if (named) return NAMED_ENTITIES[named.toLowerCase()] ?? match
            return match
        },
    )
}

/** Strip HTML and Markdown so a tool response never carries markup. */
export function stripMarkup(input: string): string {
    const withoutScripts = input.replace(
        /<(script|style)[^>]*>[\s\S]*?<\/\1>/gi,
        " ",
    )
    const withoutMarkdown = withoutScripts
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/```[\s\S]*?```/g, " ")
        .replace(/`([^`]*)`/g, "$1")
        .replace(/<[^>]*>/g, " ")
        .replace(/\*\*(.*?)\*\*/g, "$1")
        .replace(/__(.*?)__/g, "$1")
        .replace(/~~(.*?)~~/g, "$1")
        .replace(/(^|\s)[#>*_-]{1,6}\s+/g, "$1")
        .replace(/[*_~]/g, "")
    return decodeEntities(withoutMarkdown).replace(/\s+/g, " ").trim()
}

export function truncateText(input: string, maxLength: number): string {
    if (maxLength <= 0) return ""
    if (input.length <= maxLength) return input
    if (maxLength <= 3) return input.slice(0, maxLength)
    return `${input.slice(0, maxLength - 3).trimEnd()}...`
}

export function toPlainText(value: unknown, maxLength: number): string {
    if (typeof value !== "string") return ""
    return truncateText(stripMarkup(value), maxLength)
}

export function toNullablePlainText(
    value: unknown,
    maxLength: number,
): string | null {
    if (typeof value !== "string") return null
    const cleaned = toPlainText(value, maxLength)
    return cleaned.length > 0 ? cleaned : null
}

export function siteUrl(siteBase: string, path: string): string {
    return `${siteBase.replace(/\/+$/, "")}${path}`
}
