import { describe, expect, it } from "bun:test"
import { buildSitemapEntries } from "@/utils/seo/sitemap"

describe("buildSitemapEntries", () => {
    it("includes crawls and collections", () => {
        const entries = buildSitemapEntries({
            baseUrl: "https://grounds.ph",
            staticPages: [
                { path: "/", changeFrequency: "daily", priority: 1 },
                { path: "/cafes", changeFrequency: "daily", priority: 0.9 },
            ],
            cafes: [],
            blogs: [],
            menus: [],
            collections: [{ slug: "cozy" }],
            crawls: [{ slug: "weekend" }],
            profiles: [],
        })

        const urls = entries.map((e) => e.url)
        expect(urls).toContain("https://grounds.ph/community/cozy")
        expect(urls).toContain("https://grounds.ph/community/crawls/weekend")
    })

    it("preserves page-specific priorities and changeFrequency", () => {
        const entries = buildSitemapEntries({
            baseUrl: "https://grounds.ph",
            staticPages: [
                { path: "/", changeFrequency: "daily", priority: 1 },
                { path: "/cafes", changeFrequency: "daily", priority: 0.9 },
                { path: "/legal", changeFrequency: "yearly", priority: 0.3 },
            ],
            cafes: [],
            blogs: [],
            menus: [],
            collections: [],
            crawls: [],
            profiles: [],
        })

        const home = entries.find((e) => e.url === "https://grounds.ph/")
        const cafes = entries.find((e) => e.url === "https://grounds.ph/cafes")
        const legal = entries.find((e) => e.url === "https://grounds.ph/legal")

        expect(home?.priority).toBe(1)
        expect(home?.changeFrequency).toBe("daily")

        expect(cafes?.priority).toBe(0.9)
        expect(cafes?.changeFrequency).toBe("daily")

        expect(legal?.priority).toBe(0.3)
        expect(legal?.changeFrequency).toBe("yearly")
    })

    it("uses fallback timestamps for dynamic pages", () => {
        const entries = buildSitemapEntries({
            baseUrl: "https://grounds.ph",
            staticPages: [],
            cafes: [{ slug: "test-cafe", updatedAt: null, createdAt: null }],
            blogs: [],
            menus: [],
            collections: [],
            crawls: [],
            profiles: [],
        })

        const cafe = entries.find((e) => e.url === "https://grounds.ph/cafes/test-cafe")
        expect(cafe?.lastModified).toBeInstanceOf(Date)
        expect(cafe?.priority).toBe(0.8)
        expect(cafe?.changeFrequency).toBe("weekly")
    })

    it("includes profile entries when provided", () => {
        const entries = buildSitemapEntries({
            baseUrl: "https://grounds.ph",
            staticPages: [],
            cafes: [],
            blogs: [],
            menus: [],
            collections: [],
            crawls: [],
            profiles: [
                { username: "adrianbonpin", updatedAt: new Date("2025-01-01") },
                { username: "notwabbit", updatedAt: null },
            ],
        })

        const profileEntries = entries.filter(
            (e) => e.url.includes("/profile/")
        )
        expect(profileEntries.length).toBe(2)
        expect(profileEntries[0].url).toBe("https://grounds.ph/profile/adrianbonpin")
        expect(profileEntries[1].url).toBe("https://grounds.ph/profile/notwabbit")
    })

    it("handles empty profiles gracefully", () => {
        const entries = buildSitemapEntries({
            baseUrl: "https://grounds.ph",
            staticPages: [{ path: "/", changeFrequency: "daily", priority: 1 }],
            cafes: [],
            blogs: [],
            menus: [],
            collections: [],
            crawls: [],
            profiles: [],
        })

        expect(entries.length).toBe(1)
        expect(entries[0].url).toBe("https://grounds.ph/")
    })
})

describe("city location pages", () => {
    it("emits a sitemap entry per city landing page", () => {
        const entries = buildSitemapEntries({
            baseUrl: "https://grounds.ph",
            staticPages: [],
            cafes: [],
            blogs: [],
            menus: [],
            collections: [],
            crawls: [],
            profiles: [],
            locations: [
                { province: "Cebu", city: "Cebu City", updatedAt: new Date("2026-12-01T00:00:00Z") },
                { province: "Metro Manila", city: "Makati" },
            ],
        })

        const cebu = entries.find(
            (entry) =>
                entry.url === "https://grounds.ph/cafes/location/cebu/cebu-city",
        )
        const makati = entries.find(
            (entry) =>
                entry.url === "https://grounds.ph/cafes/location/metro-manila/makati",
        )

        expect(cebu).toBeTruthy()
        expect(cebu?.changeFrequency).toBe("weekly")
        expect(cebu?.priority).toBe(0.6)
        expect(makati).toBeTruthy()
    })

    it("emits one canonical entry when two spellings name the same city", () => {
        const entries = buildSitemapEntries({
            baseUrl: "https://grounds.ph",
            staticPages: [],
            cafes: [],
            blogs: [],
            menus: [],
            collections: [],
            crawls: [],
            profiles: [],
            locations: [
                {
                    province: "Misamis Oriental",
                    city: "Cagayan de Oro",
                    updatedAt: new Date("2026-10-01T00:00:00Z"),
                },
                {
                    province: "Misamis Oriental",
                    city: "Cagayan de Oro City",
                    updatedAt: new Date("2026-10-02T00:00:00Z"),
                },
            ],
        })

        const cityUrls = entries
            .map((entry) => entry.url)
            .filter((url) => url.includes("/cafes/location/"))
        expect(cityUrls).toEqual([
            "https://grounds.ph/cafes/location/misamis-oriental/cagayan-de-oro",
        ])
    })

    it("uses the feed's canonical slugs when provided", () => {
        const entries = buildSitemapEntries({
            baseUrl: "https://grounds.ph",
            staticPages: [],
            cafes: [],
            blogs: [],
            menus: [],
            collections: [],
            crawls: [],
            profiles: [],
            locations: [
                {
                    province: "Misamis Oriental",
                    city: "Cagayan de Oro City",
                    provinceSlug: "misamis-oriental",
                    citySlug: "cagayan-de-oro",
                    updatedAt: "2026-10-01T00:00:00.000Z",
                },
            ],
        })

        const cityEntries = entries.filter((entry) =>
            entry.url.includes("/cafes/location/"),
        )
        expect(cityEntries.map((entry) => entry.url)).toEqual([
            "https://grounds.ph/cafes/location/misamis-oriental/cagayan-de-oro",
        ])
        expect(cityEntries[0]?.lastModified).toEqual(
            new Date("2026-10-01T00:00:00.000Z"),
        )
    })
})
