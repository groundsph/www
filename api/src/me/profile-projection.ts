import type { MeProfile, PublicProfile } from "./types"

/**
 * Project a profile onto the fields the public may read. The private
 * `dietary_allergens` preference is removed here rather than filtered later,
 * so no public profile response can carry it by accident.
 */
export function toPublicProfile(profile: MeProfile): PublicProfile {
    const {
        dietary_allergens: _dietaryAllergens,
        ...publicFields
    } = profile
    return publicFields
}
