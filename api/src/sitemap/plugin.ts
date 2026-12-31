import { Elysia, t } from "elysia"
import { applyPublicReadCacheHeaders, type HeaderBag } from "../contract"
import { apiPath } from "../platform"
import { getSitemapFeed } from "./repository"

const nullableString = t.Union([t.String(), t.Null()])

const slugEntrySchema = t.Object({
    slug: t.String(),
    updatedAt: nullableString,
})

const profileEntrySchema = t.Object({
    username: t.String(),
    updatedAt: nullableString,
})

const locationEntrySchema = t.Object({
    province: t.String(),
    city: t.String(),
    provinceSlug: t.String(),
    citySlug: t.String(),
    updatedAt: nullableString,
})

export const sitemapResponseSchema = t.Object({
    cafes: t.Array(slugEntrySchema),
    menus: t.Array(slugEntrySchema),
    blogs: t.Array(slugEntrySchema),
    collections: t.Array(slugEntrySchema),
    crawls: t.Array(slugEntrySchema),
    profiles: t.Array(profileEntrySchema),
    locations: t.Array(locationEntrySchema),
})

export function sitemapPlugin() {
    return new Elysia({ name: "grounds-sitemap" }).get(
        apiPath("/sitemap"),
        async ({
            request,
            set,
        }: {
            request: Request
            set: { headers: HeaderBag }
        }) => {
            const feed = await getSitemapFeed()
            applyPublicReadCacheHeaders(set.headers, request)
            return feed
        },
        {
            response: { 200: sitemapResponseSchema },
            auth: "public",
            detail: {
                tags: ["sitemap"],
                summary:
                    "Every sitemap-eligible slug, profile and canonical city pair",
            },
        },
    )
}
