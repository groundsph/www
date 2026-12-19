export const PLACEHOLDER_THUMBNAIL = "placeholder"

export function toStoredThumbnail(thumbnail: string | null | undefined): string {
    return thumbnail ?? PLACEHOLDER_THUMBNAIL
}

/** Explicit cafe columns for card/list queries; never `select *`. */
export const CAFE_SELECT_SQL = `
    cafes.id,
    cafes.name,
    cafes.slug,
    cafes.thumbnail,
    cafes.gallery,
    cafes.description,
    cafes.address_display,
    cafes.area,
    cafes.city_municipality,
    cafes.province,
    cafes.region,
    cafes.lat,
    cafes.lng,
    cafes.price_level,
    cafes.coffee_style,
    cafes.roaster,
    cafes.brew_methods,
    cafes.specialty,
    cafes.milk_options,
    cafes.tags,
    cafes.operating_hours,
    cafes.socials,
    cafes.phone,
    cafes.email,
    cafes.website_url,
    cafes.payment_methods,
    cafes.has_wifi,
    cafes.has_smoking,
    cafes.has_sockets,
    cafes.has_aircon,
    cafes.has_parking,
    cafes.has_outdoor_seating,
    cafes.has_indoor_seating,
    cafes.has_restroom,
    cafes.has_bidet,
    cafes.has_non_dairy,
    cafes.has_decaf,
    cafes.is_pet_friendly,
    cafes.is_work_friendly,
    cafes.serves_food,
    cafes.is_active,
    cafes.is_published,
    cafes.is_verified,
    cafes.is_claimed,
    cafes.owner_ids,
    cafes.contributor_id,
    cafes.featured_until,
    cafes.is_hidden_gem,
    cafes.finding_hint,
    cafes.is_chain,
    cafes.is_halal_certified,
    cafes.straw_type,
    cafes.straw_type_other,
    cafes.created_at,
    cafes.updated_at,
    cafe_rating_stats.average_rating AS average_rating,
    cafe_rating_stats.total_reviews AS total_reviews
`

export interface CafeCardRow {
    id: string
    name: string
    slug: string
    thumbnail: string | null
    gallery: string[] | null
    description: string | null
    address_display: string
    area: string | null
    city_municipality: string
    province: string
    region: string
    lat: number | null
    lng: number | null
    price_level: string | null
    coffee_style: string | null
    roaster: string | null
    brew_methods: string[] | null
    specialty: string[] | null
    milk_options: string[] | null
    tags: string[] | null
    operating_hours: unknown
    socials: unknown
    phone: string | null
    email: string | null
    website_url: string | null
    payment_methods: string | null
    has_wifi: boolean | null
    has_smoking: boolean | null
    has_sockets: boolean | null
    has_aircon: boolean | null
    has_parking: boolean | null
    has_outdoor_seating: boolean | null
    has_indoor_seating: boolean | null
    has_restroom: boolean | null
    has_bidet: boolean | null
    has_non_dairy: boolean | null
    has_decaf: boolean | null
    is_pet_friendly: boolean | null
    is_work_friendly: boolean | null
    serves_food: boolean | null
    is_active: boolean | null
    is_published: boolean | null
    is_verified: boolean | null
    is_claimed: boolean | null
    owner_ids: string[] | null
    contributor_id: string | null
    featured_until: Date | string | null
    is_hidden_gem: boolean | null
    finding_hint: string | null
    is_chain: boolean | null
    is_halal_certified: boolean | null
    straw_type: string | null
    straw_type_other: string | null
    created_at: Date | string | null
    updated_at: Date | string | null
    average_rating: number | string | null
    total_reviews: number | string | null
}

function toIso(value: Date | string | null): string | null {
    if (value === null || value === undefined) return null
    if (value instanceof Date) return value.toISOString()
    return new Date(value).toISOString()
}

export function mapCafeRow(row: CafeCardRow) {
    return {
        id: row.id,
        name: row.name,
        slug: row.slug,
        thumbnail: toStoredThumbnail(row.thumbnail),
        gallery: row.gallery ?? null,
        description: row.description,
        address_display: row.address_display,
        area: row.area,
        city_municipality: row.city_municipality,
        province: row.province,
        region: row.region,
        lat: row.lat,
        lng: row.lng,
        price_level: row.price_level,
        coffee_style: row.coffee_style,
        roaster: row.roaster,
        brew_methods: row.brew_methods,
        specialty: row.specialty,
        milk_options: row.milk_options,
        tags: row.tags,
        operating_hours: row.operating_hours,
        socials: row.socials,
        phone: row.phone,
        email: row.email,
        website_url: row.website_url,
        payment_methods: row.payment_methods,
        has_wifi: row.has_wifi,
        has_smoking: row.has_smoking,
        has_sockets: row.has_sockets,
        has_aircon: row.has_aircon,
        has_parking: row.has_parking,
        has_outdoor_seating: row.has_outdoor_seating,
        has_indoor_seating: row.has_indoor_seating,
        has_restroom: row.has_restroom,
        has_bidet: row.has_bidet,
        has_non_dairy: row.has_non_dairy,
        has_decaf: row.has_decaf,
        is_pet_friendly: row.is_pet_friendly,
        is_work_friendly: row.is_work_friendly,
        serves_food: row.serves_food,
        is_active: row.is_active,
        is_published: row.is_published,
        is_verified: row.is_verified,
        is_claimed: row.is_claimed,
        owner_ids: row.owner_ids,
        contributor_id: row.contributor_id,
        featured_until: toIso(row.featured_until),
        is_hidden_gem: row.is_hidden_gem ?? false,
        finding_hint: row.finding_hint ?? null,
        is_chain: row.is_chain ?? false,
        is_halal_certified: row.is_halal_certified ?? false,
        straw_type: row.straw_type ?? "",
        straw_type_other: row.straw_type_other ?? "",
        created_at: toIso(row.created_at),
        updated_at: toIso(row.updated_at),
        average_rating: row.average_rating == null ? null : Number(row.average_rating),
        total_reviews: row.total_reviews == null ? null : Number(row.total_reviews),
    }
}
