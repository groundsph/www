import { describe, expect, test } from "bun:test"
import {
    WIDGET_PAYLOAD_MAX_BYTES,
} from "../limits"
import {
    sizedAvatarUrl,
    sizedCoverUrl,
    sizedImageUrl,
} from "../images"
import {
    buildActivityPayload,
    buildDailyPayload,
    buildHomePayload,
    buildJourneyPayload,
    buildPublicLeaderboardPayload,
    enforceCeiling,
} from "../builders"
import type { ActivityItem, DailyItem, JourneySummary, LeaderboardItem } from "../queries"

describe("sizedImageUrl", () => {
    test("rewrites cdn.grounds.ph images to a sized Cloudflare image address", () => {
        const src = "https://cdn.grounds.ph/cafes/123/cover.webp"
        expect(sizedImageUrl(src, 640)).toBe(
            "https://cdn.grounds.ph/cdn-cgi/image/width=640,format=auto/cafes/123/cover.webp",
        )
        expect(sizedImageUrl(src, 128)).toBe(
            "https://cdn.grounds.ph/cdn-cgi/image/width=128,format=auto/cafes/123/cover.webp",
        )
    })

    test("leaves non-CDN image URLs resolvable and does not double-wrap sized URLs", () => {
        const external = "http://127.0.0.1:9876/photos/cafe.webp"
        expect(sizedImageUrl(external, 640)).toBe(external)
        const already = "https://cdn.grounds.ph/cdn-cgi/image/width=320,format=auto/cafes/1/a.webp"
        expect(sizedImageUrl(already, 640)).toBe(already)
    })

    test("handles null, blank and placeholder thumbnails", () => {
        expect(sizedImageUrl(null, 640)).toBeNull()
        expect(sizedImageUrl(undefined, 640)).toBeNull()
        expect(sizedImageUrl("   ", 640)).toBeNull()
        expect(sizedImageUrl("placeholder", 640)).toBe(
            "https://cdn.grounds.ph/cdn-cgi/image/width=640,format=auto/cafes/placeholder.jpg",
        )
    })

    test("passes external https avatars through and still omits off-CDN covers", () => {
        expect(
            sizedAvatarUrl("https://lh3.googleusercontent.com/a/avatar=s96-c"),
        ).toBe("https://lh3.googleusercontent.com/a/avatar=s96-c")
        expect(sizedAvatarUrl("http://127.0.0.1:9876/avatar.webp")).toBeNull()
        expect(sizedAvatarUrl("not a url")).toBeNull()
        expect(sizedAvatarUrl("https://[broken")).toBeNull()
        expect(sizedAvatarUrl("   ")).toBeNull()
        expect(sizedCoverUrl("https://example.com/images/cover.jpg")).toBeNull()
        expect(sizedCoverUrl("http://127.0.0.1:9876/cover.webp")).toBeNull()
        expect(sizedAvatarUrl("https://cdn.grounds.ph/avatars/user.jpg")).toBe(
            "https://cdn.grounds.ph/cdn-cgi/image/width=128,format=auto/avatars/user.jpg",
        )
        expect(sizedCoverUrl("https://cdn.grounds.ph/blogs/cover.webp")).toBe(
            "https://cdn.grounds.ph/cdn-cgi/image/width=640,format=auto/blogs/cover.webp",
        )
        expect(sizedAvatarUrl(null)).toBeNull()
        expect(sizedCoverUrl(undefined)).toBeNull()
        expect(sizedCoverUrl("placeholder")).toBe(
            "https://cdn.grounds.ph/cdn-cgi/image/width=640,format=auto/cafes/placeholder.jpg",
        )
    })
})

describe("widget payload ceiling with images", () => {
    const longSlug = "s".repeat(80)
    const longName = "N".repeat(60)
    const longCity = "C".repeat(40)
    const cdnThumb =
        "https://cdn.grounds.ph/cdn-cgi/image/width=640,format=auto/cafes/123e4567-e89b-12d3-a456-426614174000/cover.webp"

    test("never truncates image URLs or drops canonical items under extreme lengths", () => {
        const daily: DailyItem[] = Array.from({ length: 5 }, (_, i) => ({
            date: `2099-12-1${i}`,
            cafe: {
                slug: `${longSlug}-${i}`,
                name: longName,
                city: longCity,
                rating: 4.8,
                price_level: "premium",
                open_now: true,
            },
            why: "Rotating top-rated pick ".repeat(4),
        }))
        const cafeImages: Record<string, string> = {}
        for (const item of daily) {
            if (item.cafe) cafeImages[item.cafe.slug] = cdnThumb
        }
        const dailyPayload = buildDailyPayload({ daily, cafeImages })
        expect(Buffer.byteLength(JSON.stringify(dailyPayload), "utf8")).toBeLessThanOrEqual(
            WIDGET_PAYLOAD_MAX_BYTES,
        )
        expect(dailyPayload.daily).toHaveLength(5)
        for (const key of Object.keys(cafeImages)) {
            expect((dailyPayload.cafe_images as Record<string, string>)[key]).toBe(
                cdnThumb,
            )
        }

        const activity: ActivityItem[] = Array.from({ length: 3 }, () => ({
            type: "review",
            action: "review",
            user: {
                username: "u".repeat(40),
                display_name: "D".repeat(40),
                is_supporter: false,
            },
            cafe: { slug: longSlug, name: longName, thumbnail_url: cdnThumb },
            at: "2099-12-11T04:00:00.000Z",
            rating: 5,
            excerpt: "E".repeat(140),
        }))
        const actPayload = buildActivityPayload({
            now: new Date("2099-12-11T04:00:00.000Z"),
            activity,
        })
        expect(Buffer.byteLength(JSON.stringify(actPayload), "utf8")).toBeLessThanOrEqual(
            WIDGET_PAYLOAD_MAX_BYTES,
        )
        expect(actPayload.activity).toHaveLength(3)
        for (const item of actPayload.activity as Array<{
            excerpt?: string | null
            cafe: { thumbnail_url?: string }
        }>) {
            expect(item.cafe.thumbnail_url).toBe(cdnThumb)
            expect(typeof item.excerpt).toBe("string")
        }

        const summary: JourneySummary = {
            visited: 21,
            visits: 42,
            reviews: 10,
            badges: 5,
            badge_list: Array.from({ length: 5 }, () => ({
                name: longName,
                rarity: "legendary",
                awarded_at: "2099-12-11T04:00:00.000Z",
                key: "badge-key-".repeat(4),
                icon_key: "FlaskConical",
            })),
            streak: 4,
            next_milestone: "3 more visits to 25 visits",
            recent_visits: Array.from({ length: 3 }, () => ({
                slug: longSlug,
                name: longName,
                thumbnail_url: cdnThumb,
                visited_at: "2099-12-11T04:00:00.000Z",
                visit_count: 3,
            })),
        }
        const journeyPayload = buildJourneyPayload({
            now: new Date("2099-12-11T04:00:00.000Z"),
            summary,
        })
        expect(Buffer.byteLength(JSON.stringify(journeyPayload), "utf8")).toBeLessThanOrEqual(
            WIDGET_PAYLOAD_MAX_BYTES,
        )
        expect(journeyPayload.recent_visits).toHaveLength(3)
        expect(journeyPayload.badge_list).toHaveLength(5)

        const leaderboard: LeaderboardItem[] = [1, 2, 3].map((rank) => ({
            rank,
            cafe: { slug: longSlug, name: longName, rating: 4.8, thumbnail_url: cdnThumb },
            slug: longSlug,
            name: longName,
            city: longCity,
            score: 120,
            visit_count: 10,
            review_count: 5,
            avg_rating: 4.8,
            delta: 0,
        }))
        const lbPayload = buildPublicLeaderboardPayload({ leaderboard })
        expect(Buffer.byteLength(JSON.stringify(lbPayload), "utf8")).toBeLessThanOrEqual(
            WIDGET_PAYLOAD_MAX_BYTES,
        )
        expect(lbPayload.top_cafes).toHaveLength(3)
        expect(lbPayload.leaderboard).toHaveLength(3)

        const pathological = enforceCeiling({
            items: [{ text: "t".repeat(5000), image: cdnThumb }],
        })
        expect(Buffer.byteLength(JSON.stringify(pathological), "utf8")).toBeLessThanOrEqual(
            WIDGET_PAYLOAD_MAX_BYTES,
        )
        expect((pathological.items as Array<{ image: string }>)[0]!.image).toBe(cdnThumb)
    })

    test("extreme-length home payload degrades optional rich fields and keeps readable excerpts", () => {
        const excerpts = [
            "Espresso pulled sweet with cocoa and caramel finish",
            "Quiet corner table with fast wifi and warm pour over",
            "Flaky butter croissant and bright seasonal cold brew",
        ]
        const daily: DailyItem = {
            date: "2099-12-11",
            cafe: {
                slug: longSlug,
                name: longName,
                city: longCity,
                rating: 4.8,
                price_level: "premium",
                open_now: true,
            },
            why: "Rotating top-rated pick ".repeat(4),
        }
        const leaderboard: LeaderboardItem[] = [1, 2, 3].map((rank) => ({
            rank,
            cafe: {
                slug: longSlug,
                name: longName,
                rating: 4.8,
                thumbnail_url: cdnThumb,
            },
            slug: longSlug,
            name: longName,
            city: longCity,
            score: 120,
            visit_count: 10,
            review_count: 5,
            avg_rating: 4.8,
            delta: 0,
        }))
        const activity: ActivityItem[] = excerpts.map((excerpt) => ({
            type: "review",
            action: "review",
            user: {
                username: "u".repeat(40),
                display_name: "D".repeat(40),
                avatar_url:
                    "https://cdn.grounds.ph/cdn-cgi/image/width=128,format=auto/avatars/123e4567-e89b-12d3-a456-426614174000/avatar.webp",
                is_supporter: true,
            },
            cafe: { slug: longSlug, name: longName, thumbnail_url: cdnThumb },
            at: "2099-12-11T04:00:00.000Z",
            rating: 5,
            excerpt,
        }))
        const home = buildHomePayload({
            kind: "home",
            now: new Date("2099-12-11T04:00:00.000Z"),
            daily,
            leaderboard,
            activity,
            cafeImages: { [longSlug]: cdnThumb },
        })
        expect(Buffer.byteLength(JSON.stringify(home), "utf8")).toBeLessThanOrEqual(
            WIDGET_PAYLOAD_MAX_BYTES,
        )
        const kept = home.activity as Array<{ excerpt?: string | null }>
        expect(kept).toHaveLength(3)
        kept.forEach((item, index) => {
            expect(typeof item.excerpt).toBe("string")
            expect(item.excerpt).toBe(excerpts[index])
            expect(item.excerpt!.length).toBeGreaterThanOrEqual(24)
        })
    })
})
