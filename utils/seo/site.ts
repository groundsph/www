/**
 * Site-wide JSON-LD graph for the homepage: the GroundsPH Organization and the
 * WebSite entity. Nationwide copy — Search Console shows the site ranking for
 * queries across the Philippines, not just Cebu.
 */
export function buildSiteJsonLd(siteUrl: string) {
    return {
        "@context": "https://schema.org",
        "@graph": [
            {
                "@type": "Organization",
                "@id": `${siteUrl}/#organization`,
                name: "GroundsPH",
                url: siteUrl,
                logo: {
                    "@type": "ImageObject",
                    url: `${siteUrl}/og-image.jpg`,
                },
                description:
                    "Community-driven cafe discovery platform for the Philippines — menus, reviews, hours and maps.",
                areaServed: {
                    "@type": "Country",
                    name: "Philippines",
                },
            },
            {
                "@type": "WebSite",
                "@id": `${siteUrl}/#website`,
                url: siteUrl,
                name: "GroundsPH",
                description:
                    "Discover cafes, menus, reviews, hours and locations across the Philippines.",
                publisher: {
                    "@id": `${siteUrl}/#organization`,
                },
                inLanguage: "en-PH",
            },
        ],
    }
}
