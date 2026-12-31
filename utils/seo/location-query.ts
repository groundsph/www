import { toCitySlug } from "@/utils/canonical-city"

/** Canonical path for a city landing page. */
export function cityLandingPath(province: string, city: string): string {
    return `/cafes/location/${toCitySlug(province)}/${toCitySlug(city)}`
}
