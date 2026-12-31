import { groupCanonicalCities } from "@/utils/canonical-city"
import { publicCafeWhere } from "../explore/filters"
import { queryRows } from "../pg"

export const PROFILE_LIMIT = 500

export interface SitemapSlugEntry {
    slug: string
    updatedAt: string | null
}

export interface SitemapProfileEntry {
    username: string
    updatedAt: string | null
}

export interface SitemapLocationEntry {
    province: string
    city: string
    provinceSlug: string
    citySlug: string
    updatedAt: string | null
}

export interface SitemapFeed {
    cafes: SitemapSlugEntry[]
    menus: SitemapSlugEntry[]
    blogs: SitemapSlugEntry[]
    collections: SitemapSlugEntry[]
    crawls: SitemapSlugEntry[]
    profiles: SitemapProfileEntry[]
    locations: SitemapLocationEntry[]
}

type SlugRow = { slug: string; updated_at: Date | string | null }
type ProfileRow = { username: string | null; updated_at: Date | string | null }
type LocationRow = {
    province: string
    city: string
    updated_at: Date | string | null
}

function toIso(value: Date | string | null): string | null {
    if (value === null) return null
    const date = value instanceof Date ? value : new Date(value)
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function mapSlugRows(rows: SlugRow[]): SitemapSlugEntry[] {
    return rows.map((row) => ({
        slug: row.slug,
        updatedAt: toIso(row.updated_at),
    }))
}

function latestIso(values: Array<string | null>): string | null {
    let latest: string | null = null
    for (const value of values) {
        if (value === null) continue
        if (latest === null || value > latest) latest = value
    }
    return latest
}

export async function getSitemapFeed(): Promise<SitemapFeed> {
    const cafeRows = await queryRows<SlugRow>(
        `SELECT slug, updated_at
         FROM cafes
         WHERE ${publicCafeWhere()}
         ORDER BY slug ASC`,
    )

    const menuRows = await queryRows<SlugRow>(
        `SELECT c.slug, c.updated_at
         FROM cafes c
         WHERE ${publicCafeWhere("c")}
           AND EXISTS (
             SELECT 1
             FROM cafe_menu_items mi
             WHERE mi.cafe_id = c.id AND mi.is_available = true
           )
         ORDER BY c.slug ASC`,
    )

    const blogRows = await queryRows<SlugRow>(
        `SELECT slug, updated_at
         FROM blog_posts
         WHERE status = 'published'
         ORDER BY slug ASC`,
    )

    const collectionRows = await queryRows<SlugRow>(
        `SELECT slug, updated_at
         FROM collections
         WHERE is_public = true
         ORDER BY slug ASC`,
    )

    const crawlRows = await queryRows<SlugRow>(
        `SELECT slug, updated_at
         FROM cafe_crawls
         WHERE is_public = true AND status = 'published'
         ORDER BY slug ASC`,
    )

    const profileRows = await queryRows<ProfileRow>(
        `SELECT username, updated_at
         FROM "user"
         WHERE profile_completed = true
           AND is_private = false
           AND username IS NOT NULL
         ORDER BY username ASC
         LIMIT ${PROFILE_LIMIT}`,
    )

    const locationRows = await queryRows<LocationRow>(
        `SELECT province, city_municipality AS city, updated_at
         FROM cafes
         WHERE ${publicCafeWhere()}
         ORDER BY province ASC, city_municipality ASC`,
    )

    const locations = groupCanonicalCities(
        locationRows.map((row) => ({
            province: row.province,
            city: row.city,
            updatedAt: toIso(row.updated_at),
        })),
    )
        .map((group) => ({
            province: group.province,
            city: group.city,
            provinceSlug: group.provinceSlug,
            citySlug: group.citySlug,
            updatedAt: latestIso(group.entries.map((entry) => entry.updatedAt)),
        }))
        .sort(
            (a, b) =>
                a.provinceSlug.localeCompare(b.provinceSlug) ||
                a.citySlug.localeCompare(b.citySlug),
        )

    return {
        cafes: mapSlugRows(cafeRows),
        menus: mapSlugRows(menuRows),
        blogs: mapSlugRows(blogRows),
        collections: mapSlugRows(collectionRows),
        crawls: mapSlugRows(crawlRows),
        profiles: profileRows
            .filter((row): row is ProfileRow & { username: string } => row.username !== null)
            .map((row) => ({
                username: row.username,
                updatedAt: toIso(row.updated_at),
            })),
        locations,
    }
}
