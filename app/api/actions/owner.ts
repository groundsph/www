'use server'

import { db } from "@/db"
import { toStoredThumbnail } from "@/utils/extras"
import { normalizeAllergens } from "@/utils/allergens"
import {
    cafes,
    cafeStories,
    cafeMenuItems,
    cafeRatingStats,
    reviews,
    user as userTable,
    ownerReviewResponses,
    ownerVerificationRequests,
} from "@/db/schema"
import { eq, and, desc, inArray, sql, ne } from "drizzle-orm"
import { getCurrentUser } from "@/lib/auth"
import {
    OwnedCafe,
    OwnerVerificationRequest,
    OwnerReviewResponse,
    CafeMenuItem,
    OwnerActionResult,
    VerificationRequestForm,
    ReviewResponseForm,
    MenuItemForm,
    MenuItemResult,
} from "@/utils/types/owner"
import { CafeWithRatings } from "@/utils/types/extra"
import { logContribution, getChangedFields, generateChangeSummary } from "@/utils/contribution-logging"
import { serializePaymentMethods } from "@/utils/payment-methods"
import { revalidatePath } from "next/cache"
import { logSystemAction } from "./system-logs"
import { parseCafeImagesPatch } from "@/utils/validation/cafe-images"
import { recalculatePriceLevel } from "./price-level"
import { isOwnerEditableField } from "@/utils/owner/owner-editable-fields"
import { isCafeOwner } from "@/utils/owner/cafe-ownership"
import { deleteCafeImagesRemovedByPatch } from "@/utils/storage/deletion"
import { cafesColumns, cafeRatingStatsColumns, ownerReviewResponsesColumns, cafeMenuItemsColumns } from "./columns"

// ============================================
// Permission Checks
// ============================================

/**
 * Check if the current user is an owner of the specified cafe
 */
export async function isOwnerOfCafe(cafeId: string): Promise<boolean> {
    const user = await getCurrentUser()
    if (!user) return false

    return isCafeOwner(cafeId, user.id)
}

/**
 * Get cafe ID by slug (for slug-based routes)
 */
export async function getCafeIdBySlug(slug: string): Promise<string | null> {
    const result = await db
        .select({ id: cafes.id })
        .from(cafes)
        .where(eq(cafes.slug, slug))
        .limit(1)

    return result[0]?.id || null
}

/**
 * Get the current user ID if authenticated
 */
async function getCurrentUserId(): Promise<string | null> {
    const user = await getCurrentUser()
    return user?.id || null
}

// ============================================
// Owner Dashboard Data
// ============================================

/**
 * Get all cafes owned by the current user with subscription info
 */
export async function getOwnedCafes(): Promise<OwnedCafe[]> {
    const userId = await getCurrentUserId()
    if (!userId) return []

    // Get cafes where user is in owner_ids using raw SQL for array containment
    const cafesResult = await db
        .select({
            id: cafes.id,
            name: cafes.name,
            slug: cafes.slug,
            thumbnail: cafes.thumbnail,
            cityMunicipality: cafes.cityMunicipality,
            region: cafes.region,
            isVerified: cafes.isVerified,
            isPublished: cafes.isPublished,
        })
        .from(cafes)
        .where(sql`${cafes.ownerIds} @> ARRAY[${userId}]::uuid[]`)

    if (!cafesResult.length) return []

    const cafeIds = cafesResult.map(c => c.id)

    // Get rating stats for these cafes
    const ratingsResult = await db
        .select({
            cafeId: cafeRatingStats.cafeId,
            averageRating: cafeRatingStats.averageRating,
            totalReviews: cafeRatingStats.totalReviews,
        })
        .from(cafeRatingStats)
        .where(inArray(cafeRatingStats.cafeId, cafeIds))

    const ratingsMap = new Map(ratingsResult.map(r => [r.cafeId, r]))

    // Get reviews without owner responses (pending reviews)
    const reviewsWithResponsesResult = await db
        .select({ reviewId: ownerReviewResponses.reviewId })
        .from(ownerReviewResponses)

    const respondedReviewIds = new Set(reviewsWithResponsesResult.map(r => r.reviewId))

    const allReviewsResult = await db
        .select({ id: reviews.id, cafeId: reviews.cafeId })
        .from(reviews)
        .where(inArray(reviews.cafeId, cafeIds))

    const pendingReviewMap = new Map<string, number>()
    for (const review of allReviewsResult) {
        if (!respondedReviewIds.has(review.id)) {
            const count = pendingReviewMap.get(review.cafeId) || 0
            pendingReviewMap.set(review.cafeId, count + 1)
        }
    }

    return cafesResult.map(cafe => {
        const ratings = ratingsMap.get(cafe.id)
        return {
            id: cafe.id,
            name: cafe.name,
            slug: cafe.slug,
            thumbnail: toStoredThumbnail(cafe.thumbnail),
            city_municipality: cafe.cityMunicipality,
            region: cafe.region,
            is_verified: cafe.isVerified ?? false,
            is_published: cafe.isPublished ?? false,
            average_rating: ratings?.averageRating ?? null,
            total_reviews: ratings?.totalReviews ?? 0,
            pending_reviews: pendingReviewMap.get(cafe.id) || 0,
        }
    })
}

/**
 * Get a specific cafe for owner management (includes full details)
 */
export async function getCafeForOwnerManagement(cafeId: string): Promise<CafeWithRatings | null> {
    const isOwner = await isOwnerOfCafe(cafeId)
    if (!isOwner) return null

    const cafeResult = await db
        .select(cafesColumns).from(cafes)
        .where(eq(cafes.id, cafeId))
        .limit(1)

    const cafe = cafeResult[0]
    if (!cafe) return null

    // Get rating stats
    const ratingsResult = await db
        .select(cafeRatingStatsColumns).from(cafeRatingStats)
        .where(eq(cafeRatingStats.cafeId, cafeId))
        .limit(1)

    const ratings = ratingsResult[0]

    // Map to CafeWithRatings (snake_case)
    return {
        id: cafe.id,
        name: cafe.name,
        slug: cafe.slug,
        description: cafe.description,
        thumbnail: toStoredThumbnail(cafe.thumbnail),
        gallery: cafe.gallery,
        address_display: cafe.addressDisplay,
        area: cafe.area,
        city_municipality: cafe.cityMunicipality,
        province: cafe.province,
        region: cafe.region,
        lat: cafe.lat,
        lng: cafe.lng,
        price_level: cafe.priceLevel,
        coffee_style: cafe.coffeeStyle,
        roaster: cafe.roaster,
        brew_methods: cafe.brewMethods,
        specialty: cafe.specialty,
        milk_options: cafe.milkOptions,
        tags: cafe.tags,
        operating_hours: cafe.operatingHours as CafeWithRatings['operating_hours'],
        socials: cafe.socials as CafeWithRatings['socials'],
        phone: cafe.phone,
        email: cafe.email,
        website_url: cafe.websiteUrl,
        payment_methods: cafe.paymentMethods,
        has_wifi: cafe.hasWifi,
        has_smoking: cafe.hasSmoking,
        has_sockets: cafe.hasSockets,

        has_aircon: cafe.hasAircon,
        has_parking: cafe.hasParking,
        has_outdoor_seating: cafe.hasOutdoorSeating,
        has_indoor_seating: cafe.hasIndoorSeating,
        has_restroom: cafe.hasRestroom,
        has_bidet: cafe.hasBidet,
        has_non_dairy: cafe.hasNonDairy,
        has_decaf: cafe.hasDecaf,
        is_pet_friendly: cafe.isPetFriendly,
        is_work_friendly: cafe.isWorkFriendly,
        serves_food: cafe.servesFood,
        is_active: cafe.isActive,
        is_published: cafe.isPublished,
        is_verified: cafe.isVerified,
        is_claimed: cafe.isClaimed,
        owner_ids: cafe.ownerIds,
        contributor_id: cafe.contributorId,
        featured_until: cafe.featuredUntil?.toISOString() ?? null,
        created_at: cafe.createdAt?.toISOString() ?? null,
        updated_at: cafe.updatedAt?.toISOString() ?? null,
        average_rating: ratings?.averageRating ?? null,
        total_reviews: ratings?.totalReviews ?? 0,
        rating_distribution: ratings?.ratingDistribution as CafeWithRatings['rating_distribution'] ?? null,
        is_hidden_gem: cafe.isHiddenGem ?? false,
        finding_hint: cafe.findingHint ?? null,
        is_chain: cafe.isChain ?? false,
        badge_stamp_url: cafe.badgeStampUrl ?? null,
        is_halal_certified: cafe.isHalalCertified ?? false,
        straw_type: cafe.strawType ?? '',
        straw_type_other: cafe.strawTypeOther ?? '',
    }
}

/**
 * Get subscription details for a cafe
 */
// REMOVED: getCafeSubscription function

// ============================================
// Cafe Updates (Owner-level)
// ============================================

/**
 * Update cafe details as owner
 * All tiers can edit basic info
 */
export async function updateCafeAsOwner(
    cafeId: string,
    updates: Partial<{
        name: string
        description: string | null
        address_display: string
        area: string | null
        region: string
        province: string
        city_municipality: string
        lat: number
        lng: number
        has_wifi: boolean
        has_smoking: boolean
        has_sockets: boolean

        has_parking: boolean
        has_aircon: boolean
        is_pet_friendly: boolean
        has_outdoor_seating: boolean
        has_indoor_seating: boolean
        has_restroom: boolean
        has_bidet: boolean
        has_non_dairy: boolean
        milk_options: string[]
        serves_food: boolean
        is_work_friendly: boolean
        price_level: 'budget' | 'mid' | 'premium' | 'luxury'
        payment_methods: string
        specialty: string[]
        tags: string[]
        brew_methods: string[]
        roaster: string | null
        operating_hours: unknown
        website_url: string | null
        phone: string | null
        email: string | null
        socials: unknown
        is_hidden_gem: boolean
        finding_hint: string | null
        thumbnail: string | null
        gallery: string[]
        badge_stamp_url: string | null
        is_halal_certified: boolean
        straw_type: string
        straw_type_other: string
    }>
): Promise<OwnerActionResult> {
    const isOwner = await isOwnerOfCafe(cafeId)
    if (!isOwner) {
        return { success: false, error: 'Not authorized to edit this cafe' }
    }

    // SECURITY: `updates` arrives from the client and the TypeScript signature
    // disappears at runtime. Without this check, `fieldMap[key] || key` writes
    // any column of that name — including isVerified, isClaimed, isPublished
    // and ownerIds. Reject unknown keys loudly rather than dropping them
    // silently, which would surface as "I saved it and nothing happened".
    const rejectedKeys = Object.entries(updates)
        .filter(([key, value]) => value !== undefined && !isOwnerEditableField(key))
        .map(([key]) => key)

    if (rejectedKeys.length > 0) {
        console.error(
            '[updateCafeAsOwner] rejected non-editable fields:',
            rejectedKeys
        )
        return {
            success: false,
            error: `Cannot update ${rejectedKeys.join(', ')}`,
        }
    }

    const user = await getCurrentUser()

    // Fetch current cafe data for change detection
    const currentCafeResult = await db
        .select({
            name: cafes.name,
            description: cafes.description,
            addressDisplay: cafes.addressDisplay,
            area: cafes.area,
        })
        .from(cafes)
        .where(eq(cafes.id, cafeId))
        .limit(1)

    const currentCafe = currentCafeResult[0]

    // Map snake_case updates to camelCase for Drizzle
    const drizzleUpdates: Record<string, unknown> = {
        updatedAt: new Date(),
    }

    // Field mapping from snake_case to camelCase
    const fieldMap: Record<string, string> = {
        address_display: 'addressDisplay',
        has_wifi: 'hasWifi',
        has_smoking: 'hasSmoking',
        has_sockets: 'hasSockets',

        has_parking: 'hasParking',
        has_aircon: 'hasAircon',
        is_pet_friendly: 'isPetFriendly',
        has_outdoor_seating: 'hasOutdoorSeating',
        has_indoor_seating: 'hasIndoorSeating',
        has_restroom: 'hasRestroom',
        has_bidet: 'hasBidet',
        has_non_dairy: 'hasNonDairy',
        milk_options: 'milkOptions',
        serves_food: 'servesFood',
        is_work_friendly: 'isWorkFriendly',
        price_level: 'priceLevel',
        payment_methods: 'paymentMethods',
        brew_methods: 'brewMethods',
        operating_hours: 'operatingHours',
        website_url: 'websiteUrl',
        is_hidden_gem: 'isHiddenGem',
        finding_hint: 'findingHint',
        badge_stamp_url: 'badgeStampUrl',
        is_halal_certified: 'isHalalCertified',
        straw_type: 'strawType',
        straw_type_other: 'strawTypeOther',
        city_municipality: 'cityMunicipality',
    }

    for (const [key, value] of Object.entries(updates)) {
        if (value !== undefined) {
            const drizzleKey = fieldMap[key] ?? key
            // Payment methods arrive as free text from several surfaces, so keep
            // the stored vocabulary canonical at this single write funnel.
            drizzleUpdates[drizzleKey] =
                key === "payment_methods"
                    ? serializePaymentMethods(value as string)
                    : value
        }
    }

    try {
        await db.update(cafes)
            .set(drizzleUpdates)
            .where(eq(cafes.id, cafeId))
    } catch (error) {
        console.error('Error updating cafe:', error)
        return { success: false, error: 'Failed to update cafe' }
    }

    // Owner edits change the owner dashboard and the public listing, so drop the
    // cached payloads; otherwise a saved change still renders from stale data.
    revalidatePath("/owner/cafes/[slug]/edit", "page")
    revalidatePath("/owner/cafes")
    revalidatePath("/cafes/[slug]", "page")
    revalidatePath("/cafes")

    // Log contribution
    if (user) {
        const changedFields = currentCafe
            ? getChangedFields(currentCafe as Record<string, unknown>, updates as Record<string, unknown>)
            : Object.keys(updates)
        const summary = generateChangeSummary(changedFields)

        await logContribution(user.id, cafeId, 'UPDATE', {
            summary,
            source: 'owner_edit',
            cafe_name: (updates.name as string | undefined) || currentCafe?.name,
            changed_fields: changedFields
        })
    }

    return { success: true }
}

/**
 * Delete a cafe image as owner
 * Used when owners remove individual images from cafe thumbnail or gallery
 */
export async function deleteCafeImageAsOwner(
    cafeId: string,
    imageIdentifier: string
): Promise<OwnerActionResult> {
    const isOwner = await isOwnerOfCafe(cafeId)
    if (!isOwner) {
        return { success: false, error: 'Not authorized to manage this cafe' }
    }

    // The storage boundary binds the identifier to this cafe's row.
    const { deleteSingleCafeImageAction } = await import('@/utils/storage/actions')
    return deleteSingleCafeImageAction(cafeId, imageIdentifier)
}

/**
 * Persist only the cafe image fields (owner).
 */
export async function updateCafeImagesAsOwner(
    cafeId: string,
    patch: { thumbnail?: string | null; gallery?: string[] }
): Promise<OwnerActionResult> {
    const isOwner = await isOwnerOfCafe(cafeId)
    if (!isOwner) {
        return { success: false, error: 'Not authorized to manage this cafe' }
    }

    const parsed = parseCafeImagesPatch(patch)
    if (!parsed.ok) return { success: false, error: parsed.error }

    try {
        const previousResult = await db
            .select({ thumbnail: cafes.thumbnail, gallery: cafes.gallery })
            .from(cafes)
            .where(eq(cafes.id, cafeId))
            .limit(1)
        const previous = previousResult[0] ?? { thumbnail: null, gallery: null }

        await db
            .update(cafes)
            .set({
                ...(parsed.value.thumbnail !== undefined ? { thumbnail: parsed.value.thumbnail } : {}),
                ...(parsed.value.gallery !== undefined ? { gallery: parsed.value.gallery } : {}),
                updatedAt: new Date(),
            })
            .where(eq(cafes.id, cafeId))

        const deletion = await deleteCafeImagesRemovedByPatch(previous, {
            thumbnail: parsed.value.thumbnail !== undefined
                ? parsed.value.thumbnail
                : previous.thumbnail,
            gallery: parsed.value.gallery !== undefined
                ? parsed.value.gallery
                : (previous.gallery ?? []),
        })
        if (!deletion.success) {
            console.warn("Cafe images removed from the row but not storage:", deletion.error)
        }

        revalidatePath("/owner/cafes/[slug]/edit", "page")
        revalidatePath("/cafes/[slug]", "page")

        await logSystemAction(
            "update",
            "cafe",
            cafeId,
            null,
            parsed.value,
            { reason: "Cafe images updated by owner" }
        )

        return { success: true }
    } catch (error) {
        console.error("Error updating cafe images as owner:", error)
        return { success: false, error: "Failed to save images" }
    }
}

/**
 * Update or create cafe story as owner
 */
export async function updateCafeStory(
    cafeId: string,
    content: string
): Promise<OwnerActionResult> {
    const isOwner = await isOwnerOfCafe(cafeId)
    if (!isOwner) {
        return { success: false, error: 'Not authorized to manage this cafe' }
    }

    // Check if story exists
    const existingResult = await db
        .select({ id: cafeStories.id })
        .from(cafeStories)
        .where(eq(cafeStories.cafeId, cafeId))
        .limit(1)

    const existingStory = existingResult[0]

    try {
        if (existingStory) {
            // Update existing story
            await db.update(cafeStories)
                .set({
                    content,
                    updatedAt: new Date(),
                })
                .where(eq(cafeStories.cafeId, cafeId))
        } else {
            // Create new story
            await db.insert(cafeStories).values({
                cafeId,
                content,
            })
        }
    } catch (error) {
        console.error('[updateCafeStory] Error:', error)
        return { success: false, error: 'Failed to update story' }
    }

    return { success: true }
}

// ============================================
// Owner Verification
// ============================================

/**
 * Submit a verification request to claim a cafe
 */
export async function submitVerificationRequest(
    form: VerificationRequestForm
): Promise<OwnerActionResult> {
    const userId = await getCurrentUserId()
    if (!userId) {
        return { success: false, error: 'Not authenticated' }
    }

    // Check if there's already a pending request
    const existingResult = await db
        .select({ id: ownerVerificationRequests.id })
        .from(ownerVerificationRequests)
        .where(and(
            eq(ownerVerificationRequests.cafeId, form.cafe_id),
            eq(ownerVerificationRequests.userId, userId),
            eq(ownerVerificationRequests.status, 'pending')
        ))
        .limit(1)

    if (existingResult[0]) {
        return { success: false, error: 'You already have a pending verification request for this cafe' }
    }

    try {
        await db.insert(ownerVerificationRequests).values({
            cafeId: form.cafe_id,
            userId,
            verificationType: form.verification_type,
            proofUrls: form.proof_urls,
            notes: form.notes || null,
        })
    } catch (error) {
        console.error('Error submitting verification:', error)
        return { success: false, error: 'Failed to submit verification request' }
    }

    return { success: true }
}

/**
 * Get verification request status for a cafe
 */
export async function getVerificationStatus(
    cafeId: string
): Promise<OwnerVerificationRequest | null> {
    const userId = await getCurrentUserId()
    if (!userId) return null

    const result = await db
        .select({
            id: ownerVerificationRequests.id,
            cafeId: ownerVerificationRequests.cafeId,
            userId: ownerVerificationRequests.userId,
            verificationType: ownerVerificationRequests.verificationType,
            proofUrls: ownerVerificationRequests.proofUrls,
            notes: ownerVerificationRequests.notes,
            status: ownerVerificationRequests.status,
            adminNotes: ownerVerificationRequests.adminNotes,
            reviewedBy: ownerVerificationRequests.reviewedBy,
            reviewedAt: ownerVerificationRequests.reviewedAt,
            createdAt: ownerVerificationRequests.createdAt,
            cafeName: cafes.name,
            cafeSlug: cafes.slug,
            cafeThumbnail: cafes.thumbnail,
        })
        .from(ownerVerificationRequests)
        .leftJoin(cafes, eq(ownerVerificationRequests.cafeId, cafes.id))
        .where(and(
            eq(ownerVerificationRequests.cafeId, cafeId),
            eq(ownerVerificationRequests.userId, userId)
        ))
        .orderBy(desc(ownerVerificationRequests.createdAt))
        .limit(1)

    const row = result[0]
    if (!row) return null

    return {
        id: row.id,
        cafe_id: row.cafeId,
        user_id: row.userId,
        verification_type: row.verificationType,
        proof_urls: row.proofUrls,
        notes: row.notes,
        status: row.status as 'pending' | 'approved' | 'rejected',
        admin_notes: row.adminNotes,
        reviewed_by: row.reviewedBy,
        reviewed_at: row.reviewedAt?.toISOString() ?? null,
        created_at: row.createdAt?.toISOString() ?? null,
        cafe: row.cafeName ? {
            id: row.cafeId,
            name: row.cafeName,
            slug: row.cafeSlug!,
            thumbnail: row.cafeThumbnail,
        } : undefined,
    } as OwnerVerificationRequest
}

// ============================================
// Review Responses
// ============================================

/**
 * Get reviews for a cafe with owner response status and pin status
 */
export async function getCafeReviewsForOwner(cafeId: string): Promise<{
    id: string
    rating: number
    comment: string
    created_at: string | null
    is_pinned_by_owner: boolean
    pinned_at: string | null
    author: {
        id: string
        username: string
        display_name: string
        avatar_url: string | null
    }
    owner_response: OwnerReviewResponse | null
}[]> {
    const isOwner = await isOwnerOfCafe(cafeId)
    if (!isOwner) return []

    const reviewsResult = await db
        .select({
            id: reviews.id,
            rating: reviews.rating,
            comment: reviews.comment,
            createdAt: reviews.createdAt,
            isPinnedByOwner: reviews.isPinnedByOwner,
            pinnedAt: reviews.pinnedAt,
            authorId: userTable.id,
            authorUsername: userTable.username,
            authorDisplayName: userTable.name,
            authorAvatarUrl: userTable.image,
        })
        .from(reviews)
        .leftJoin(userTable, eq(reviews.userId, userTable.id))
        .where(and(
            eq(reviews.cafeId, cafeId),
            eq(reviews.status, 'published')
        ))
        .orderBy(desc(reviews.isPinnedByOwner), desc(reviews.createdAt))

    if (!reviewsResult.length) return []

    // Get owner responses for these reviews
    const reviewIds = reviewsResult.map(r => r.id)
    const responsesResult = await db
        .select(ownerReviewResponsesColumns).from(ownerReviewResponses)
        .where(inArray(ownerReviewResponses.reviewId, reviewIds))

    const responseMap = new Map(responsesResult.map(r => [r.reviewId, r]))

    return reviewsResult.map(review => ({
        id: review.id,
        rating: review.rating,
        comment: review.comment,
        created_at: review.createdAt?.toISOString() ?? null,
        is_pinned_by_owner: review.isPinnedByOwner ?? false,
        pinned_at: review.pinnedAt?.toISOString() ?? null,
        author: {
            id: review.authorId!,
            username: review.authorUsername!,
            display_name: review.authorDisplayName!,
            avatar_url: review.authorAvatarUrl,
        },
        owner_response: responseMap.get(review.id) ? {
            id: responseMap.get(review.id)!.id,
            review_id: responseMap.get(review.id)!.reviewId,
            owner_id: responseMap.get(review.id)!.ownerId,
            response: responseMap.get(review.id)!.response,
            created_at: responseMap.get(review.id)!.createdAt?.toISOString() ?? null,
            updated_at: responseMap.get(review.id)!.updatedAt?.toISOString() ?? null,
        } as OwnerReviewResponse : null,
    }))
}

/**
 * Respond to a review as cafe owner
 */
export async function respondToReview(
    form: ReviewResponseForm
): Promise<OwnerActionResult> {
    const userId = await getCurrentUserId()
    if (!userId) {
        return { success: false, error: 'Not authenticated' }
    }

    // Verify user owns the cafe this review belongs to
    const reviewResult = await db
        .select({ cafeId: reviews.cafeId })
        .from(reviews)
        .where(eq(reviews.id, form.review_id))
        .limit(1)

    const review = reviewResult[0]
    if (!review) {
        return { success: false, error: 'Review not found' }
    }

    const isOwner = await isOwnerOfCafe(review.cafeId)
    if (!isOwner) {
        return { success: false, error: 'Not authorized to respond to this review' }
    }

    // Check if response already exists
    const existingResult = await db
        .select({ id: ownerReviewResponses.id })
        .from(ownerReviewResponses)
        .where(eq(ownerReviewResponses.reviewId, form.review_id))
        .limit(1)

    try {
        if (existingResult[0]) {
            // Update existing response
            await db.update(ownerReviewResponses)
                .set({
                    response: form.response,
                    updatedAt: new Date(),
                })
                .where(eq(ownerReviewResponses.id, existingResult[0].id))
        } else {
            // Create new response
            await db.insert(ownerReviewResponses).values({
                reviewId: form.review_id,
                ownerId: userId,
                response: form.response,
            })
        }
    } catch (error) {
        console.error('Error with response:', error)
        return { success: false, error: 'Failed to submit response' }
    }

    return { success: true }
}

/**
 * Delete an owner response
 */
export async function deleteReviewResponse(
    responseId: string
): Promise<OwnerActionResult> {
    const userId = await getCurrentUserId()
    if (!userId) {
        return { success: false, error: 'Not authenticated' }
    }

    try {
        await db.delete(ownerReviewResponses)
            .where(and(
                eq(ownerReviewResponses.id, responseId),
                eq(ownerReviewResponses.ownerId, userId)
            ))
    } catch (error) {
        console.error('Error deleting response:', error)
        return { success: false, error: 'Failed to delete response' }
    }

    return { success: true }
}

// ============================================
// Review Pinning (Premium Feature)
// ============================================

/**
 * Pin a review (Premium only, max 3 pinned)
 */
export async function pinReview(
    reviewId: string,
    cafeId: string
): Promise<OwnerActionResult> {
    const userId = await getCurrentUserId()
    if (!userId) {
        return { success: false, error: 'Not authenticated' }
    }

    // Check ownership
    const isOwner = await isOwnerOfCafe(cafeId)
    if (!isOwner) {
        return { success: false, error: 'Not authorized' }
    }

    // Check count of currently pinned reviews (max 3)
    const countResult = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(reviews)
        .where(and(
            eq(reviews.cafeId, cafeId),
            eq(reviews.isPinnedByOwner, true)
        ))

    const pinnedCount = countResult[0]?.count || 0
    if (pinnedCount >= 3) {
        return { success: false, error: 'Maximum 3 reviews can be pinned' }
    }

    // Pin the review
    try {
        await db.update(reviews)
            .set({
                isPinnedByOwner: true,
                pinnedAt: new Date(),
            })
            .where(and(
                eq(reviews.id, reviewId),
                eq(reviews.cafeId, cafeId)
            ))
    } catch (error) {
        console.error('Error pinning review:', error)
        return { success: false, error: 'Failed to pin review' }
    }

    return { success: true }
}

/**
 * Unpin a review
 */
export async function unpinReview(
    reviewId: string,
    cafeId: string
): Promise<OwnerActionResult> {
    const userId = await getCurrentUserId()
    if (!userId) {
        return { success: false, error: 'Not authenticated' }
    }

    // Check ownership
    const isOwner = await isOwnerOfCafe(cafeId)
    if (!isOwner) {
        return { success: false, error: 'Not authorized' }
    }

    // Unpin the review
    try {
        await db.update(reviews)
            .set({
                isPinnedByOwner: false,
                pinnedAt: null,
            })
            .where(and(
                eq(reviews.id, reviewId),
                eq(reviews.cafeId, cafeId)
            ))
    } catch (error) {
        console.error('Error unpinning review:', error)
        return { success: false, error: 'Failed to unpin review' }
    }

    return { success: true }
}

// ============================================
// Menu Management (Pro/Premium Feature)
// ============================================

/**
 * Get menu items for a cafe
 */
export async function getCafeMenuItems(cafeId: string): Promise<CafeMenuItem[]> {
    const result = await db
        .select(cafeMenuItemsColumns).from(cafeMenuItems)
        .where(eq(cafeMenuItems.cafeId, cafeId))
        .orderBy(cafeMenuItems.category, cafeMenuItems.sortOrder)

    return result.map(item => ({
        id: item.id,
        cafe_id: item.cafeId,
        name: item.name,
        description: item.description,
        category: item.category,
        price: item.price,
        image_url: item.imageUrl,
        is_available: item.isAvailable ?? true,
        is_signature: item.isSignature ?? false,
        is_showcased: item.isShowcased ?? false,
        is_food: item.isFood ?? false,
        is_hot: item.isHot ?? false,
        is_cold: item.isCold ?? false,
        calories: item.calories ?? null,
        is_vegan: item.isVegan ?? false,
        is_vegetarian: item.isVegetarian ?? false,
        allergens: item.allergens ?? null,
        size_options: item.sizeOptions ?? null,
        last_updated_by: item.lastUpdatedBy ?? null,
        community_submitted: item.communitySubmitted ?? false,
        sort_order: item.sortOrder ?? 0,
        created_at: item.createdAt?.toISOString() ?? null,
        updated_at: item.updatedAt?.toISOString() ?? null,
    }))
}

/**
 * Add a menu item (respects tier limits for owners, bypasses for admins)
 */
export async function addMenuItem(
    cafeId: string,
    item: MenuItemForm
): Promise<MenuItemResult> {
    const user = await getCurrentUser()
    if (!user) {
        return { success: false, error: 'Not authenticated' }
    }

    // Check if admin
    const profileResult = await db
        .select({ role: userTable.role })
        .from(userTable)
        .where(eq(userTable.id, user.id))
        .limit(1)

    const isAdmin = profileResult[0]?.role && ['admin', 'moderator'].includes(profileResult[0].role)

    // If not admin, check if owner
    if (!isAdmin) {
        const isOwner = await isOwnerOfCafe(cafeId)
        if (!isOwner) {
            return { success: false, error: 'Not authorized to manage this cafe\'s menu' }
        }
    }

    // Get current count for sort_order
    const countResult = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(cafeMenuItems)
        .where(eq(cafeMenuItems.cafeId, cafeId))

    const sortOrder = countResult[0]?.count || 0

    try {
        if (item.is_showcased) {
            await db
                .update(cafeMenuItems)
                .set({ isShowcased: false })
                .where(and(eq(cafeMenuItems.cafeId, cafeId), eq(cafeMenuItems.isShowcased, true)))
        }

        const [newItem] = await db.insert(cafeMenuItems).values({
            cafeId,
            category: item.category,
            name: item.name,
            description: item.description || null,
            price: item.price,
            imageUrl: item.image_url || null,
            isSignature: item.is_signature || false,
            isShowcased: item.is_showcased || false,
            isAvailable: item.is_available ?? true,
            isFood: item.is_food || false,
            isHot: item.is_hot || false,
            isCold: item.is_cold || false,
            calories: item.calories ?? null,
            isVegan: item.is_vegan || false,
            isVegetarian: item.is_vegetarian || false,
            allergens: normalizeAllergens(item.allergens),
            sizeOptions: item.size_options ?? [],
            sortOrder,
        }).returning(cafeMenuItemsColumns)

        // Recalculate price level after adding menu item
        await recalculatePriceLevel(cafeId)

        revalidatePath("/cafes/[slug]/menu", "page")
        revalidatePath("/owner/cafes/[slug]/edit", "page")

        return {
            success: true,
            item: {
                id: newItem.id,
                cafe_id: newItem.cafeId,
                name: newItem.name,
                description: newItem.description,
                category: newItem.category,
                price: newItem.price,
                image_url: newItem.imageUrl,
                is_available: newItem.isAvailable ?? true,
                is_signature: newItem.isSignature ?? false,
                is_showcased: newItem.isShowcased ?? false,
                is_food: newItem.isFood ?? false,
                is_hot: newItem.isHot ?? false,
                is_cold: newItem.isCold ?? false,
                calories: newItem.calories ?? null,
                is_vegan: newItem.isVegan ?? false,
                is_vegetarian: newItem.isVegetarian ?? false,
                allergens: newItem.allergens ?? null,
                size_options: newItem.sizeOptions ?? null,
                last_updated_by: newItem.lastUpdatedBy ?? null,
                community_submitted: newItem.communitySubmitted ?? false,
                sort_order: newItem.sortOrder ?? 0,
                created_at: newItem.createdAt?.toISOString() ?? null,
                updated_at: newItem.updatedAt?.toISOString() ?? null,
            },
            remaining_slots: Infinity,
        }
    } catch (error) {
        console.error('Error adding menu item:', error)
        return { success: false, error: 'Failed to add menu item' }
    }
}

/**
 * Update a menu item
 */
export async function updateMenuItem(
    itemId: string,
    updates: Partial<MenuItemForm>
): Promise<OwnerActionResult> {
    const user = await getCurrentUser()
    if (!user) {
        return { success: false, error: 'Not authenticated' }
    }

    // Check if admin
    const profileResult = await db
        .select({ role: userTable.role })
        .from(userTable)
        .where(eq(userTable.id, user.id))
        .limit(1)

    const isAdmin = profileResult[0]?.role && ['admin', 'moderator'].includes(profileResult[0].role)

    // Get the item to verify ownership
    const itemResult = await db
        .select({ cafeId: cafeMenuItems.cafeId })
        .from(cafeMenuItems)
        .where(eq(cafeMenuItems.id, itemId))
        .limit(1)

    const item = itemResult[0]
    if (!item) {
        return { success: false, error: 'Menu item not found' }
    }

    // If not admin, check if owner
    if (!isAdmin) {
        const isOwner = await isOwnerOfCafe(item.cafeId)
        if (!isOwner) {
            return { success: false, error: 'Not authorized to edit this menu item' }
        }
    }

    // Map snake_case to camelCase
    const drizzleUpdates: Record<string, unknown> = { updatedAt: new Date() }
    if (updates.name !== undefined) drizzleUpdates.name = updates.name
    if (updates.description !== undefined) drizzleUpdates.description = updates.description
    if (updates.category !== undefined) drizzleUpdates.category = updates.category
    if (updates.price !== undefined) drizzleUpdates.price = updates.price
    if (updates.image_url !== undefined) drizzleUpdates.imageUrl = updates.image_url
    if (updates.is_signature !== undefined) drizzleUpdates.isSignature = updates.is_signature
    if (updates.is_showcased !== undefined) drizzleUpdates.isShowcased = updates.is_showcased
    if (updates.is_available !== undefined) drizzleUpdates.isAvailable = updates.is_available
    if (updates.is_food !== undefined) drizzleUpdates.isFood = updates.is_food
    if (updates.is_hot !== undefined) drizzleUpdates.isHot = updates.is_hot
    if (updates.is_cold !== undefined) drizzleUpdates.isCold = updates.is_cold
    if (updates.calories !== undefined) drizzleUpdates.calories = updates.calories
    if (updates.is_vegan !== undefined) drizzleUpdates.isVegan = updates.is_vegan
    if (updates.is_vegetarian !== undefined) drizzleUpdates.isVegetarian = updates.is_vegetarian
    if (updates.allergens !== undefined) drizzleUpdates.allergens = normalizeAllergens(updates.allergens)
    if (updates.size_options !== undefined) drizzleUpdates.sizeOptions = updates.size_options

    try {
        if (updates.is_showcased === true) {
            await db
                .update(cafeMenuItems)
                .set({ isShowcased: false })
                .where(
                    and(
                        eq(cafeMenuItems.cafeId, item.cafeId),
                        eq(cafeMenuItems.isShowcased, true),
                        ne(cafeMenuItems.id, itemId)
                    )
                )
        }

        await db.update(cafeMenuItems)
            .set(drizzleUpdates)
            .where(eq(cafeMenuItems.id, itemId))

        // Recalculate price level after updating menu item
        await recalculatePriceLevel(item.cafeId)

        revalidatePath("/cafes/[slug]/menu", "page")
        revalidatePath("/owner/cafes/[slug]/edit", "page")
    } catch (error) {
        console.error('Error updating menu item:', error)
        return { success: false, error: 'Failed to update menu item' }
    }

    return { success: true }
}

/**
 * Delete a menu item
 */
export async function deleteMenuItem(itemId: string): Promise<OwnerActionResult> {
    const user = await getCurrentUser()
    if (!user) {
        return { success: false, error: 'Not authenticated' }
    }

    // Check if admin
    const profileResult = await db
        .select({ role: userTable.role })
        .from(userTable)
        .where(eq(userTable.id, user.id))
        .limit(1)

    const isAdmin = profileResult[0]?.role && ['admin', 'moderator'].includes(profileResult[0].role)

    // Get the item to verify ownership
    const itemResult = await db
        .select({ cafeId: cafeMenuItems.cafeId })
        .from(cafeMenuItems)
        .where(eq(cafeMenuItems.id, itemId))
        .limit(1)

    const item = itemResult[0]
    if (!item) {
        return { success: false, error: 'Menu item not found' }
    }

    // If not admin, check if owner
    if (!isAdmin) {
        const isOwner = await isOwnerOfCafe(item.cafeId)
        if (!isOwner) {
            return { success: false, error: 'Not authorized to delete this menu item' }
        }
    }

    try {
        await db.delete(cafeMenuItems)
            .where(eq(cafeMenuItems.id, itemId))

        // Recalculate price level after deleting menu item
        await recalculatePriceLevel(item.cafeId)

        revalidatePath("/cafes/[slug]/menu", "page")
        revalidatePath("/owner/cafes/[slug]/edit", "page")
    } catch (error) {
        console.error('Error deleting menu item:', error)
        return { success: false, error: 'Failed to delete menu item' }
    }

    return { success: true }
}

// ============================================
// Public Functions (for display)
// ============================================

/**
 * Get owner response for a review (public, for display on cafe page)
 */
export async function getOwnerResponseForReview(
    reviewId: string
): Promise<OwnerReviewResponse | null> {
    const result = await db
        .select({
            id: ownerReviewResponses.id,
            reviewId: ownerReviewResponses.reviewId,
            ownerId: ownerReviewResponses.ownerId,
            response: ownerReviewResponses.response,
            createdAt: ownerReviewResponses.createdAt,
            updatedAt: ownerReviewResponses.updatedAt,
            ownerUsername: userTable.username,
            ownerDisplayName: userTable.name,
            ownerAvatarUrl: userTable.image,
        })
        .from(ownerReviewResponses)
        .leftJoin(userTable, eq(ownerReviewResponses.ownerId, userTable.id))
        .where(eq(ownerReviewResponses.reviewId, reviewId))
        .limit(1)

    const row = result[0]
    if (!row) return null

    return {
        id: row.id,
        review_id: row.reviewId,
        owner_id: row.ownerId,
        response: row.response,
        created_at: row.createdAt?.toISOString() ?? null,
        updated_at: row.updatedAt?.toISOString() ?? null,
        owner: row.ownerDisplayName ? {
            id: row.ownerId,
            username: row.ownerUsername!,
            display_name: row.ownerDisplayName,
            avatar_url: row.ownerAvatarUrl,
        } : undefined,
    } as OwnerReviewResponse
}

/**
 * Get all owner responses for a cafe's reviews (for bulk display)
 */
export async function getOwnerResponsesForCafe(
    cafeId: string
): Promise<Map<string, OwnerReviewResponse>> {
    const reviewsResult = await db
        .select({ id: reviews.id })
        .from(reviews)
        .where(eq(reviews.cafeId, cafeId))

    if (!reviewsResult.length) return new Map()

    const reviewIds = reviewsResult.map(r => r.id)

    const responsesResult = await db
        .select({
            id: ownerReviewResponses.id,
            reviewId: ownerReviewResponses.reviewId,
            ownerId: ownerReviewResponses.ownerId,
            response: ownerReviewResponses.response,
            createdAt: ownerReviewResponses.createdAt,
            updatedAt: ownerReviewResponses.updatedAt,
            ownerUsername: userTable.username,
            ownerDisplayName: userTable.name,
            ownerAvatarUrl: userTable.image,
        })
        .from(ownerReviewResponses)
        .leftJoin(userTable, eq(ownerReviewResponses.ownerId, userTable.id))
        .where(inArray(ownerReviewResponses.reviewId, reviewIds))

    return new Map(
        responsesResult.map(r => [r.reviewId, {
            id: r.id,
            review_id: r.reviewId,
            owner_id: r.ownerId,
            response: r.response,
            created_at: r.createdAt?.toISOString() ?? null,
            updated_at: r.updatedAt?.toISOString() ?? null,
            owner: r.ownerDisplayName ? {
                id: r.ownerId,
                username: r.ownerUsername!,
                display_name: r.ownerDisplayName,
                avatar_url: r.ownerAvatarUrl,
            } : undefined,
        } as OwnerReviewResponse])
    )
}

// ============================================
// Badge Stamp Management
// ============================================

/**
 * Set the badge stamp URL for a cafe (owner only)
 */
export async function setCafeBadgeStamp(
    cafeId: string,
    imageUrl: string
): Promise<OwnerActionResult> {
    const isOwner = await isOwnerOfCafe(cafeId)
    if (!isOwner) {
        return { success: false, error: 'Not authorized to manage this cafe' }
    }

    try {
        await db.update(cafes)
            .set({
                badgeStampUrl: imageUrl,
                updatedAt: new Date(),
            })
            .where(eq(cafes.id, cafeId))

        // Real routes only: the public cafe page is /cafes/[slug] (plural) and
        // the owner editor is /owner/cafes/[slug]/edit. The previous targets
        // did not exist, so the stamp change stayed stale in the cache.
        revalidatePath('/cafes/[slug]', 'page')
        revalidatePath('/owner/cafes/[slug]/edit', 'page')
        revalidatePath('/owner/cafes')
        revalidatePath('/owner', 'page')
    } catch (error) {
        console.error('Error setting badge stamp:', error)
        return { success: false, error: 'Failed to set badge stamp' }
    }

    return { success: true }
}

/**
 * Remove the badge stamp URL from a cafe (owner only)
 */
export async function removeCafeBadgeStamp(
    cafeId: string
): Promise<OwnerActionResult> {
    const isOwner = await isOwnerOfCafe(cafeId)
    if (!isOwner) {
        return { success: false, error: 'Not authorized to manage this cafe' }
    }

    try {
        await db.update(cafes)
            .set({
                badgeStampUrl: null,
                updatedAt: new Date(),
            })
            .where(eq(cafes.id, cafeId))

        // Real routes only: the public cafe page is /cafes/[slug] (plural) and
        // the owner editor is /owner/cafes/[slug]/edit. The previous targets
        // did not exist, so the stamp change stayed stale in the cache.
        revalidatePath('/cafes/[slug]', 'page')
        revalidatePath('/owner/cafes/[slug]/edit', 'page')
        revalidatePath('/owner/cafes')
        revalidatePath('/owner', 'page')
    } catch (error) {
        console.error('Error removing badge stamp:', error)
        return { success: false, error: 'Failed to remove badge stamp' }
    }

    return { success: true }
}
