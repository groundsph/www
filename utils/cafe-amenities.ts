/**
 * Amenity labels for a cafe row, in the fixed order the cafe page shows them.
 *
 * Kept as a pure function so every surface (cafe page chips, the random-cafe
 * card, future iOS/API payloads) agrees on the vocabulary and the order.
 */

export interface CafeAmenityFlags {
    has_wifi?: boolean | null
    has_sockets?: boolean | null
    has_parking?: boolean | null
    has_aircon?: boolean | null
    is_pet_friendly?: boolean | null
    has_outdoor_seating?: boolean | null
    has_indoor_seating?: boolean | null
    has_restroom?: boolean | null
    has_bidet?: boolean | null
    has_non_dairy?: boolean | null
    has_decaf?: boolean | null
    is_work_friendly?: boolean | null
    is_halal_certified?: boolean | null
    has_smoking?: boolean | null
    serves_food?: boolean | null
}

const AMENITY_LABELS: Array<[keyof CafeAmenityFlags, string]> = [
    ["has_wifi", "WiFi"],
    ["has_sockets", "Power Outlets"],
    ["has_parking", "Parking"],
    ["has_aircon", "Aircon"],
    ["is_pet_friendly", "Pet Friendly"],
    ["has_outdoor_seating", "Outdoor Seating"],
    ["has_indoor_seating", "Indoor Seating"],
    ["has_restroom", "Restroom"],
    ["has_bidet", "Bidet"],
    ["has_non_dairy", "Non-Dairy Milk"],
    ["has_decaf", "Decaf"],
    ["is_work_friendly", "Work Friendly"],
    ["is_halal_certified", "Halal Certified"],
    ["has_smoking", "Smoking Area"],
    ["serves_food", "Serves Food"],
]

/** Labels for the amenities a cafe actually has, in display order. */
export function getCafeAmenities(cafe: CafeAmenityFlags): string[] {
    return AMENITY_LABELS.filter(([key]) => cafe[key] === true).map(
        ([, label]) => label
    )
}
