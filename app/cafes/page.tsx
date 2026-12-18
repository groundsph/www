import type { Metadata } from "next"
import CafesPageClient from "@/components/cafe/CafesPageClient"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
    title: "Cafes in the Philippines — Browse by City, WiFi & Menu",
    description:
        "Browse cafes across the Philippines by city, WiFi, power outlets, pet-friendly seating, price and specialty coffee. Compare menus, reviews and opening hours.",
    keywords: [
        "cafes Philippines",
        "coffee shops near me",
        "cafes by city",
        "cafe directory",
        "find cafes near me",
        "coffee finder Philippines",
    ],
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

export default function CafesPage() {
    return <CafesPageClient />
}
