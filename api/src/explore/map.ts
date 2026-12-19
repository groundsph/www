import { CAFE_SELECT_SQL, mapCafeRow, type CafeCardRow } from "./cafe-mapper"
import { queryRows } from "./database"
import { publicCafeWhere } from "./filters"
import { getManilaWeekdayKey } from "./manila-calendar"

export interface MapBounds {
    swLat: number
    swLng: number
    neLat: number
    neLng: number
    includeChains?: boolean
    is_24_7?: boolean
    isHalalCertified?: boolean
}

export async function getCafesInBounds(bounds: MapBounds) {
    const clauses = [
        "cafes.is_hidden_gem = false",
        publicCafeWhere(),
    ]
    const params: unknown[] = []

    if (!bounds.includeChains) {
        clauses.push("(cafes.is_chain = false OR cafes.is_chain IS NULL)")
    }
    if (bounds.is_24_7) {
        params.push(getManilaWeekdayKey())
        clauses.push(`EXISTS (
            SELECT 1 FROM jsonb_array_elements(cafes.operating_hours) elem
            WHERE elem->>'day' = $${params.length} AND elem->>'is_24_hours' = 'true'
        )`)
    }
    if (bounds.isHalalCertified) {
        clauses.push("cafes.is_halal_certified = true")
    }

    params.push(bounds.swLat, bounds.neLat, bounds.swLng, bounds.neLng)
    const swLat = params.length - 3
    const neLat = params.length - 2
    const swLng = params.length - 1
    const neLng = params.length

    clauses.push(
        `cafes.lat >= $${swLat}`,
        `cafes.lat <= $${neLat}`,
        `cafes.lng >= $${swLng}`,
        `cafes.lng <= $${neLng}`,
    )

    const rows = await queryRows<CafeCardRow>(
        `SELECT ${CAFE_SELECT_SQL}
         FROM cafes
         LEFT JOIN cafe_rating_stats ON cafe_rating_stats.cafe_id = cafes.id
         WHERE ${clauses.join(" AND ")}
         ORDER BY cafes.name ASC
         LIMIT 200`,
        params,
    )

    return rows.map(mapCafeRow)
}
