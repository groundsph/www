import { apiBaseUrl } from "@/utils/api-base-url"
import {
    fetchApiJson,
    isCafeCard,
    isCityLocation,
    isRecord,
    type CityCafeCard,
    type CityLocation,
} from "@/utils/api-validation"
import {
    groupCanonicalCities,
    isSameCity,
    isSameProvince,
    toCitySlug,
} from "@/utils/canonical-city"
import { cityLandingPath } from "@/utils/seo/location-query"

export interface CanonicalCityPair {
    province: string
    city: string
    provinceSlug: string
    citySlug: string
}

export interface CityLandingPageData {
    cafes: CityCafeCard[]
    canonical: CanonicalCityPair
    otherCities: CityLocation[]
}

export type CityCafesResult =
    | { ok: true; cafes: CityCafeCard[]; canonical: CanonicalCityPair }
    | { ok: false }

export type CityLandingResult =
    | { ok: true; data: CityLandingPageData }
    | { ok: false }

export function displayNameFromSlug(slug: string): string {
    return slug
        .split("-")
        .filter(Boolean)
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(" ")
}

export function canonicalCityFromCafes(
    cafes: readonly Pick<CityCafeCard, "province" | "city_municipality">[],
    provinceSlug: string,
    citySlug: string,
): CanonicalCityPair {
    const requestedProvince = displayNameFromSlug(provinceSlug)
    const requestedCity = displayNameFromSlug(citySlug)
    const groups = groupCanonicalCities(
        cafes.map((cafe) => ({
            province: cafe.province,
            city: cafe.city_municipality,
        })),
    )
    const matching = groups.find(
        (group) =>
            isSameProvince(group.province, requestedProvince) &&
            isSameCity(group.city, requestedCity),
    )

    if (matching) {
        return {
            province: matching.province,
            city: matching.city,
            provinceSlug: matching.provinceSlug,
            citySlug: matching.citySlug,
        }
    }

    return {
        province: requestedProvince,
        city: requestedCity,
        provinceSlug: toCitySlug(requestedProvince),
        citySlug: toCitySlug(requestedCity),
    }
}

export function otherCitiesInProvince(
    locations: readonly CityLocation[],
    canonical: Pick<CanonicalCityPair, "province" | "city">,
): CityLocation[] {
    return locations.filter(
        (location) =>
            isSameProvince(location.province, canonical.province) &&
            !isSameCity(location.city, canonical.city),
    )
}

export function countCafeAmenities(cafes: readonly CityCafeCard[]) {
    return {
        wifi: cafes.filter((cafe) => cafe.has_wifi).length,
        outlets: cafes.filter((cafe) => cafe.has_sockets).length,
        petFriendly: cafes.filter((cafe) => cafe.is_pet_friendly).length,
        workFriendly: cafes.filter((cafe) => cafe.is_work_friendly).length,
    }
}

export function cityChipsFromLocations(locations: readonly CityLocation[]) {
    return locations.map((location) => ({
        name: location.city,
        href: cityLandingPath(location.province, location.city),
    }))
}

export async function fetchCityCafes(
    provinceSlug: string,
    citySlug: string,
): Promise<CityCafeCard[]> {
    const url = `${apiBaseUrl()}/v1/cafes/locations/${encodeURIComponent(provinceSlug)}/${encodeURIComponent(citySlug)}`
    const body = await fetchApiJson(url)
    if (!Array.isArray(body) || !body.every(isCafeCard)) {
        throw new Error(`Invalid city listing response: ${url}`)
    }
    return body
}

export async function fetchCityLocations(
    options: { revalidateSeconds?: number } = {},
): Promise<CityLocation[]> {
    const url = `${apiBaseUrl()}/v1/sitemap`
    const body = await fetchApiJson(url, options)
    if (
        !isRecord(body) ||
        !Array.isArray(body.locations) ||
        !body.locations.every(isCityLocation)
    ) {
        throw new Error(`Invalid sitemap feed response: ${url}`)
    }
    return body.locations
}

export async function loadCityCafes(
    provinceSlug: string,
    citySlug: string,
): Promise<CityCafesResult> {
    try {
        const cafes = await fetchCityCafes(provinceSlug, citySlug)
        return {
            ok: true,
            cafes,
            canonical: canonicalCityFromCafes(cafes, provinceSlug, citySlug),
        }
    } catch (error) {
        console.error("Failed to load city cafes:", error)
        return { ok: false }
    }
}

export async function loadCityLanding(
    provinceSlug: string,
    citySlug: string,
): Promise<CityLandingResult> {
    try {
        const [cafes, locations] = await Promise.all([
            fetchCityCafes(provinceSlug, citySlug),
            fetchCityLocations(),
        ])
        const canonical = canonicalCityFromCafes(cafes, provinceSlug, citySlug)
        return {
            ok: true,
            data: {
                cafes,
                canonical,
                otherCities: otherCitiesInProvince(locations, canonical),
            },
        }
    } catch (error) {
        console.error("Failed to load city landing page:", error)
        return { ok: false }
    }
}

/**
 * Permanent target for a non-canonical city URL, or null when the requested
 * URL is already canonical, the city has no public cafes, or the API read
 * failed (the page renders its error state in that case).
 */
export async function canonicalCityRedirectPath(
    provinceSlug: string,
    citySlug: string,
): Promise<string | null> {
    try {
        const cafes = await fetchCityCafes(provinceSlug, citySlug)
        if (cafes.length === 0) return null
        const canonical = canonicalCityFromCafes(cafes, provinceSlug, citySlug)
        if (
            canonical.provinceSlug === provinceSlug &&
            canonical.citySlug === citySlug
        ) {
            return null
        }
        return cityLandingPath(canonical.province, canonical.city)
    } catch {
        return null
    }
}
