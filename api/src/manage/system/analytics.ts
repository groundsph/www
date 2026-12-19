import { and, eq, gte, inArray, lte } from "drizzle-orm"
import { parse } from "tldts"
import { db } from "@/db"
import { cafePageViews, cafes } from "@/db/schema"

export interface SiteAnalytics {
    totalViews: number
    uniqueVisitors: number
    avgViewsPerDay: number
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
    topCafes: {
        cafeId: string
        cafeName: string
        cafeSlug: string
        views: number
        uniqueVisitors: number
    }[]
}

export interface CafeAnalyticsSummary {
    cafeId: string
    cafeName: string
    cafeSlug: string
    thumbnail: string | null
    region: string
    totalViews: number
    uniqueVisitors: number
    viewsLastWeek: number
    trend: "up" | "down" | "stable"
    isChain: boolean
}

/**
 * Site-wide analytics aggregated from all cafe page views. Mirrors the
 * website's `getSiteAnalytics` calculation.
 */
export async function getSiteAnalytics(
    days: number = 30,
): Promise<SiteAnalytics> {
    const endDate = new Date()
    const startDate = new Date()
    startDate.setDate(startDate.getDate() - days)

    const startStr = startDate.toISOString()
    const endStr = endDate.toISOString()

    const pageViews = await db
        .select({
            cafeId: cafePageViews.cafeId,
            visitorId: cafePageViews.visitorId,
            viewedAt: cafePageViews.viewedAt,
            referrer: cafePageViews.referrer,
            deviceType: cafePageViews.deviceType,
        })
        .from(cafePageViews)
        .where(
            and(
                gte(cafePageViews.viewedAt, startDate),
                lte(cafePageViews.viewedAt, endDate),
            ),
        )

    if (!pageViews || pageViews.length === 0) {
        return {
            totalViews: 0,
            uniqueVisitors: 0,
            avgViewsPerDay: 0,
            periodStart: startStr,
            periodEnd: endStr,
            viewsByDay: [],
            deviceBreakdown: { mobile: 0, desktop: 0, tablet: 0 },
            topReferrers: [],
            topCafes: [],
        }
    }

    const uniqueVisitorIds = new Set(
        pageViews.map((view) => view.visitorId).filter(Boolean),
    )

    const viewsByDayMap = new Map<
        string,
        { views: number; visitors: Set<string> }
    >()
    for (let day = new Date(startDate); day <= endDate; day.setDate(day.getDate() + 1)) {
        const dateKey = day.toISOString().split("T")[0]!
        viewsByDayMap.set(dateKey, { views: 0, visitors: new Set() })
    }

    const cafeViewsMap = new Map<
        string,
        { views: number; visitors: Set<string> }
    >()

    for (const view of pageViews) {
        const dateKey = view.viewedAt!.toISOString().split("T")[0]!
        const dayData = viewsByDayMap.get(dateKey)
        if (dayData) {
            dayData.views++
            if (view.visitorId) dayData.visitors.add(view.visitorId)
        }

        const cafeId = view.cafeId
        if (!cafeViewsMap.has(cafeId)) {
            cafeViewsMap.set(cafeId, { views: 0, visitors: new Set() })
        }
        const cafeData = cafeViewsMap.get(cafeId)!
        cafeData.views++
        if (view.visitorId) cafeData.visitors.add(view.visitorId)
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
        const device = view.deviceType as keyof typeof deviceBreakdown
        if (device && deviceBreakdown[device] !== undefined) {
            deviceBreakdown[device]++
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
            referrerCounts.set(
                displayName,
                (referrerCounts.get(displayName) || 0) + 1,
            )
        } catch {
            referrerCounts.set(
                view.referrer,
                (referrerCounts.get(view.referrer) || 0) + 1,
            )
        }
    }

    const topReferrers = Array.from(referrerCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([referrer, count]) => ({ referrer, count }))

    const topCafeIds = Array.from(cafeViewsMap.entries())
        .sort((a, b) => b[1].views - a[1].views)
        .slice(0, 10)
        .map(([id]) => id)

    const cafeRows = await db
        .select({ id: cafes.id, name: cafes.name, slug: cafes.slug })
        .from(cafes)
        .where(inArray(cafes.id, topCafeIds))
    const cafeMap = new Map(cafeRows.map((cafe) => [cafe.id, cafe]))

    const topCafes = topCafeIds
        .filter((id) => cafeMap.has(id))
        .map((id) => {
            const cafe = cafeMap.get(id)!
            const data = cafeViewsMap.get(id)!
            return {
                cafeId: id,
                cafeName: cafe.name,
                cafeSlug: cafe.slug,
                views: data.views,
                uniqueVisitors: data.visitors.size,
            }
        })

    const avgViewsPerDay = days > 0 ? pageViews.length / days : 0

    return {
        totalViews: pageViews.length,
        uniqueVisitors: uniqueVisitorIds.size,
        avgViewsPerDay: Math.round(avgViewsPerDay * 10) / 10,
        periodStart: startStr,
        periodEnd: endStr,
        viewsByDay,
        deviceBreakdown,
        topReferrers,
        topCafes,
    }
}

/**
 * Analytics summary for every published cafe. Mirrors the website's
 * `getCafeAnalyticsSummary` calculation.
 */
export async function getCafeAnalyticsSummary(): Promise<CafeAnalyticsSummary[]> {
    const lastWeekStart = new Date()
    lastWeekStart.setDate(lastWeekStart.getDate() - 7)
    const twoWeeksAgoStart = new Date()
    twoWeeksAgoStart.setDate(twoWeeksAgoStart.getDate() - 14)

    const pageViews = await db
        .select({
            cafeId: cafePageViews.cafeId,
            visitorId: cafePageViews.visitorId,
            viewedAt: cafePageViews.viewedAt,
        })
        .from(cafePageViews)
        .where(gte(cafePageViews.viewedAt, twoWeeksAgoStart))

    const publishedCafes = await db
        .select({
            id: cafes.id,
            name: cafes.name,
            slug: cafes.slug,
            thumbnail: cafes.thumbnail,
            region: cafes.region,
            isChain: cafes.isChain,
        })
        .from(cafes)
        .where(eq(cafes.isPublished, true))
        .orderBy(cafes.name)

    if (!publishedCafes.length) return []

    const cafeStats = new Map<
        string,
        {
            totalViews: number
            visitors: Set<string>
            viewsLastWeek: number
            viewsPreviousWeek: number
        }
    >()

    for (const cafe of publishedCafes) {
        cafeStats.set(cafe.id, {
            totalViews: 0,
            visitors: new Set(),
            viewsLastWeek: 0,
            viewsPreviousWeek: 0,
        })
    }

    for (const view of pageViews) {
        const stats = cafeStats.get(view.cafeId)
        if (!stats) continue
        const viewDate = view.viewedAt!
        stats.totalViews++
        if (view.visitorId) stats.visitors.add(view.visitorId)
        if (viewDate >= lastWeekStart) {
            stats.viewsLastWeek++
        } else {
            stats.viewsPreviousWeek++
        }
    }

    return publishedCafes
        .map((cafe) => {
            const stats = cafeStats.get(cafe.id)!
            let trend: "up" | "down" | "stable" = "stable"
            if (stats.viewsLastWeek > stats.viewsPreviousWeek) {
                trend = "up"
            } else if (stats.viewsLastWeek < stats.viewsPreviousWeek) {
                trend = "down"
            }
            return {
                cafeId: cafe.id,
                cafeName: cafe.name,
                cafeSlug: cafe.slug,
                thumbnail: cafe.thumbnail,
                region: cafe.region,
                totalViews: stats.totalViews,
                uniqueVisitors: stats.visitors.size,
                viewsLastWeek: stats.viewsLastWeek,
                trend,
                isChain: cafe.isChain ?? false,
            }
        })
        .sort((a, b) => b.totalViews - a.totalViews)
}
