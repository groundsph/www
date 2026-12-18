import type { Metadata } from "next"
import { cityLandingPath } from "@/utils/seo/location-query"

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://grounds.ph"

interface CityLandingData {
  city: string
  province: string
  cafeCount: number
}

export function buildMetadata(data: CityLandingData): Metadata {
  const { city, province, cafeCount } = data
  const path = cityLandingPath(province, city)
  const socialTitle = `Best Cafes in ${city}, ${province} | GroundsPH`

  return {
    // No brand suffix: the root layout template appends "| GroundsPH".
    title: `Best Cafes in ${city}, ${province}`,
    description: `Discover ${cafeCount} cafes in ${city}, ${province}. Find WiFi-friendly, pet-friendly, and specialty coffee shops. Read reviews and plan your next coffee trip.`,
    keywords: [
      `cafes in ${city}`,
      `coffee shops ${city}`,
      `${city} cafe guide`,
      `best cafes ${city}`,
      `coffee ${province}`,
      `cafes ${province}`,
      `Philippines cafes`,
      "coffee near me",
    ],
    alternates: {
      canonical: `${siteUrl}${path}`,
    },
    // A city with a single listing is thin content; keep it out of the index
    // until more cafes are listed there.
    ...(cafeCount < 2 && { robots: { index: false, follow: false } }),
    openGraph: {
      title: socialTitle,
      description: `Discover ${cafeCount}+ cafes in ${city}, ${province}. Community-reviewed and curated.`,
      url: `${siteUrl}${path}`,
    },
  }
}