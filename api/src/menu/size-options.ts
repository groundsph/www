export interface SizeOption {
    label: string
    price: number
}

export interface ParsedSizeDescription {
    sizeOptions: SizeOption[]
    description: string | null
}

const SIZE = String.raw`\d+(?:\.\d+)?\s?(?:oz|ml)|small|medium|large|regular|tall|grande|venti|short|petite`
const TEMPERATURE = String.raw`hot|iced|cold|warm|blended`
const PRICE = String.raw`(?:₱|php\s*|p\s*)?\d+(?:\.\d+)?`

function titleCase(value: string): string {
    return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase()
}

function parseParenthesisedPairs(clause: string): SizeOption[] | null {
    const pairPattern = new RegExp(
        String.raw`(${SIZE})\s*(?:\(\s*[₱P]?\s*(\d+(?:\.\d+)?)\s*\)|[₱P]?\s*(\d+(?:\.\d+)?))`,
        "gi",
    )
    const options: SizeOption[] = []
    let match: RegExpExecArray | null
    while ((match = pairPattern.exec(clause)) !== null) {
        const price = Number(match[2] ?? match[3])
        if (!Number.isFinite(price)) return null
        options.push({ label: match[1].trim(), price })
    }
    return options.length > 0 ? options : null
}

function cleanLeftoverDescription(raw: string): string | null {
    const cleaned = raw
        .replace(/^[\s,;:•\-–—]+/, "")
        .replace(/[\s,;:•\-–—]+$/, "")
        .replace(/\s+(?:available\s+in|in)$/i, "")
        .replace(/\s{2,}/g, " ")
        .trim()
    return cleaned.length > 0 ? cleaned : null
}

/**
 * Lift size/price text out of a description.
 *
 * Returns null when the text is ordinary prose (nothing is converted). The
 * description is returned cleaned: null when nothing descriptive is left.
 */
export function parseSizeOptionsFromDescription(
    description: string | null | undefined,
    basePrice: number,
): ParsedSizeDescription | null {
    const text = (description ?? "").replace(/\s+/g, " ").trim()
    if (!text) return null

    const onlyMatch = text.match(
        new RegExp(String.raw`^(${TEMPERATURE})?\s*(${SIZE})\s+only$`, "i"),
    )
    if (onlyMatch) {
        const label = [onlyMatch[1] ? titleCase(onlyMatch[1]) : "", onlyMatch[2]]
            .filter(Boolean)
            .join(" ")
        if (Number.isFinite(basePrice) && basePrice > 0) {
            return {
                sizeOptions: [{ label, price: basePrice }],
                description: null,
            }
        }
    }

    const segments = text
        .split(/\s*;\s*/)
        .map((segment) => segment.trim())
        .filter(Boolean)
    const groupOptions: SizeOption[] = []
    const groupPattern = new RegExp(String.raw`^(?:(${TEMPERATURE})\s+)?(.+)$`, "i")
    const pairPattern = new RegExp(String.raw`^(${SIZE})\s+${PRICE}$`, "i")
    let allSegmentsParsed = segments.length > 0
    for (const segment of segments) {
        const groupMatch = segment.match(groupPattern)
        if (!groupMatch) {
            allSegmentsParsed = false
            break
        }
        const temperature = groupMatch[1] ? titleCase(groupMatch[1]) : ""
        const pairs = groupMatch[2].split(/\s*\/\s*/).map((pair) => pair.trim())
        if (pairs.length === 0) {
            allSegmentsParsed = false
            break
        }
        for (const pair of pairs) {
            const pairMatch = pair.match(pairPattern)
            if (!pairMatch) {
                allSegmentsParsed = false
                break
            }
            const priceTail = pair.match(/(\d+(?:\.\d+)?)\s*$/)
            const numeric = priceTail ? Number(priceTail[1]) : Number.NaN
            if (!Number.isFinite(numeric)) {
                allSegmentsParsed = false
                break
            }
            groupOptions.push({
                label: [temperature, pairMatch[1].trim()].filter(Boolean).join(" "),
                price: numeric,
            })
        }
        if (!allSegmentsParsed) break
    }
    if (allSegmentsParsed && groupOptions.length > 0) {
        return { sizeOptions: groupOptions, description: null }
    }

    const tempOnlyPattern = new RegExp(String.raw`^(${TEMPERATURE})\s+${PRICE}$`, "i")
    const tempOptions: SizeOption[] = []
    let tempParsed = segments.length > 0 && segments.length < 4
    for (const segment of segments) {
        const match = segment.match(tempOnlyPattern)
        if (!match) {
            tempParsed = false
            break
        }
        const numeric = Number(segment.replace(/[^\d.,]/g, "").replace(",", ""))
        if (!Number.isFinite(numeric)) {
            tempParsed = false
            break
        }
        tempOptions.push({ label: titleCase(match[1]), price: numeric })
    }
    if (tempParsed && tempOptions.length >= 1) {
        return { sizeOptions: tempOptions, description: null }
    }

    const clausePattern = new RegExp(
        String.raw`(?:available\s+in\s+)?(${SIZE})\s*\(\s*[₱P]?\s*\d+(?:\.\d+)?\s*\)(?:\s*(?:and|&|,|/)\s*(${SIZE})\s*\(\s*[₱P]?\s*\d+(?:\.\d+)?\s*\))*`,
        "i",
    )
    const clauseMatch = text.match(clausePattern)
    if (clauseMatch) {
        const clause = clauseMatch[0]
        const options = parseParenthesisedPairs(clause)
        if (options && options.length >= 2) {
            const remaining = text.replace(clause, "")
            return {
                sizeOptions: options,
                description: cleanLeftoverDescription(remaining),
            }
        }
    }

    return null
}

/**
 * Keep only well-formed size options. A bad entry is dropped instead of
 * failing the whole item.
 */
export function normalizeSizeOptions(raw: unknown): SizeOption[] {
    if (!Array.isArray(raw)) return []
    const options: SizeOption[] = []
    for (const entry of raw) {
        if (!entry || typeof entry !== "object") continue
        const record = entry as Record<string, unknown>
        const label = typeof record.label === "string" ? record.label.trim() : ""
        const rawPrice = record.price
        const price =
            typeof rawPrice === "number"
                ? rawPrice
                : typeof rawPrice === "string" && rawPrice.trim() !== ""
                  ? Number(rawPrice)
                  : Number.NaN
        if (!label) continue
        if (!Number.isFinite(price) || price < 0) continue
        options.push({ label, price })
    }
    return options
}
