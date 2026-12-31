import { listCafes, type CafeListPage } from "@/utils/api-client"
import type { CityLocation } from "@/utils/api-validation"
import { fetchCityLocations } from "@/utils/seo/city-landing"

export const CAFES_CATALOGUE_REVALIDATE_SECONDS = 300

export interface CafesCatalogueData {
    initialPage: CafeListPage
    cities: CityLocation[]
}

export type CafesCatalogueResult =
    | { ok: true; data: CafesCatalogueData }
    | { ok: false }

export async function loadCafesCatalogue(): Promise<CafesCatalogueResult> {
    try {
        const [page, cities] = await Promise.all([
            listCafes(
                { sort: "recommended", limit: 10 },
                { revalidateSeconds: CAFES_CATALOGUE_REVALIDATE_SECONDS },
            ),
            fetchCityLocations({
                revalidateSeconds: CAFES_CATALOGUE_REVALIDATE_SECONDS,
            }),
        ])
        return {
            ok: true,
            data: {
                initialPage: page,
                cities,
            },
        }
    } catch (error) {
        console.error("Failed to load cafes catalogue:", error)
        return { ok: false }
    }
}
