import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { RotateCw, TriangleAlert } from "lucide-react"
import CafeCard from "@/components/cafe/CafeCard"
import CityChipRow from "@/components/cafe/CityChipRow"
import { isOpenNowInManila } from "@/utils/extras"
import { buildMetadata } from "@/utils/seo/landing-metadata"
import { buildItemListJsonLd, buildItemListElement } from "@/utils/seo/jsonld"
import { buildBreadcrumbList } from "@/utils/seo/breadcrumbs"
import { cityLandingPath } from "@/utils/seo/location-query"
import {
    cityChipsFromLocations,
    countCafeAmenities,
    displayNameFromSlug,
    loadCityCafes,
    loadCityLanding,
} from "@/utils/seo/city-landing"

export const dynamic = "force-dynamic"

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://grounds.ph"

interface Props {
    params: Promise<{ province: string; city: string }>
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
    const { province: provinceSlug, city: citySlug } = await params
    const result = await loadCityCafes(provinceSlug, citySlug)

    if (!result.ok) {
        return {
            title: `Best Cafes in ${displayNameFromSlug(citySlug)}, ${displayNameFromSlug(provinceSlug)}`,
            robots: { index: false, follow: false },
        }
    }

    return buildMetadata({
        city: result.canonical.city,
        province: result.canonical.province,
        cafeCount: result.cafes.length,
    })
}

function CityLandingError({ retryHref }: { retryHref: string }) {
    return (
        <main className="w-full min-h-screen px-6 py-12">
            <section
                id="city-error"
                className="w-full flex-1 flex flex-col items-center justify-center px-4 py-24 text-center"
            >
                <TriangleAlert
                    className="w-12 h-12 mb-4 opacity-30"
                    aria-hidden="true"
                />
                <h1 className="text-3xl font-bold">This city page did not load</h1>
                <p className="mt-3 max-w-md text-base text-text/60">
                    Something went wrong while loading cafes in this city. Trying
                    again often fixes it.
                </p>
                <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:gap-3">
                    <Link
                        href={retryHref}
                        className="inline-flex items-center justify-center gap-2 rounded-full bg-primary px-5 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-90"
                    >
                        <RotateCw className="w-4 h-4" aria-hidden="true" />
                        Try again
                    </Link>
                    <Link
                        href="/cafes"
                        className="rounded-full border border-text/15 px-5 py-2 text-sm font-semibold transition-colors hover:bg-text/5"
                    >
                        Browse cafes
                    </Link>
                </div>
            </section>
        </main>
    )
}

export default async function CityLandingPage({ params }: Props) {
    const { province: provinceSlug, city: citySlug } = await params
    const result = await loadCityLanding(provinceSlug, citySlug)

    if (!result.ok) {
        return (
            <CityLandingError
                retryHref={`/cafes/location/${provinceSlug}/${citySlug}`}
            />
        )
    }

    const { cafes, canonical, otherCities } = result.data
    if (cafes.length === 0) {
        notFound()
    }

    const { province, city } = canonical
    const breadcrumbs = buildBreadcrumbList([
        { name: "GroundsPH", url: siteUrl },
        { name: "Cafes", url: `${siteUrl}/cafes` },
        {
            name: `${city}, ${province}`,
            url: `${siteUrl}${cityLandingPath(province, city)}`,
        },
    ])
    const itemList = buildItemListJsonLd(
        cafes.map((cafe, index) =>
            buildItemListElement(
                cafe.name,
                `${siteUrl}/cafes/${cafe.slug}`,
                index + 1,
            ),
        ),
        "listing",
    )
    const counts = countCafeAmenities(cafes)
    const chips = cityChipsFromLocations(otherCities)

    return (
        <main className="w-full min-h-screen px-6 py-12">
            <script
                type="application/ld+json"
                dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbs) }}
            />
            <script
                type="application/ld+json"
                dangerouslySetInnerHTML={{ __html: JSON.stringify(itemList) }}
            />

            <header className="flex flex-col gap-2 items-center text-center mb-8">
                <h1 className="text-3xl md:text-4xl font-bold">
                    Best Cafes in {city}, {province}
                </h1>
                <p className="text-text/70 max-w-2xl">
                    Looking for a cafe in {city}? GroundsPH lists {cafes.length}{" "}
                    cafes in {city}, {province}, including {counts.wifi} with
                    WiFi, {counts.outlets} with power outlets,{" "}
                    {counts.workFriendly}{" "}
                    {counts.workFriendly === 1 ? "that is" : "that are"}{" "}
                    work-friendly and {counts.petFriendly}{" "}
                    {counts.petFriendly === 1 ? "that is" : "that are"}{" "}
                    pet-friendly. Compare menus, reviews and opening hours before
                    you go.
                </p>
            </header>

            <div className="flex flex-col">
                {cafes.map((cafe) => (
                    <div key={cafe.id} className="pb-6">
                        <CafeCard
                            cafe={cafe}
                            openStatus={isOpenNowInManila(cafe.operating_hours)}
                        />
                    </div>
                ))}
            </div>

            <CityChipRow
                heading={`Other cities in ${province}`}
                cities={chips}
            />
        </main>
    )
}
