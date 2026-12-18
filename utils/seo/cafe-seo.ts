/**
 * SEO copy and structured data for the public cafe pages.
 *
 * Pure builders with no database or environment dependency beyond the
 * `siteUrl` argument, so the Search-Console-driven decisions (title intent,
 * snippet budget, Menu JSON-LD sections, rich-result eligibility) are testable
 * in isolation — see utils/seo/__tests__/cafe-seo.test.ts.
 */
import type { Metadata } from "next"
import { getCafeThumbnailUrl } from "@/utils/extras"

export interface CafeSeoInput {
    name: string
    slug: string
    description?: string | null
    city_municipality?: string | null
    province?: string | null
    address_display?: string | null
    thumbnail?: string | null
    lat?: number | null
    lng?: number | null
    phone?: string | null
    email?: string | null
    website_url?: string | null
    socials?: Array<{ title?: string; url?: string }> | null
    price_level?: string | null
    operating_hours?: Array<{
        day: string
        open: string
        close: string
        is_closed?: boolean | null
    }> | null
    average_rating?: number | null
    total_reviews?: number | null
    specialty?: string[] | null
    has_wifi?: boolean | null
    has_sockets?: boolean | null
    has_parking?: boolean | null
    has_aircon?: boolean | null
    is_pet_friendly?: boolean | null
    has_outdoor_seating?: boolean | null
    is_work_friendly?: boolean | null
}

export interface MenuSeoInput {
    name: string
    slug: string
    description?: string | null
    city?: string | null
    province?: string | null
}

export interface MenuItemSeoInput {
    name: string
    description?: string | null
    price: number
    category?: string | null
    imageUrl?: string | null
}

const INTENT_SUFFIX = " — Menu, Hours & Reviews | GroundsPH"
/** Mobile snippets clip around 60 characters; keep the city only when it fits. */
const MAX_TITLE_WITH_CITY = 65
const MAX_DESCRIPTION = 160

const DAY_NAMES: Record<string, string> = {
    mon: "Monday",
    tue: "Tuesday",
    wed: "Wednesday",
    thu: "Thursday",
    fri: "Friday",
    sat: "Saturday",
    sun: "Sunday",
}

function joinList(items: string[]): string {
    if (items.length <= 1) return items[0] ?? ""
    return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`
}

function truncateWords(text: string, maxLength: number): string {
    if (text.length <= maxLength) return text
    if (maxLength <= 1) return "…"
    const cut = text.slice(0, maxLength - 1)
    const lastSpace = cut.lastIndexOf(" ")
    const base = lastSpace > maxLength * 0.6 ? cut.slice(0, lastSpace) : cut
    return `${base.trimEnd()}…`
}

/** Title tuned for "…menu / hours / reviews" queries and mobile snippet width. */
export function buildCafeTitle(input: { name: string; city?: string | null }): string {
    const name = input.name.trim()
    const city = input.city?.trim()

    if (city && !name.toLowerCase().includes(city.toLowerCase())) {
        const withCity = `${name}, ${city}${INTENT_SUFFIX}`
        if (withCity.length <= MAX_TITLE_WITH_CITY) return withCity
    }

    return `${name}${INTENT_SUFFIX}`
}

/** Meta description that leads with intent, then the cafe's own words or flags. */
export function buildCafeMetaDescription(cafe: CafeSeoInput): string {
    const where = [cafe.city_municipality, cafe.province]
        .map((part) => part?.trim())
        .filter(Boolean)
        .join(", ")
    const base = `${cafe.name}${where ? ` in ${where}` : ""}`

    const ownWords = (cafe.description ?? "").replace(/\s+/g, " ").trim()
    if (ownWords.length > 0) {
        const lead = `${base} — see the full menu with prices, opening hours, reviews and location.`
        const roomForOwnWords = MAX_DESCRIPTION - lead.length - 1
        if (roomForOwnWords >= 24) {
            return `${lead} ${truncateWords(ownWords, roomForOwnWords)}`
        }
        return truncateWords(lead, MAX_DESCRIPTION)
    }

    const sentences = [
        `${base} — menu, prices, opening hours and reviews.`,
    ]

    if (
        cafe.average_rating != null &&
        cafe.total_reviews != null &&
        cafe.total_reviews > 0
    ) {
        sentences.push(
            `Rated ${cafe.average_rating.toFixed(1)}★ from ${cafe.total_reviews} reviews.`,
        )
    }

    const features: string[] = []
    if (cafe.has_wifi) features.push("WiFi")
    if (cafe.has_sockets) features.push("power outlets")
    if (cafe.is_pet_friendly) features.push("pet-friendly")
    if (cafe.is_work_friendly) features.push("work-friendly")
    if (features.length > 0) {
        sentences.push(`Known for ${joinList(features)}.`)
    }

    return truncateWords(sentences.join(" "), MAX_DESCRIPTION)
}

function priceRangeFor(priceLevel?: string | null): string | undefined {
    switch (priceLevel) {
        case "budget":
            return "₱"
        case "mid":
            return "₱₱"
        case "premium":
            return "₱₱₱"
        case "luxury":
            return "₱₱₱₱"
        default:
            return undefined
    }
}

function cafeUrl(siteUrl: string, slug: string): string {
    return `${siteUrl}/cafes/${slug}`
}

/** CafeOrCoffeeShop JSON-LD, eligible for rating/hours/price/menu rich results. */
export function buildCafeJsonLd(cafe: CafeSeoInput, siteUrl: string) {
    const url = cafeUrl(siteUrl, cafe.slug)

    const openingHoursSpecification = (cafe.operating_hours ?? [])
        .filter((hour) => !hour.is_closed && hour.open && hour.close)
        .map((hour) => ({
            "@type": "OpeningHoursSpecification",
            dayOfWeek: DAY_NAMES[hour.day] ?? hour.day,
            opens: hour.open,
            closes: hour.close,
        }))

    const sameAs = [
        cafe.website_url,
        ...(cafe.socials ?? []).map((social) => social.url),
    ].filter((profile): profile is string => !!profile)

    const hasReviews =
        cafe.average_rating != null &&
        cafe.total_reviews != null &&
        cafe.total_reviews > 0

    return {
        "@context": "https://schema.org",
        "@type": "CafeOrCoffeeShop",
        "@id": `${url}#cafe`,
        name: cafe.name,
        description: cafe.description || buildCafeMetaDescription(cafe),
        url,
        image:
            cafe.thumbnail && cafe.thumbnail !== "placeholder"
                ? getCafeThumbnailUrl(cafe.thumbnail)
                : `${siteUrl}/og-image.jpg`,
        ...(sameAs.length > 0 && { sameAs }),
        address: {
            "@type": "PostalAddress",
            streetAddress: cafe.address_display ?? undefined,
            addressLocality: cafe.city_municipality ?? undefined,
            addressRegion: cafe.province ?? undefined,
            addressCountry: "PH",
        },
        geo:
            cafe.lat != null && cafe.lng != null
                ? {
                      "@type": "GeoCoordinates",
                      latitude: cafe.lat,
                      longitude: cafe.lng,
                  }
                : undefined,
        telephone: cafe.phone ?? undefined,
        email: cafe.email ?? undefined,
        hasMenu: `${url}/menu`,
        ...(openingHoursSpecification.length > 0 && { openingHoursSpecification }),
        priceRange: priceRangeFor(cafe.price_level),
        aggregateRating: hasReviews
            ? {
                  "@type": "AggregateRating",
                  ratingValue: cafe.average_rating,
                  reviewCount: cafe.total_reviews,
                  bestRating: 5,
                  worstRating: 1,
              }
            : undefined,
        servesCuisine: cafe.specialty?.length ? cafe.specialty : undefined,
        amenityFeature: [
            cafe.has_wifi && {
                "@type": "LocationFeatureSpecification",
                name: "WiFi",
                value: true,
            },
            cafe.has_sockets && {
                "@type": "LocationFeatureSpecification",
                name: "Power Outlets",
                value: true,
            },
            cafe.has_parking && {
                "@type": "LocationFeatureSpecification",
                name: "Parking",
                value: true,
            },
            cafe.has_aircon && {
                "@type": "LocationFeatureSpecification",
                name: "Air Conditioning",
                value: true,
            },
            cafe.is_pet_friendly && {
                "@type": "LocationFeatureSpecification",
                name: "Pet Friendly",
                value: true,
            },
            cafe.has_outdoor_seating && {
                "@type": "LocationFeatureSpecification",
                name: "Outdoor Seating",
                value: true,
            },
        ].filter(Boolean),
    }
}

/** Menu JSON-LD grouped by the cafe's real categories — food included. */
export function buildCafeMenuJsonLd(
    cafe: MenuSeoInput,
    items: readonly MenuItemSeoInput[],
    siteUrl: string,
) {
    const url = `${cafeUrl(siteUrl, cafe.slug)}/menu`
    const sections = new Map<string, MenuItemSeoInput[]>()

    for (const item of items) {
        const category = item.category?.trim() || "Menu"
        const existing = sections.get(category)
        if (existing) {
            existing.push(item)
        } else {
            sections.set(category, [item])
        }
    }

    return {
        "@context": "https://schema.org",
        "@type": "Menu",
        "@id": `${url}#menu`,
        name: `${cafe.name} Menu`,
        url,
        inLanguage: "en-PH",
        hasMenuSection: Array.from(sections, ([name, sectionItems]) => ({
            "@type": "MenuSection",
            name,
            hasMenuItem: sectionItems.map((item) => ({
                "@type": "MenuItem",
                name: item.name,
                ...(item.description && { description: item.description }),
                ...(item.imageUrl && { image: item.imageUrl }),
                offers: {
                    "@type": "Offer",
                    price: item.price,
                    priceCurrency: "PHP",
                },
            })),
        })),
    }
}

interface BuildMenuMetadataInput {
    cafe: MenuSeoInput
    hasItems: boolean
    siteUrl: string
    thumbnailUrl?: string
}

/** Metadata for `/cafes/[slug]/menu`; an empty menu is noindexed. */
export function buildMenuMetadata({
    cafe,
    hasItems,
    siteUrl,
    thumbnailUrl,
}: BuildMenuMetadataInput): Metadata {
    const url = `${cafeUrl(siteUrl, cafe.slug)}/menu`
    const city = cafe.city?.trim()
    const where = [city, cafe.province?.trim()].filter(Boolean).join(", ")
    const title = `${cafe.name} Menu — Prices & Items${city ? ` in ${city}` : ""} | GroundsPH`
    const description = `See the full ${cafe.name} menu with prices${where ? ` in ${where}` : ""}: coffee, food and signature items, plus reviews, opening hours and location.`

    return {
        title: { absolute: title },
        description,
        alternates: {
            canonical: url,
        },
        ...(!hasItems && { robots: { index: false, follow: false } }),
        openGraph: {
            title,
            description,
            url,
            images: thumbnailUrl ? [{ url: thumbnailUrl }] : undefined,
        },
        twitter: {
            card: "summary_large_image",
            title,
            description,
            images: thumbnailUrl ? [thumbnailUrl] : undefined,
        },
    }
}
