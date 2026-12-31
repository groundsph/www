import type { Metadata } from "next"
import Link from "next/link"
import { RotateCw, TriangleAlert } from "lucide-react"
import CafesPageClient from "@/components/cafe/CafesPageClient"
import { CAFES_SAVED_LOCATION_SCRIPT } from "@/components/cafe/cafes-saved-location"
import { cityChipsFromLocations } from "@/utils/seo/city-landing"
import { loadCafesCatalogue } from "@/utils/seo/cafes-catalogue"

export const revalidate = 0

export const metadata: Metadata = {
    title: "Cafes in the Philippines — Browse by City, WiFi & Menu",
    description:
        "Browse cafes across the Philippines by city, WiFi, power outlets, pet-friendly seating, price and specialty coffee. Compare menus, reviews and opening hours.",
    alternates: {
        canonical: "/cafes",
    },
    openGraph: {
        title: "Cafes in the Philippines — Browse by City, WiFi & Menu | GroundsPH",
        description:
            "Browse cafes across the Philippines by city, WiFi, power outlets, pet-friendly seating, price and specialty coffee. Compare menus, reviews and opening hours.",
        url: "/cafes",
        type: "website",
    },
    twitter: {
        card: "summary_large_image",
        title: "Cafes in the Philippines — Browse by City, WiFi & Menu | GroundsPH",
        description:
            "Browse cafes across the Philippines by city, WiFi, power outlets, pet-friendly seating, price and specialty coffee.",
    },
}

function CafesCatalogueError() {
    return (
        <main className="w-full min-h-screen px-6 py-12">
            <section
                id="cafes-error"
                className="w-full flex-1 flex flex-col items-center justify-center px-4 py-24 text-center"
            >
                <TriangleAlert
                    className="w-12 h-12 mb-4 opacity-30"
                    aria-hidden="true"
                />
                <h1 className="text-3xl font-bold">This page did not load</h1>
                <p className="mt-3 max-w-md text-base text-text/60">
                    Something went wrong while loading the cafe catalogue.
                    Trying again often fixes it.
                </p>
                <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:gap-3">
                    <Link
                        href="/cafes"
                        className="inline-flex items-center justify-center gap-2 rounded-full bg-primary px-5 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-90"
                    >
                        <RotateCw className="w-4 h-4" aria-hidden="true" />
                        Try again
                    </Link>
                </div>
            </section>
        </main>
    )
}

export default async function CafesPage() {
    const result = await loadCafesCatalogue()
    if (!result.ok) return <CafesCatalogueError />

    const cities = cityChipsFromLocations(result.data.cities)

    return (
        <>
            <script
                dangerouslySetInnerHTML={{ __html: CAFES_SAVED_LOCATION_SCRIPT }}
            />
            <CafesPageClient
                initialPage={result.data.initialPage}
                cities={cities}
            />
        </>
    )
}
