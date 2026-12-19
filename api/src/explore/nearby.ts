import { queryRows } from "./database"
import { publicCafeWhere } from "./filters"
import { toStoredThumbnail } from "./cafe-mapper"

export interface NearbyCafeDetail {
    id: string
    name: string
    slug: string
    thumbnail: string
    distance: number
    address: string
    city: string | null
    lat: number | null
    lng: number | null
    priceLevel: string | null
    averageRating: number | null
    totalReviews: number | null
    operatingHours: unknown
    hasWifi: boolean | null
    hasSockets: boolean | null
    hasAircon: boolean | null
    isPetFriendly: boolean | null
    hasOutdoorSeating: boolean | null
    isWorkFriendly: boolean | null
}

interface NearbyRow {
    id: string
    name: string
    slug: string
    thumbnail: string | null
    address: string
    city: string | null
    lat: number | null
    lng: number | null
    price_level: string | null
    operating_hours: unknown
    has_wifi: boolean | null
    has_sockets: boolean | null
    has_aircon: boolean | null
    is_pet_friendly: boolean | null
    has_outdoor_seating: boolean | null
    is_work_friendly: boolean | null
    average_rating: number | string | null
    total_reviews: number | string | null
    distance: number | string
}

/**
 * Find public cafes within a radius of a coordinate. The bounding box
 * prefilters in SQL, the circle filters the returned rows, and Test cafes and
 * unpublished/deactivated listings never appear.
 */
export async function getNearbyCafes(
    lat: number,
    lng: number,
    limit: number = 5,
    radiusInMeters: number = 150,
): Promise<NearbyCafeDetail[]> {
    const delta = (radiusInMeters / 111000) * 1.5
    const distanceSql = `(
        6371000 * acos(
            cos(radians($1)) * cos(radians(cafes.lat)) *
            cos(radians(cafes.lng) - radians($2)) +
            sin(radians($1)) * sin(radians(cafes.lat))
        )
    )`

    const rows = await queryRows<NearbyRow>(
        `SELECT
            cafes.id,
            cafes.name,
            cafes.slug,
            cafes.thumbnail,
            cafes.address_display AS address,
            cafes.city_municipality AS city,
            cafes.lat,
            cafes.lng,
            cafes.price_level,
            cafes.operating_hours,
            cafes.has_wifi,
            cafes.has_sockets,
            cafes.has_aircon,
            cafes.is_pet_friendly,
            cafes.has_outdoor_seating,
            cafes.is_work_friendly,
            cafe_rating_stats.average_rating AS average_rating,
            cafe_rating_stats.total_reviews AS total_reviews,
            ${distanceSql} AS distance
         FROM cafes
         LEFT JOIN cafe_rating_stats ON cafe_rating_stats.cafe_id = cafes.id
         WHERE cafes.lat IS NOT NULL
           AND cafes.lng IS NOT NULL
           AND cafes.lat BETWEEN $3 AND $4
           AND cafes.lng BETWEEN $5 AND $6
           AND ${publicCafeWhere()}
         ORDER BY distance ASC
         LIMIT $7`,
        [
            lat,
            lng,
            lat - delta,
            lat + delta,
            lng - delta,
            lng + delta,
            limit,
        ],
    )

    return rows
        .filter((row) => Number(row.distance) <= radiusInMeters)
        .map((row) => ({
            id: row.id,
            name: row.name,
            slug: row.slug,
            thumbnail: toStoredThumbnail(row.thumbnail),
            distance: Math.round(Number(row.distance)),
            address: row.address,
            city: row.city ?? null,
            lat: row.lat ?? null,
            lng: row.lng ?? null,
            priceLevel: row.price_level ?? null,
            averageRating: row.average_rating == null ? null : Number(row.average_rating),
            totalReviews: row.total_reviews == null ? null : Number(row.total_reviews),
            operatingHours: row.operating_hours ?? null,
            hasWifi: row.has_wifi ?? null,
            hasSockets: row.has_sockets ?? null,
            hasAircon: row.has_aircon ?? null,
            isPetFriendly: row.is_pet_friendly ?? null,
            hasOutdoorSeating: row.has_outdoor_seating ?? null,
            isWorkFriendly: row.is_work_friendly ?? null,
        }))
}
