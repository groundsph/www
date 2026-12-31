import type { MetadataRoute } from "next"
import { apiBaseUrl } from "@/utils/api-base-url"
import {
    fetchApiJson,
    isSitemapFeed,
    type SitemapFeed,
} from "@/utils/api-validation"
import { buildSitemapEntries } from "@/utils/seo/sitemap"

export const dynamic = "force-dynamic"

async function fetchSitemapFeed(): Promise<SitemapFeed> {
    const url = `${apiBaseUrl()}/v1/sitemap`
    const body = await fetchApiJson(url)
    if (!isSitemapFeed(body)) {
        throw new Error(`Invalid sitemap feed response: ${url}`)
    }
    return body
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
    const baseUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://grounds.ph"
    const feed = await fetchSitemapFeed()

    return buildSitemapEntries({
        baseUrl,
        staticPages: [
            // Core pages
            { path: "/", changeFrequency: "daily", priority: 1 },
            { path: "/cafes", changeFrequency: "daily", priority: 0.9 },
            { path: "/blog", changeFrequency: "daily", priority: 0.9 },
            { path: "/map", changeFrequency: "weekly", priority: 0.8 },
            // Community pages
            { path: "/community", changeFrequency: "daily", priority: 0.8 },
            { path: "/submit", changeFrequency: "monthly", priority: 0.6 },
            { path: "/for-owners", changeFrequency: "monthly", priority: 0.6 },
            { path: "/donate", changeFrequency: "monthly", priority: 0.5 },
            { path: "/contact", changeFrequency: "monthly", priority: 0.5 },
            { path: "/roadmap", changeFrequency: "monthly", priority: 0.5 },
            // Legal pages
            { path: "/legal", changeFrequency: "yearly", priority: 0.3 },
            { path: "/legal/privacy", changeFrequency: "yearly", priority: 0.3 },
            { path: "/legal/terms", changeFrequency: "yearly", priority: 0.3 },
            { path: "/legal/content-policy", changeFrequency: "yearly", priority: 0.3 },
        ],
        cafes: feed.cafes,
        blogs: feed.blogs,
        menus: feed.menus,
        collections: feed.collections,
        crawls: feed.crawls,
        profiles: feed.profiles,
        locations: feed.locations,
    })
}
