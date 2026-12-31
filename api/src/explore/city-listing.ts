import { isSameCity, isSameProvince, normalizeProvinceName } from "@/utils/canonical-city"
import { CAFE_SELECT_SQL, mapCafeRow, type CafeCardRow } from "./cafe-mapper"
import { queryRows } from "./database"
import { publicCafeWhere } from "./filters"

/**
 * Stored city spellings that are the same canonical city as `city`, resolved
 * through the shared pure rule so SQL never reimplements normalization.
 */
export async function matchingStoredCityNames(city: string): Promise<string[]> {
    const rows = await queryRows<{ city_municipality: string }>(
        `SELECT DISTINCT city_municipality
         FROM cafes
         WHERE ${publicCafeWhere()}
           AND city_municipality IS NOT NULL`,
    )
    return rows
        .map((row) => row.city_municipality)
        .filter((stored) => isSameCity(stored, city))
}

/**
 * City landing-page listing. Both the city and its province must match the
 * same canonical place; public visibility applies and hidden-gem cafes stay
 * listed.
 */
export async function getCityLandingCafes(province: string, city: string) {
    const provinceToken = normalizeProvinceName(province).split(" ")[0]
    if (!provinceToken) return []

    const rows = await queryRows<CafeCardRow>(
        `SELECT ${CAFE_SELECT_SQL}
         FROM cafes
         LEFT JOIN cafe_rating_stats ON cafe_rating_stats.cafe_id = cafes.id
         WHERE ${publicCafeWhere()}
           AND cafes.province ILIKE $1
         ORDER BY cafes.name ASC`,
        [`%${provinceToken}%`],
    )

    return rows
        .filter(
            (row) =>
                isSameProvince(row.province, province) &&
                isSameCity(row.city_municipality, city),
        )
        .map(mapCafeRow)
}
