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
 * Whether a cafe is open right now in Manila, matching the overnight rule used
 * by the `/v1/cafes?open_now` SQL predicate: today's entry plus, when a day's
 * close time is earlier than its open time, yesterday's entry wrapping past
 * midnight.
 */
export function isCafeOpenNow(
    operatingHours: unknown,
    now: Date = new Date(),
): boolean {
    if (!Array.isArray(operatingHours)) return false
    const shifted = new Date(now.getTime() + MANILA_OFFSET_MS)
    const todayIndex = shifted.getUTCDay()
    const todayKey = DAY_KEYS[todayIndex]
    const yesterdayKey = DAY_KEYS[(todayIndex + 6) % 7]
    const currentMinutes = shifted.getUTCHours() * 60 + shifted.getUTCMinutes()
    const entries = operatingHours as OperatingHourEntry[]

    const findEntry = (dayKey: string | undefined) =>
        entries.find((entry) => entry && entry.day === dayKey)

    const todayEntry = findEntry(todayKey)
    if (todayEntry) {
        if (todayEntry.is_24_hours) return true
        if (!todayEntry.is_closed) {
            const open = parseClock(todayEntry.open)
            const close = parseClock(todayEntry.close)
            if (open !== null && close !== null) {
                const todayOpen =
                    close < open
                        ? currentMinutes >= open
                        : currentMinutes >= open && currentMinutes < close
                if (todayOpen) return true
            }
        }
    }

    const yesterdayEntry = findEntry(yesterdayKey)
    if (yesterdayEntry && !yesterdayEntry.is_closed && !yesterdayEntry.is_24_hours) {
        const open = parseClock(yesterdayEntry.open)
        const close = parseClock(yesterdayEntry.close)
        if (open !== null && close !== null && close < open) {
            return currentMinutes < close
        }
    }
    return false
}


export const WEEKDAY_KEYS = [
    "mon",
    "tue",
    "wed",
    "thu",
    "fri",
    "sat",
    "sun",
] as const

export type WeekdayKey = (typeof WEEKDAY_KEYS)[number]

/**
 * Compact weekly schedule: each weekday maps to `"HH:MM-HH:MM"`, `"24h"`, or
 * `"closed"`. Missing days and malformed entries are `"closed"` so the model
 * never reads an unknown day as open.
 */
export function compactWeeklySchedule(
    operatingHours: unknown,
): Record<WeekdayKey, string> {
    const schedule = Object.fromEntries(
        WEEKDAY_KEYS.map((day) => [day, "closed"]),
    ) as Record<WeekdayKey, string>
    if (!Array.isArray(operatingHours)) return schedule

    for (const rawEntry of operatingHours) {
        const entry = rawEntry as OperatingHourEntry | null
        if (!entry || typeof entry !== "object") continue
        if (typeof entry.day !== "string") continue
        const key = entry.day.trim().toLowerCase().slice(0, 3)
        if (!(WEEKDAY_KEYS as readonly string[]).includes(key)) continue
        const day = key as WeekdayKey
        if (entry.is_24_hours) {
            schedule[day] = "24h"
            continue
        }
        if (entry.is_closed) {
            schedule[day] = "closed"
            continue
        }
        if (
            typeof entry.open === "string" &&
            typeof entry.close === "string" &&
            parseClock(entry.open) !== null &&
            parseClock(entry.close) !== null
        ) {
            schedule[day] = `${entry.open}-${entry.close}`
            continue
        }
        schedule[day] = "closed"
    }
    return schedule
}
