import { and, ilike } from "drizzle-orm"
import { cafes } from "@/db/schema"
import { publicCafeConditions } from "@/utils/filters"

/**
 * WHERE conditions for a city landing page (`/cafes/location/[province]/[city]`).
 *
 * The city AND its province must both match. OR-ing them (the previous
 * behaviour) made every city inside a province list the whole province, so
 * "Makati" and "Quezon City" ranked with duplicate content.
 *
 * Public visibility (unpublished, deactivated, test rows) still comes from
 * `publicCafeConditions()`; hidden gems are shown like any other public cafe.
 */
export function cityLandingConditions(city: string, province: string) {
    return and(
        ...publicCafeConditions(),
        ilike(cafes.cityMunicipality, `%${city}%`),
        ilike(cafes.province, `%${province}%`),
    )
}

/** Slug both the route and the sitemap use for a location segment. */
export function slugifyLocation(value: string): string {
    return value.trim().toLowerCase().replace(/\s+/g, "-")
}

/** Canonical path for a city landing page. */
export function cityLandingPath(province: string, city: string): string {
    return `/cafes/location/${slugifyLocation(province)}/${slugifyLocation(city)}`
}
