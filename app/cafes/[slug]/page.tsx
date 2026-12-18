import CafeDetails from "@/components/cafe/CafeDetails"
import CafeHeroImage from "@/components/cafe/CafeHeroImage"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { getCafeBySlug, getReviewsByCafeIdPaginated } from "@/app/api/actions/cafe"
import { getCafeMenuItems } from "@/app/api/actions/owner"
import { getCafeEditPermission } from "@/app/api/actions/cafe-edit-permission"
import { getCafeThumbnailUrl } from "@/utils/extras"
import { buildBreadcrumbList } from "@/utils/seo/breadcrumbs"
import {
    buildCafeJsonLd,
    buildCafeMetaDescription,
    buildCafeTitle,
} from "@/utils/seo/cafe-seo"

export async function generateMetadata({
    params,
}: {
    params: Promise<{ slug: string }>
}): Promise<Metadata> {
    const { slug } = await params
    // getCafeBySlug now filters out unpublished cafes by default (includeUnpublished: false)
    // Unpublished cafes will return null, resulting in a 404 for public visitors
    const cafe = await getCafeBySlug(slug)

    if (!cafe) {
        return {
            title: "Cafe Not Found",
            description: "The cafe you are looking for does not exist.",
        }
    }

    const { name, address_display, thumbnail, tags, specialty } =
        cafe

    // Only use real thumbnails for OG images, not placeholders (will inherit site default)
    const thumbnailUrl =
        thumbnail && thumbnail !== "placeholder" ? thumbnail : undefined

    // Get the actual image URL for preloading (including placeholder fallback)
    const heroImageUrl = getCafeThumbnailUrl(thumbnail ?? "placeholder")

    const metaDescription = buildCafeMetaDescription(cafe)
    const title = buildCafeTitle({
        name,
        city: cafe.city_municipality,
    })

    // Build keywords from cafe data plus the menu / reviews / hours intent that
    // Search Console shows people typing for cafe names.
    const keywords = [
        name,
        `${name} menu`,
        `${name} reviews`,
        `${name} opening hours`,
        "cafe",
        "coffee shop",
        "coffee",
        address_display,
        ...(cafe.city_municipality
            ? [`cafes in ${cafe.city_municipality}`]
            : []),
        ...(tags || []),
        ...(specialty || []),
    ].filter(Boolean)

    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://grounds.ph"

    return {
        title: { absolute: title },
        description: metaDescription,
        keywords: keywords,
        alternates: {
            canonical: `${siteUrl}/cafes/${slug}`,
        },
        openGraph: {
            title,
            description: metaDescription,
            type: "website",
            url: `${siteUrl}/cafes/${slug}`,
            images: thumbnailUrl ? [{ url: thumbnailUrl }] : undefined,
        },
        twitter: {
            card: "summary_large_image",
            title,
            description: metaDescription,
            images: thumbnailUrl ? [thumbnailUrl] : undefined,
        },
        // Preload the hero image for faster LCP
        other: {
            link: `<${heroImageUrl}>; rel=preload; as=image`,
        },
    }
}

export default async function CafePage({
    params,
}: {
    params: Promise<{ slug: string }>
}) {
    // Constants
    const { slug } = await params
    // getCafeBySlug filters unpublished cafes (includeUnpublished defaults to false)
    // Cafe details page will show 404 if the cafe is unpublished
    const cafe = await getCafeBySlug(slug)

    // A missing cafe and an unpublished one both resolve to null here (the read
    // applies the public visibility rule), so both leave through the segment's
    // not-found boundary with identical output. Neither case is rendered here.
    if (!cafe) {
        notFound()
    }

    const [{ reviews: initialReviews, hasMore: initialHasMore }, menuItems, editPermission] =
        await Promise.all([
            getReviewsByCafeIdPaginated(cafe.id, 1, 10),
            getCafeMenuItems(cafe.id),
            getCafeEditPermission(cafe.id),
        ])

    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://grounds.ph"

    // Generate JSON-LD for SEO
    const jsonLd = buildCafeJsonLd(cafe, siteUrl)
    const breadcrumbs = buildBreadcrumbList([
        { name: "GroundsPH", url: siteUrl },
        { name: "Cafes", url: `${siteUrl}/cafes` },
        { name: cafe.name, url: `${siteUrl}/cafes/${cafe.slug}` },
    ])

    // Pass cafe slug to client component
    return (
        <>
            <script
                type='application/ld+json'
                dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
            />
            <script
                type='application/ld+json'
                dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbs) }}
            />
            <CafeDetails
                key={cafe.id}
                cafe={cafe}
                initialReviews={initialReviews}
                initialHasMore={initialHasMore}
                menuItems={menuItems}
                canEdit={editPermission.canEdit}
                editRole={editPermission.role}
                heroImage={
                    <CafeHeroImage
                        thumbnail={cafe.thumbnail ?? "placeholder"}
                    />
                }
            />
        </>
    )
}
