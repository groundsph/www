export const DEFAULT_PASSPORT = {
    visited_ids: [] as string[],
    favorite_ids: [] as string[],
    wishlist_ids: [] as string[],
    favorite_region: "",
}

export const DEFAULT_STATS = {
    scout_rank: "novice",
    activity_points: 0,
    total_photos: 0,
    total_reviews: 0,
    total_scouted: 0,
}

export interface ProfileColumns {
    username: string
    bio: string | null
    isSupporter: boolean
    supportSince: Date | null
    supporterExpiresAt: Date | null
    totalContribution: number
    profileCompleted: boolean
    isPrivate: boolean
    passport: Record<string, unknown>
    stats: Record<string, unknown>
    moderatorRegions: string[] | null
    dietaryAllergens: string[] | null
}

/**
 * Derive a profile username from an account's email local part, using the same
 * rules as the existing `handle_new_user` database trigger so both rows agree
 * while the trigger still runs.
 */
export function baseUsernameFromEmail(
    email: string | null | undefined,
    id: string
): string {
    const fallback = `user_${id.slice(0, 8)}`
    if (!email) return fallback

    const localPart = email.split("@")[0] ?? ""
    const sanitized = localPart.replace(/[^a-zA-Z0-9_]/g, "")
    return sanitized.length < 3 ? fallback : sanitized
}

/** Append the first free numeric suffix to the base username. */
export function chooseUniqueUsername(
    base: string,
    existingUsernames: Iterable<string>
): string {
    const taken = new Set(existingUsernames)
    let candidate = base
    let counter = 0
    while (taken.has(candidate)) {
        counter += 1
        candidate = `${base}${counter}`
    }
    return candidate
}

export function profileFieldsForNewUser(
    user: { id: string; email?: string | null },
    existingUsernames: Iterable<string>
): ProfileColumns {
    const base = baseUsernameFromEmail(user.email, user.id)
    return {
        username: chooseUniqueUsername(base, existingUsernames),
        bio: null,
        isSupporter: false,
        supportSince: null,
        supporterExpiresAt: null,
        totalContribution: 0,
        profileCompleted: false,
        isPrivate: false,
        passport: {
            ...DEFAULT_PASSPORT,
            visited_ids: [],
            favorite_ids: [],
            wishlist_ids: [],
        },
        stats: { ...DEFAULT_STATS },
        moderatorRegions: null,
        dietaryAllergens: null,
    }
}
