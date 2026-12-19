import { parse } from "tldts"
import { queryRows } from "./database"

export interface CafeAnalytics {
    totalViews: number
    uniqueVisitors: number
    periodStart: string
    periodEnd: string
    viewsByDay: {
        date: string
        views: number
        uniqueVisitors: number
    }[]
    deviceBreakdown: {
        mobile: number
        desktop: number
        tablet: number
    }
    topReferrers: {
        referrer: string
        count: number
    }[]
}

export const ANALYTICS_EXPORT_PERIODS = [7, 30, 90] as const
export type AnalyticsExportPeriod = (typeof ANALYTICS_EXPORT_PERIODS)[number]

interface PageViewRow {
    visitor_id: string | null
    viewed_at: Date | string
    referrer: string | null
    device_type: string | null
}

function isoDateKey(value: Date): string {
    return value.toISOString().split("T")[0]!
}

/**
 * Per-cafe page-view analytics.
 *
 * Mirrors the website's `getCafeAnalytics` calculation exactly: the window
 * starts `days` before now and ends now (inclusive of both bounds), so
 * `viewsByDay` holds `days + 1` zero-filled UTC days. Per-day unique visitors
 * come from a visitor-id set; top referrers are the top five display domains,
 * with `grounds.ph` renamed to `Internal` and localhost skipped.
 */
export async function getCafeAnalyticsForCafe(
    cafeId: string,
    days = 30,
): Promise<CafeAnalytics> {
    const endDate = new Date()
    const startDate = new Date()
    startDate.setDate(startDate.getDate() - days)

    const startStr = startDate.toISOString()
    const endStr = endDate.toISOString()

    const pageViews = await queryRows<PageViewRow>(
        `SELECT visitor_id, viewed_at, referrer, device_type
           FROM cafe_page_views
          WHERE cafe_id = $1
            AND viewed_at >= $2
            AND viewed_at <= $3`,
        [cafeId, startDate, endDate],
    )

    const uniqueVisitorIds = new Set(
        pageViews.map((view) => view.visitor_id).filter(Boolean),
    )

    const viewsByDayMap = new Map<string, { views: number; visitors: Set<string> }>()
    for (let day = new Date(startDate); day <= endDate; day.setDate(day.getDate() + 1)) {
        viewsByDayMap.set(isoDateKey(day), { views: 0, visitors: new Set() })
    }

    for (const view of pageViews) {
        const viewedAt =
            view.viewed_at instanceof Date ? view.viewed_at : new Date(view.viewed_at)
        if (Number.isNaN(viewedAt.getTime())) continue
        const dateKey = isoDateKey(viewedAt)
        const dayData = viewsByDayMap.get(dateKey)
        if (!dayData) continue
        dayData.views += 1
        if (view.visitor_id) dayData.visitors.add(view.visitor_id)
    }

    const viewsByDay = Array.from(viewsByDayMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, data]) => ({
            date,
            views: data.views,
            uniqueVisitors: data.visitors.size,
        }))

    const deviceBreakdown = { mobile: 0, desktop: 0, tablet: 0 }
    for (const view of pageViews) {
        const device = view.device_type as keyof typeof deviceBreakdown
        if (device && deviceBreakdown[device] !== undefined) {
            deviceBreakdown[device] += 1
        }
    }

    const referrerCounts = new Map<string, number>()
    for (const view of pageViews) {
        if (!view.referrer) continue
        try {
            const url = new URL(view.referrer)
            const parsed = parse(url.hostname)
            const domain = parsed.domain || url.hostname
            if (domain.includes("localhost")) continue
            const displayName = domain === "grounds.ph" ? "Internal" : domain
            referrerCounts.set(displayName, (referrerCounts.get(displayName) ?? 0) + 1)
        } catch {
            referrerCounts.set(view.referrer, (referrerCounts.get(view.referrer) ?? 0) + 1)
        }
    }

    const topReferrers = Array.from(referrerCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([referrer, count]) => ({ referrer, count }))

    return {
        totalViews: pageViews.length,
        uniqueVisitors: uniqueVisitorIds.size,
        periodStart: startStr,
        periodEnd: endStr,
        viewsByDay,
        deviceBreakdown,
        topReferrers,
    }
}

function escapeCsv(value: string | number): string {
    const text = String(value)
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/**
 * Export the same daily CSV the website's `exportCafeAnalyticsCSV` produces:
 * the last `days` rows of the inclusive window, so the file has exactly `days`
 * data rows rather than also carrying the window's oldest partial day.
 */
export function buildCafeAnalyticsCsv(
    analytics: CafeAnalytics,
    days: AnalyticsExportPeriod,
): string {
    const window = analytics.viewsByDay.slice(-days)
    const rows = window.map((point) =>
        [point.date, point.views, point.uniqueVisitors].map(escapeCsv).join(","),
    )
    return ["date,views,unique_visitors", ...rows].join("\n")
}
