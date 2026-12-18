import type { Difference } from "./types"

const MAX_DIFFERENCES = 100
const MAX_FORMATTED_LENGTH = 240

export function canonicalize(value: unknown): unknown {
    if (value instanceof Date) return value.toISOString()
    if (typeof value === "bigint") return value.toString()
    if (Array.isArray(value)) return value.map(canonicalize)
    if (value !== null && typeof value === "object") {
        const record = value as Record<string, unknown>
        const result: Record<string, unknown> = {}
        for (const key of Object.keys(record).sort()) {
            const entry = record[key]
            if (entry === undefined) continue
            result[key] = canonicalize(entry)
        }
        return result
    }
    return value
}

export function formatValue(value: unknown): string {
    if (value === undefined) return "undefined"
    let formatted: string
    try {
        formatted = JSON.stringify(canonicalize(value)) ?? String(value)
    } catch {
        formatted = String(value)
    }
    if (formatted.length > MAX_FORMATTED_LENGTH) {
        return `${formatted.slice(0, MAX_FORMATTED_LENGTH)}…`
    }
    return formatted
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value)
}

function valuesEqual(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) return true
    return JSON.stringify(canonicalize(a)) === JSON.stringify(canonicalize(b))
}

function walk(
    system: unknown,
    api: unknown,
    path: string,
    differences: Difference[],
): void {
    if (differences.length >= MAX_DIFFERENCES) return
    if (valuesEqual(system, api)) return

    if (Array.isArray(system) && Array.isArray(api)) {
        const length = Math.max(system.length, api.length)
        for (let index = 0; index < length; index += 1) {
            walk(
                system[index],
                api[index],
                path ? `${path}.${index}` : String(index),
                differences,
            )
        }
        return
    }

    if (isRecord(system) && isRecord(api)) {
        const keys = Array.from(
            new Set([...Object.keys(system), ...Object.keys(api)]),
        ).sort()
        for (const key of keys) {
            walk(
                system[key],
                api[key],
                path ? `${path}.${key}` : key,
                differences,
            )
        }
        return
    }

    differences.push({
        path: path || "$",
        system: canonicalize(system),
        api: canonicalize(api),
        systemFormatted: formatValue(system),
        apiFormatted: formatValue(api),
    })
}

export function diffValues(system: unknown, api: unknown): Difference[] {
    const differences: Difference[] = []
    walk(system, api, "", differences)
    return differences
}
