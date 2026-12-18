import { describe, it, expect } from "bun:test"
import { buildSiteJsonLd } from "@/utils/seo/site"

describe("buildSiteJsonLd", () => {
    it("describes GroundsPH as a nationwide Philippine site, not a Cebu-only one", () => {
        const jsonLd = buildSiteJsonLd("https://grounds.ph")
        const graph = jsonLd["@graph"] as Array<Record<string, unknown>>
        const organization = graph.find(
            (node) => node["@type"] === "Organization",
        )
        const website = graph.find((node) => node["@type"] === "WebSite")

        expect(organization?.name).toBe("GroundsPH")
        expect(organization?.areaServed).toEqual({
            "@type": "Country",
            name: "Philippines",
        })
        expect(String(organization?.description)).toContain("Philippines")
        expect(String(organization?.description)).not.toContain("Cebu")

        expect(website?.name).toBe("GroundsPH")
        expect(String(website?.description)).toContain("Philippines")
        expect(String(website?.description)).not.toContain("Cebu")
        expect(website?.inLanguage).toBe("en-PH")
    })

    it("uses the real social card asset for the logo", () => {
        const jsonLd = buildSiteJsonLd("https://grounds.ph")
        const graph = jsonLd["@graph"] as Array<Record<string, unknown>>
        const organization = graph.find(
            (node) => node["@type"] === "Organization",
        )
        expect(organization?.logo).toMatchObject({
            "@type": "ImageObject",
            url: "https://grounds.ph/og-image.jpg",
        })
    })
})
