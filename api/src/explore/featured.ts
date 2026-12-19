import { CAFE_SELECT_SQL, mapCafeRow, type CafeCardRow } from "./cafe-mapper"
import { queryRows } from "./database"
import { publicCafeWhere } from "./filters"
import { getManilaDayOfYear } from "./manila-calendar"

async function loadPublicCafe(cafeId: string) {
    const rows = await queryRows<CafeCardRow>(
        `SELECT ${CAFE_SELECT_SQL}
         FROM cafes
         LEFT JOIN cafe_rating_stats ON cafe_rating_stats.cafe_id = cafes.id
         WHERE cafes.id = $1
           AND (cafes.is_chain = false OR cafes.is_chain IS NULL)
           AND ${publicCafeWhere()}
         LIMIT 1`,
        [cafeId],
    )
    return rows[0] ? mapCafeRow(rows[0]) : null
}

/**
 * The daily featured cafe: an active, highest-priority hero schedule wins;
 * otherwise the top-rated eligible cafe rotates by the Manila day of year.
 */
export async function getDailyFeatured(now: Date = new Date()) {
    const scheduled = await queryRows<{ cafe_id: string }>(
        `SELECT cafe_id
         FROM featured_schedules
         WHERE slot_type = 'hero'
           AND is_active = true
           AND start_date <= $1
           AND end_date >= $1
         ORDER BY priority DESC
         LIMIT 1`,
        [now],
    )

    if (scheduled[0]?.cafe_id) {
        const featured = await loadPublicCafe(scheduled[0].cafe_id)
        if (featured) return featured
    }

    const rows = await queryRows<CafeCardRow>(
        `SELECT ${CAFE_SELECT_SQL}
         FROM cafes
         LEFT JOIN cafe_rating_stats ON cafe_rating_stats.cafe_id = cafes.id
         WHERE cafes.is_hidden_gem = false
           AND cafes.is_chain = false
           AND cafes.thumbnail <> 'placeholder'
           AND ${publicCafeWhere()}
         ORDER BY cafe_rating_stats.average_rating DESC
         LIMIT 10`,
    )

    if (rows.length === 0) return null

    const dayOfYear = getManilaDayOfYear(now)
    return mapCafeRow(rows[dayOfYear % rows.length]!)
}

/**
 * A cafe featured for the caller's city, region or the global slot. Schedule
 * contexts are checked city -> region -> global, then the top-rated eligible
 * cafe rotates by Manila day of year within the city or region.
 */
export async function getLocationFeatured(
    city?: string | null,
    region?: string | null,
    now: Date = new Date(),
) {
    const cityTerm = city?.trim() || null
    const regionTerm = region?.trim() || null
    if (!cityTerm && !regionTerm) return null

    const dayOfYear = getManilaDayOfYear(now)

    const scheduleConditions: Array<{ sql: string; params: unknown[] }> = []
    if (cityTerm) {
        scheduleConditions.push({
            sql: "region_context ILIKE $2",
            params: [cityTerm],
        })
    }
    if (regionTerm) {
        scheduleConditions.push({
            sql: "region_context ILIKE $2",
            params: [`%${regionTerm}%`],
        })
    }
    scheduleConditions.push({ sql: "region_context IS NULL", params: [] })

    for (const condition of scheduleConditions) {
        const scheduled = await queryRows<{ cafe_id: string }>(
            `SELECT cafe_id
             FROM featured_schedules
             WHERE slot_type = 'hero'
               AND is_active = true
               AND ${condition.sql}
               AND start_date <= $1
               AND end_date >= $1
             ORDER BY priority DESC
             LIMIT 1`,
            [now, ...condition.params],
        )
        if (scheduled[0]?.cafe_id) {
            const featured = await loadPublicCafe(scheduled[0].cafe_id)
            if (featured) return featured
        }
    }

    if (cityTerm) {
        const cityRows = await queryRows<CafeCardRow>(
            `SELECT ${CAFE_SELECT_SQL}
             FROM cafes
             LEFT JOIN cafe_rating_stats ON cafe_rating_stats.cafe_id = cafes.id
             WHERE cafes.is_hidden_gem = false
               AND cafes.is_chain = false
               AND cafes.thumbnail <> 'placeholder'
               AND cafes.city_municipality ILIKE $1
               AND ${publicCafeWhere()}
             ORDER BY cafe_rating_stats.average_rating DESC
             LIMIT 10`,
            [`%${cityTerm}%`],
        )
        if (cityRows.length > 0) {
            return mapCafeRow(cityRows[dayOfYear % cityRows.length]!)
        }
    }

    if (regionTerm) {
        const regionRows = await queryRows<CafeCardRow>(
            `SELECT ${CAFE_SELECT_SQL}
             FROM cafes
             LEFT JOIN cafe_rating_stats ON cafe_rating_stats.cafe_id = cafes.id
             WHERE cafes.is_hidden_gem = false
               AND cafes.is_chain = false
               AND cafes.thumbnail <> 'placeholder'
               AND cafes.region ILIKE $1
               AND ${publicCafeWhere()}
             ORDER BY cafe_rating_stats.average_rating DESC
             LIMIT 10`,
            [`%${regionTerm}%`],
        )
        if (regionRows.length > 0) {
            return mapCafeRow(regionRows[dayOfYear % regionRows.length]!)
        }
    }

    return null
}
