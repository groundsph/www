import type { MetadataRoute } from "next"
import { groupCanonicalCities } from "@/utils/canonical-city"
import { cityLandingPath } from "@/utils/seo/location-query"

type SitemapTimestamp = Date | string | null | undefined

interface StaticPageConfig {
    path: string
    changeFrequency: "always" | "hourly" | "daily" | "weekly" | "monthly" | "yearly" | "never"
    priority: number
}

interface SitemapLocationInput {
    province: string
    city: string
    provinceSlug?: string
    citySlug?: string
    updatedAt?: SitemapTimestamp
}

interface SitemapInput {
    baseUrl: string
    staticPages: StaticPageConfig[]
    cafes: { slug: string; updatedAt?: SitemapTimestamp; createdAt?: SitemapTimestamp }[]
    blogs: { slug: string; updatedAt?: SitemapTimestamp; publishedAt?: SitemapTimestamp }[]
    menus: { slug: string; updatedAt?: SitemapTimestamp }[]
    collections: { slug: string; updatedAt?: SitemapTimestamp }[]
    crawls: { slug: string; updatedAt?: SitemapTimestamp; createdAt?: SitemapTimestamp }[]
    profiles?: { username: string; updatedAt?: SitemapTimestamp }[]
    locations?: SitemapLocationInput[]
}

function withBase(baseUrl: string, path: string) {
    return new URL(path, baseUrl).toString()
}

function toDate(value: SitemapTimestamp): Date | null {
    if (!value) return null
    const date = value instanceof Date ? value : new Date(value)
    return Number.isNaN(date.getTime()) ? null : date
}

function latestOrNow(values: SitemapTimestamp[]): Date {
    let latest: Date | null = null
    for (const value of values) {
        const date = toDate(value)
        if (date && (!latest || date > latest)) latest = date
    }
    return latest ?? new Date()
}

function firstDateOrNow(...values: SitemapTimestamp[]): Date {
    for (const value of values) {
        const date = toDate(value)
        if (date) return date
    }
    return new Date()
}

function buildLocationEntries(
    baseUrl: string,
    locations: SitemapLocationInput[],
): MetadataRoute.Sitemap {
    const entries: MetadataRoute.Sitemap = []
    const seenPaths = new Set<string>()
    const groups = groupCanonicalCities(locations)

    for (const group of groups) {
        const canonicalSlugMatch = group.entries.find(
            (entry) =>
                entry.provinceSlug === group.provinceSlug &&
                entry.citySlug === group.citySlug,
        )
        const withSlugs =
            canonicalSlugMatch ??
            group.entries.find((entry) => entry.provinceSlug && entry.citySlug)

        const path =
            withSlugs?.provinceSlug && withSlugs.citySlug
                ? `/cafes/location/${withSlugs.provinceSlug}/${withSlugs.citySlug}`
                : cityLandingPath(group.province, group.city)

        if (seenPaths.has(path)) continue
        seenPaths.add(path)

        entries.push({
            url: withBase(baseUrl, path),
            lastModified: latestOrNow(
                group.entries.map((entry) => entry.updatedAt),
            ),
            changeFrequency: "weekly",
            priority: 0.6,
        })
    }

    return entries
}

export function buildSitemapEntries(input: SitemapInput): MetadataRoute.Sitemap {
    const staticEntries: MetadataRoute.Sitemap = input.staticPages.map((page) => ({
        url: withBase(input.baseUrl, page.path),
        lastModified: new Date(),
        changeFrequency: page.changeFrequency,
        priority: page.priority,
    }))

    const cafeEntries: MetadataRoute.Sitemap = input.cafes.map((cafe) => ({
        url: withBase(input.baseUrl, `/cafes/${cafe.slug}`),
        lastModified: firstDateOrNow(cafe.updatedAt, cafe.createdAt),
        changeFrequency: "weekly",
        priority: 0.8,
    }))

    const blogEntries: MetadataRoute.Sitemap = input.blogs.map((post) => ({
        url: withBase(input.baseUrl, `/blog/${post.slug}`),
        lastModified: firstDateOrNow(post.updatedAt, post.publishedAt),
        changeFrequency: "weekly",
        priority: 0.7,
    }))

    const menuEntries: MetadataRoute.Sitemap = input.menus.map((cafe) => ({
        url: withBase(input.baseUrl, `/cafes/${cafe.slug}/menu`),
        lastModified: firstDateOrNow(cafe.updatedAt),
        changeFrequency: "weekly",
        priority: 0.7,
    }))

    const collectionEntries: MetadataRoute.Sitemap = input.collections.map((collection) => ({
        url: withBase(input.baseUrl, `/community/${collection.slug}`),
        lastModified: firstDateOrNow(collection.updatedAt),
        changeFrequency: "weekly",
        priority: 0.6,
    }))

    const crawlEntries: MetadataRoute.Sitemap = input.crawls.map((crawl) => ({
        url: withBase(input.baseUrl, `/community/crawls/${crawl.slug}`),
        lastModified: firstDateOrNow(crawl.updatedAt, crawl.createdAt),
        changeFrequency: "weekly",
        priority: 0.6,
    }))

    const profileEntries: MetadataRoute.Sitemap = (input.profiles ?? []).map((profile) => ({
        url: withBase(input.baseUrl, `/profile/${profile.username}`),
        lastModified: firstDateOrNow(profile.updatedAt),
        changeFrequency: "weekly",
        priority: 0.4,
    }))

    const locationEntries = buildLocationEntries(
        input.baseUrl,
        input.locations ?? [],
    )

    return [
        ...staticEntries,
        ...cafeEntries,
        ...blogEntries,
        ...menuEntries,
        ...collectionEntries,
        ...crawlEntries,
        ...locationEntries,
        ...profileEntries,
    ]
}
