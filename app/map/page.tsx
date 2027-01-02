// app/map/page.tsx
import type { Metadata } from "next"
import { getAllPublishedCafes } from "@/app/api/actions/cafe"
import { trackMapUsage } from "@/app/api/actions/badges"
import CafeMapWrapper from "@/components/map/CafeMapWrapper"
import { getCurrentUser } from "@/lib/auth"
import { CafeWithRatings } from "@/utils/types/extra"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
    title: { absolute: "Cafe Map — Find Coffee Shops Near You | GroundsPH" },
    description: "Explore an interactive map of cafes across the Philippines. Find coffee shops near you by city, WiFi, power outlets and opening hours.",
    alternates: {
        canonical: "/map",
    },
}

export default async function MapPage() {
    const [cafes, user] = await Promise.all([
        getAllPublishedCafes() as Promise<CafeWithRatings[]>,
        getCurrentUser(),
    ])
    if (user) {
        try {
            const result = await trackMapUsage()
            if (result.error) {
                console.error("[website] map badge award failed", result.error)
            }
        } catch (error) {
            console.error("[website] map badge award failed", error)
        }
    }
    return (
        <main className='w-full p-2 sm:p-4 md:p-6 h-[calc(100svh-3rem)] flex flex-col overflow-hidden'>
            <CafeMapWrapper cafes={cafes} />
        </main>
    )
}
