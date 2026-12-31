import { describe, it, expect, mock } from "bun:test"
import path from "node:path"
import type { Metadata } from "next"

const Empty = () => null

mock.module(path.join(process.cwd(), "node_modules/next/font/google/index.js"), () => ({
    DM_Sans: () => ({ variable: "--font-dm-sans", className: "" }),
}))
mock.module("@/components/layout/Analytics", () => ({ default: Empty }))
mock.module("@/components/layout/AuthProvider", () => ({ default: Empty }))
mock.module("@/components/layout/LayoutWrapper", () => ({ default: Empty }))
mock.module("@/components/layout/NotificationProvider", () => ({ default: Empty }))
mock.module("@/components/weather/WeatherProvider", () => ({ default: Empty }))
mock.module("@/components/badges/BadgeNotificationContext", () => ({ default: Empty }))
mock.module("@/components/ui/AnalyticsBanner", () => ({ default: Empty }))
mock.module("@/components/ui/NavigationProgress", () => ({ default: Empty }))
mock.module("@/components/ui/AnnouncementBanner", () => ({ default: Empty }))
mock.module("@/components/cafe/CafesPageClient", () => ({ default: Empty }))
mock.module("@/db", () => ({
    db: {
        select: () => ({
            from: () => ({
                where: async () => [{ id: "1" }, { id: "2" }],
            }),
        }),
    },
}))

const { metadata: layoutMetadata } = await import("@/app/layout")
const { metadata: catalogueMetadata } = await import("@/app/cafes/page")
const { generateMetadata: cityMetadata } = await import(
    "@/app/cafes/location/[province]/[city]/page"
)

function expectNoKeywords(metadata: Metadata) {
    expect(metadata.keywords).toBeUndefined()
    expect(Object.keys(metadata)).not.toContain("keywords")
}

describe("metadata keywords removal", () => {
    it("keeps keywords out of the layout metadata", () => {
        expectNoKeywords(layoutMetadata)
    })

    it("keeps keywords out of the catalogue metadata", () => {
        expectNoKeywords(catalogueMetadata)
    })

    it("keeps keywords out of the city landing page metadata", async () => {
        const metadata = await cityMetadata({
            params: Promise.resolve({ province: "cebu", city: "cebu-city" }),
        })
        expectNoKeywords(metadata)
    })
})
