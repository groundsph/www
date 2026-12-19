import { CAFE_SELECT_SQL, mapCafeRow, type CafeCardRow } from "./cafe-mapper"
import { queryRows } from "./database"
import { publicCafeWhere } from "./filters"

function normalizeSegment(segment: string): string {
    return segment.trim().replace(/-/g, " ").replace(/\s+/g, " ")
}

/**
 * City landing-page listing. Both the city and its province must match;
 * public visibility applies and hidden-gem cafes stay listed.
 */
export async function getCityLandingCafes(province: string, city: string) {
    const provinceTerm = normalizeSegment(province)
    const cityTerm = normalizeSegment(city)

    const rows = await queryRows<CafeCardRow>(
        `SELECT ${CAFE_SELECT_SQL}
         FROM cafes
         LEFT JOIN cafe_rating_stats ON cafe_rating_stats.cafe_id = cafes.id
         WHERE ${publicCafeWhere()}
           AND cafes.city_municipality ILIKE $1
           AND cafes.province ILIKE $2
         ORDER BY cafes.name ASC`,
        [`%${cityTerm}%`, `%${provinceTerm}%`],
    )

    return rows.map(mapCafeRow)
}
