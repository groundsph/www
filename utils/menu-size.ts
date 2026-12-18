/**
 * Size options on menu items.
 *
 * A menu item's `size_options` is a flat list of `{ label, price }` pairs where
 * `price` is the total price for that size (not a surcharge). Descriptions on
 * older / OCR-scanned items sometimes carry that information as text
 * ("Hot 12oz 190 / 16oz 210; Iced 16oz 200 / 22oz 220"); the parser below lifts
 * it into structured size options and cleans the description.
 */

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

/** "16oz (155.00)" / "16oz 155" style pairs inside a pricing clause. */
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

    // 1. Single size only, e.g. "Hot 12oz only" — the item's base price is that size.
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

    // 2. Temperature groups with sizes, e.g.
    //    "Hot 12oz 190 / 16oz 210; Iced 16oz 200 / 22oz 220"
    const segments = text
        .split(/\s*;\s*/)
        .map((segment) => segment.trim())
        .filter(Boolean)
    const groupOptions: SizeOption[] = []
    const groupPattern = new RegExp(
        String.raw`^(?:(${TEMPERATURE})\s+)?(.+)$`,
        "i",
    )
    const pairPattern = new RegExp(
        String.raw`^(${SIZE})\s+${PRICE}$`,
        "i",
    )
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

    // 3. Temperature-only pricing, e.g. "Hot 130; Iced 150"
    const tempOnlyPattern = new RegExp(
        String.raw`^(${TEMPERATURE})\s+${PRICE}$`,
        "i",
    )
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
    if (tempParsed && tempOptions.length >= 2) {
        return { sizeOptions: tempOptions, description: null }
    }
    if (tempParsed && tempOptions.length === 1) {
        return { sizeOptions: tempOptions, description: null }
    }

    // 4. Sizes with prices in parentheses, e.g.
    //    "Available in 16oz (220.00) and 22oz (240.00)"
    //    "Cooler, available in 16oz (155.00) and 22oz (170.00)"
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

/** Compact one-line summary, e.g. "Hot 12oz ₱190 · Iced 16oz ₱200". */
export function formatSizeOptionsSummary(
    sizeOptions: readonly SizeOption[] | null | undefined,
): string {
    if (!sizeOptions || sizeOptions.length === 0) return ""
    return sizeOptions
        .map((size) => `${size.label} ₱${Math.round(size.price)}`)
        .join(" · ")
}
