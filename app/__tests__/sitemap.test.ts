import { afterAll, afterEach, describe, expect, it, mock } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"

const originalFetch = globalThis.fetch
const originalSiteUrl = process.env.NEXT_PUBLIC_SITE_URL
process.env.NEXT_PUBLIC_SITE_URL = "https://grounds.ph"

const FEED = {
    cafes: [
        { slug: "alpha-roast", updatedAt: "2026-10-01T00:00:00.000Z" },
        { slug: "beta-brew", updatedAt: "2026-10-02T00:00:00.000Z" },
    ],
    menus: [
        { slug: "alpha-roast", updatedAt: "2026-10-01T00:00:00.000Z" },
    ],
    blogs: [
        { slug: "opening-notes", updatedAt: "2026-10-03T00:00:00.000Z" },
    ],
    collections: [
        { slug: "cozy", updatedAt: "2026-10-04T00:00:00.000Z" },
    ],
    crawls: [
        { slug: "weekend", updatedAt: "2026-10-05T00:00:00.000Z" },
    ],
    profiles: [
        { username: "adrianbonpin", updatedAt: "2026-10-06T00:00:00.000Z" },
    ],
    locations: [
        {
            province: "Misamis Oriental",
            city: "Cagayan de Oro",
            provinceSlug: "misamis-oriental",
            citySlug: "cagayan-de-oro",
            updatedAt: "2026-10-07T00:00:00.000Z",
        },
    ],
}

function mockFeed(
    body: unknown = FEED,
    status = 200,
) {
    const fetchMock = mock((input: RequestInfo | URL) => {
        const url = new URL(String(input))
        if (url.pathname === "/v1/sitemap") {
            return Promise.resolve(
                new Response(JSON.stringify(body), {
                    status,
                    headers: { "content-type": "application/json" },
                }),
            )
        }
        return Promise.reject(new Error(`Unexpected fetch: ${url}`))
    })
    globalThis.fetch = fetchMock as unknown as typeof fetch
    return fetchMock
}

import sitemap from "@/app/sitemap"

afterEach(() => {
    globalThis.fetch = originalFetch
})

afterAll(() => {
    if (originalSiteUrl === undefined) {
        delete process.env.NEXT_PUBLIC_SITE_URL
    } else {
        process.env.NEXT_PUBLIC_SITE_URL = originalSiteUrl
    }
})

describe("sitemap", () => {
    it("reads every section from the API sitemap feed", async () => {
        const fetchMock = mockFeed()
        await sitemap()

        expect(fetchMock).toHaveBeenCalledTimes(1)
        const requested = new URL(String(fetchMock.mock.calls[0]?.[0]))
        expect(requested.pathname).toBe("/v1/sitemap")
    })

    it("lists every section and static page the old sitemap listed", async () => {
        mockFeed()
        const entries = await sitemap()
        const urls = entries.map((entry) => entry.url)

        for (const path of [
            "/",
            "/cafes",
            "/blog",
            "/map",
            "/community",
            "/submit",
            "/for-owners",
            "/donate",
            "/contact",
            "/roadmap",
            "/legal",
            "/legal/privacy",
            "/legal/terms",
            "/legal/content-policy",
        ]) {
            expect(urls).toContain(`https://grounds.ph${path}`)
        }

        expect(urls).toContain("https://grounds.ph/cafes/alpha-roast")
        expect(urls).toContain("https://grounds.ph/cafes/beta-brew")
        expect(urls).toContain("https://grounds.ph/cafes/alpha-roast/menu")
        expect(urls).toContain("https://grounds.ph/blog/opening-notes")
        expect(urls).toContain("https://grounds.ph/community/cozy")
        expect(urls).toContain(
            "https://grounds.ph/community/crawls/weekend",
        )
        expect(urls).toContain(
            "https://grounds.ph/profile/adrianbonpin",
        )
        expect(urls).toContain(
            "https://grounds.ph/cafes/location/misamis-oriental/cagayan-de-oro",
        )
    })

    it("keeps the for-owners page settings and static pages", async () => {
        mockFeed()
        const entries = await sitemap()

        const forOwners = entries.find((entry) =>
            entry.url.endsWith("/for-owners"),
        )
        expect(forOwners).toBeDefined()
        expect(forOwners?.changeFrequency).toBe("monthly")
        expect(forOwners?.priority).toBe(0.6)

        const urls = entries.map((entry) => entry.url)
        expect(urls.some((url) => url.endsWith("/cafes"))).toBe(true)
        expect(urls.some((url) => url.endsWith("/roadmap"))).toBe(true)
    })

    it("emits canonical city URLs once each", async () => {
        mockFeed({
            ...FEED,
            locations: [
                {
                    province: "Misamis Oriental",
                    city: "Cagayan de Oro",
                    provinceSlug: "misamis-oriental",
                    citySlug: "cagayan-de-oro",
                    updatedAt: "2026-10-07T00:00:00.000Z",
                },
                {
                    province: "Misamis Oriental",
                    city: "Cagayan de Oro City",
                    provinceSlug: "misamis-oriental",
                    citySlug: "cagayan-de-oro-city",
                    updatedAt: "2026-10-08T00:00:00.000Z",
                },
            ],
        })
        const entries = await sitemap()
        const cityUrls = entries
            .map((entry) => entry.url)
            .filter((url) => url.includes("/cafes/location/"))
        expect(cityUrls).toEqual([
            "https://grounds.ph/cafes/location/misamis-oriental/cagayan-de-oro",
        ])
    })

    it("fails the request when the API feed is unreachable", async () => {
        globalThis.fetch = mock(() =>
            Promise.reject(new Error("connection refused")),
        ) as unknown as typeof fetch

        await expect(sitemap()).rejects.toThrow()
    })

    it("fails the request when the API feed returns an error status", async () => {
        mockFeed(FEED, 500)

        await expect(sitemap()).rejects.toThrow()
    })

    it("fails the request when the API feed is malformed instead of returning a partial sitemap", async () => {
        mockFeed({
            ...FEED,
            cafes: [{ slug: "alpha-roast", updatedAt: "2026-10-01T00:00:00.000Z" }],
            menus: undefined,
        })

        await expect(sitemap()).rejects.toThrow()
    })

    it("does not import the database in the sitemap route or builder", () => {
        for (const file of ["app/sitemap.ts", "utils/seo/sitemap.ts"]) {
            const source = readFileSync(
                path.join(process.cwd(), file),
                "utf8",
            )
            const specifiers = Array.from(
                source.matchAll(/from\s+["']([^"']+)["']/g),
                (match) => match[1],
            )
            const dbImports = specifiers.filter(
                (specifier) =>
                    specifier === "@/db" ||
                    specifier.startsWith("@/db/") ||
                    specifier === "drizzle-orm" ||
                    specifier.startsWith("drizzle-orm/"),
            )
            expect(dbImports).toEqual([])
        }
    })
})
