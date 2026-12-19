const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000

const DAY_KEYS = [
    "sun",
    "mon",
    "tue",
    "wed",
    "thu",
    "fri",
    "sat",
] as const

interface OperatingHourEntry {
    day?: string
    open?: string
    close?: string
    is_closed?: boolean
    is_24_hours?: boolean
}

function parseClock(value: string | undefined): number | null {
    if (!value) return null
    const [hours, minutes] = value.split(":").map(Number)
    if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null
    return hours * 60 + minutes
}

/**
 * Whether a cafe is open right now in Manila, matching the System's rule
 * (`isCafeOpenNow`) without importing System code into the API image.
 */
export function isCafeOpenNow(
    operatingHours: unknown,
    now: Date = new Date(),
): boolean {
    if (!Array.isArray(operatingHours)) return false
    const shifted = new Date(now.getTime() + MANILA_OFFSET_MS)
    const todayKey = DAY_KEYS[shifted.getUTCDay()]
    const currentMinutes = shifted.getUTCHours() * 60 + shifted.getUTCMinutes()

    const todayEntry = (operatingHours as OperatingHourEntry[]).find(
        (entry) => entry && entry.day === todayKey,
    )
    if (!todayEntry) return false
    if (todayEntry.is_24_hours) return true
    if (todayEntry.is_closed) return false

    const open = parseClock(todayEntry.open)
    let close = parseClock(todayEntry.close)
    if (open === null || close === null) return false
    if (close < open) close += 24 * 60
    return currentMinutes >= open && currentMinutes < close
}
