import { and, count, desc, eq, inArray, sql } from "drizzle-orm"
import { STORAGE_BUCKETS, type StorageBucket } from "@/utils/storage/types"
import {
    badgeDefinitions,
    cafeVisits,
    cafes,
    mediaUploads,
    reviewIdempotencyKeys,
    reviewInteractions,
    reviews,
    user,
    userBadges,
} from "@/db/schema"
import { ApiError } from "../contract/errors"
import { getDatabase } from "../db"
import { failValidation } from "../query"
import { publicCafeConditions } from "../tools/filters"
import { isActiveSupporterRow } from "../supporters"
import { earnedBadgeNames } from "../manage/badge-rules"
import {
    expireUserWidgetSnapshots,
    refreshUserWidgetSnapshots,
} from "../widgets/refresh"

export const REPORT_THRESHOLD = 3
export const MAX_REVIEW_IMAGES = 12
export const MAX_REVIEW_COMMENT_LENGTH = 10_000

const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type DbClient = ReturnType<typeof getDatabase>
type TxClient = Parameters<Parameters<DbClient["transaction"]>[0]>[0]

export interface ReviewRow {
    id: string
    cafeId: string
    userId: string
    rating: number
    comment: string
    images: string[] | null
    status: string | null
    isEdited: boolean | null
    isVerifiedVisit: boolean | null
    isPinnedByOwner: boolean | null
    pinnedAt: Date | string | null
    likesCount: number | null
    createdAt: Date | string | null
    updatedAt: Date | string | null
}

const reviewColumns = {
    id: reviews.id,
    cafeId: reviews.cafeId,
    userId: reviews.userId,
    rating: reviews.rating,
    comment: reviews.comment,
    images: reviews.images,
    status: reviews.status,
    isEdited: reviews.isEdited,
    isVerifiedVisit: reviews.isVerifiedVisit,
    isPinnedByOwner: reviews.isPinnedByOwner,
    pinnedAt: reviews.pinnedAt,
    likesCount: reviews.likesCount,
    createdAt: reviews.createdAt,
    updatedAt: reviews.updatedAt,
}

export interface ReviewView {
    id: string
    cafe_id: string
    user_id: string
    rating: number
    comment: string
    images: string[] | null
    status: string
    is_edited: boolean
    is_verified_visit: boolean
    is_pinned_by_owner: boolean
    pinned_at: string | null
    likes_count: number
    created_at: string | null
    updated_at: string | null
}

function iso(value: Date | string | null | undefined): string | null {
    if (value === null || value === undefined) return null
    if (value instanceof Date) return value.toISOString()
    const parsed = new Date(value)
    return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString()
}

export function reviewView(row: ReviewRow): ReviewView {
    return {
        id: row.id,
        cafe_id: row.cafeId,
        user_id: row.userId,
        rating: row.rating,
        comment: row.comment,
        images: row.images ?? null,
        status: row.status ?? "published",
        is_edited: row.isEdited ?? false,
        is_verified_visit: row.isVerifiedVisit ?? false,
        is_pinned_by_owner: row.isPinnedByOwner ?? false,
        pinned_at: iso(row.pinnedAt),
        likes_count: row.likesCount ?? 0,
        created_at: iso(row.createdAt),
        updated_at: iso(row.updatedAt),
    }
}

export interface CreateReviewResponse extends ReviewView {
    success: true
    review: ReviewView
    data: ReviewView
    awarded_badges: string[]
    awardedBadges: string[]
}

export interface UpdateReviewResponse extends ReviewView {
    success: true
    review: ReviewView
    data: ReviewView
}

export interface AuthoredReviewView extends ReviewView {
    author: RecentReviewItem["author"]
}

export interface MineReviewResponse extends AuthoredReviewView {
    success: true
    review: AuthoredReviewView
    data: AuthoredReviewView
}

export interface DeleteReviewResponse {
    success: true
    deleted: true
    id: string
}

export interface ToggleReviewLikeResponse {
    success: true
    liked: boolean
    likes_count: number
    likesCount: number
    review_id: string
}

export interface ReportReviewResponse {
    success: true
    reported: true
    report_count: number
    flagged: boolean
    review_id: string
    status: string
}

export interface RecentReviewItem {
    id: string
    rating: number
    comment: string
    created_at: string | null
    author: {
        display_name: string
        username: string
        avatar_url: string | null
        is_supporter: boolean
    }
    cafe: {
        name: string
        slug: string
        thumbnail: string | null
    }
}

export interface ReviewStorage {
    delete?(
        bucket: StorageBucket,
        paths: string[],
    ): Promise<{ success: boolean; deleted?: number; error?: string }>
    extractPathFromUrl?(url: string, bucket: StorageBucket): string | null
}

export interface CreateReviewInput {
    userId: string
    cafeSlug: string
    body: unknown
    idempotencyKey: string | null
}

export interface UpdateReviewInput {
    userId: string
    reviewId: string
    body: unknown
}

export interface DeleteReviewInput {
    userId: string
    reviewId: string
    storage?: ReviewStorage
}

export interface ToggleReviewLikeInput {
    userId: string
    reviewId: string
}

export interface ReportReviewInput {
    userId: string
    reviewId: string
}

export interface RecentReviewsInput {
    limit?: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value)
}

function pick(record: Record<string, unknown>, keys: string[]): {
    key: string
    value: unknown
} | null {
    for (const key of keys) {
        if (record[key] !== undefined) return { key, value: record[key] }
    }
    return null
}

function normalizeIdempotencyKey(key: string | null): string | null {
    if (key === null) return null
    const trimmed = key.trim()
    if (trimmed.length === 0 || trimmed.length > 255) {
        failValidation(
            "idempotency-key",
            "Idempotency key must be between 1 and 255 characters",
        )
    }
    return trimmed
}

function parseRating(value: unknown, field = "rating"): number {
    if (
        typeof value !== "number" ||
        !Number.isInteger(value) ||
        value < 1 ||
        value > 5
    ) {
        failValidation(field, "Rating must be an integer between 1 and 5.")
    }
    return value
}

function parseComment(value: unknown): string {
    if (typeof value !== "string") {
        failValidation("comment", "Comment must be a string.")
    }
    if (value.length > MAX_REVIEW_COMMENT_LENGTH) {
        failValidation(
            "comment",
            `Comment must be at most ${MAX_REVIEW_COMMENT_LENGTH} characters.`,
        )
    }
    return value
}

interface ParsedImages {
    provided: boolean
    urls: string[]
    uploadIds: string[]
}

function readStringList(
    value: unknown,
    field: string,
    maxItems = MAX_REVIEW_IMAGES,
): string[] {
    if (value === null) return []
    const list = Array.isArray(value) ? value : [value]
    if (list.length > maxItems) {
        failValidation(field, `At most ${maxItems} images are allowed.`)
    }
    return list.map((entry, index) => {
        if (typeof entry !== "string") {
            failValidation(`${field}.${index}`, "Images must be strings.")
        }
        const trimmed = entry.trim()
        if (trimmed.length === 0) {
            failValidation(`${field}.${index}`, "Images must not be empty.")
        }
        if (trimmed.length > 2048) {
            failValidation(
                `${field}.${index}`,
                "Image references must be at most 2048 characters.",
            )
        }
        return trimmed
    })
}

function parseImages(record: Record<string, unknown>): ParsedImages {
    const uploadIdsField = pick(record, [
        "image_upload_ids",
        "imageUploadIds",
        "image_upload_id",
        "imageUploadId",
        "photo_upload_ids",
    ])
    const urlsField = pick(record, [
        "images",
        "image_urls",
        "imageUrls",
        "photos",
        "photo_urls",
        "photoUrls",
    ])
    if (!uploadIdsField && !urlsField) {
        return { provided: false, urls: [], uploadIds: [] }
    }
    return {
        provided: true,
        uploadIds: uploadIdsField
            ? readStringList(uploadIdsField.value, uploadIdsField.key)
            : [],
        urls: urlsField
            ? readStringList(urlsField.value, urlsField.key)
            : [],
    }
}

async function resolveImageUploads(
    tx: TxClient,
    userId: string,
    uploadIds: readonly string[],
): Promise<string[]> {
    const urls: string[] = []
    for (const [index, rawId] of uploadIds.entries()) {
        if (!UUID_RE.test(rawId)) {
            failValidation(
                `image_upload_ids.${index}`,
                "Image upload ids must be UUIDs.",
            )
        }
        const [row] = await tx
            .select({
                id: mediaUploads.id,
                userId: mediaUploads.userId,
                purpose: mediaUploads.purpose,
                bucket: mediaUploads.bucket,
                status: mediaUploads.status,
                publicUrl: mediaUploads.publicUrl,
            })
            .from(mediaUploads)
            .where(eq(mediaUploads.id, rawId))
            .limit(1)
        if (
            !row ||
            row.userId !== userId ||
            row.status !== "ready" ||
            row.purpose !== "review_photo" ||
            row.bucket !== STORAGE_BUCKETS.REVIEWS ||
            !row.publicUrl
        ) {
            failValidation(
                `image_upload_ids.${index}`,
                "Images must be completed review photos belonging to the caller.",
            )
        }
        urls.push(row.publicUrl)
    }
    return urls
}

async function resolveImages(
    tx: TxClient,
    userId: string,
    parsed: ParsedImages,
): Promise<string[]> {
    const uploaded = await resolveImageUploads(tx, userId, parsed.uploadIds)
    return [...uploaded, ...parsed.urls].slice(0, MAX_REVIEW_IMAGES)
}

function parseCreateBody(body: unknown): {
    rating: number
    comment: string
    images: ParsedImages
} {
    if (!isRecord(body)) {
        failValidation("body", "A JSON object body is required.")
    }
    const ratingField = pick(body, ["rating"])
    if (!ratingField) failValidation("rating", "Rating is required.")
    const rating = parseRating(ratingField.value)
    const commentField = pick(body, ["comment"])
    const comment =
        commentField === null ? "" : parseComment(commentField.value)
    return { rating, comment, images: parseImages(body) }
}

function parseUpdateBody(body: unknown): {
    rating: number | undefined
    comment: string | undefined
    images: ParsedImages
} {
    if (!isRecord(body)) {
        failValidation("body", "A JSON object body is required.")
    }
    const ratingField = pick(body, ["rating"])
    const commentField = pick(body, ["comment"])
    return {
        rating: ratingField ? parseRating(ratingField.value) : undefined,
        comment: commentField ? parseComment(commentField.value) : undefined,
        images: parseImages(body),
    }
}

function parseStoredResponse<T>(value: unknown): T {
    if (typeof value === "string") return JSON.parse(value) as T
    return value as T
}

function resolveReviewId(reviewId: string): string {
    if (!UUID_RE.test(reviewId)) throw new ApiError("not_found")
    return reviewId
}

async function resolvePublicCafeBySlug(
    executor: DbClient | TxClient,
    slug: string,
): Promise<{ id: string; slug: string }> {
    const [cafe] = await executor
        .select({ id: cafes.id, slug: cafes.slug })
        .from(cafes)
        .where(
            and(
                eq(cafes.slug, slug),
                ...publicCafeConditions(),
            ),
        )
        .limit(1)
    if (!cafe) throw new ApiError("not_found")
    return cafe
}

async function addPassportVisited(
    tx: TxClient,
    userId: string,
    cafeId: string,
): Promise<void> {
    const [row] = await tx
        .select({ passport: user.passport })
        .from(user)
        .where(eq(user.id, userId))
        .limit(1)
        .for("update")
    if (!row) throw new ApiError("unauthenticated")

    const existing = isRecord(row.passport)
        ? (row.passport as Record<string, unknown>)
        : { visited_ids: [], wishlist_ids: [], favorite_ids: [] }
    const visitedIds = Array.isArray(existing.visited_ids)
        ? existing.visited_ids.filter(
              (entry): entry is string => typeof entry === "string",
          )
        : []
    if (visitedIds.includes(cafeId)) return
    await tx
        .update(user)
        .set({
            passport: {
                ...existing,
                visited_ids: [...visitedIds, cafeId],
            },
        })
        .where(eq(user.id, userId))
}

async function awardReviewBadges(
    tx: TxClient,
    userId: string,
): Promise<string[]> {
    const [reviewRow] = await tx
        .select({ value: count() })
        .from(reviews)
        .where(
            and(eq(reviews.userId, userId), eq(reviews.status, "published")),
        )

    const visitRegions = await tx
        .selectDistinct({ region: cafes.region })
        .from(cafeVisits)
        .innerJoin(cafes, eq(cafeVisits.cafeId, cafes.id))
        .where(eq(cafeVisits.userId, userId))
    const reviewRegions = await tx
        .selectDistinct({ region: cafes.region })
        .from(reviews)
        .innerJoin(cafes, eq(reviews.cafeId, cafes.id))
        .where(
            and(eq(reviews.userId, userId), eq(reviews.status, "published")),
        )

    const [userRow] = await tx
        .select({ passport: user.passport })
        .from(user)
        .where(eq(user.id, userId))
        .limit(1)
    const passport = isRecord(userRow?.passport) ? userRow.passport : null
    const visitedIds = Array.isArray(passport?.visited_ids)
        ? passport.visited_ids.filter(
              (value): value is string =>
                  typeof value === "string" && UUID_RE.test(value),
          )
        : []
    let passportRegions: Array<{ region: string }> = []
    if (visitedIds.length > 0) {
        passportRegions = await tx
            .selectDistinct({ region: cafes.region })
            .from(cafes)
            .where(inArray(cafes.id, visitedIds))
    }

    const earned = earnedBadgeNames({
        scoutCount: 0,
        reviewCount: Number(reviewRow?.value ?? 0),
        isSupporter: false,
        maxVisitsAtOneCafe: 0,
        visitedRegions: [
            ...visitRegions.map((row) => row.region),
            ...reviewRegions.map((row) => row.region),
            ...passportRegions.map((row) => row.region),
        ],
    })

    const awarded: string[] = []
    for (const name of earned) {
        const [definition] = await tx
            .select({ id: badgeDefinitions.id })
            .from(badgeDefinitions)
            .where(eq(badgeDefinitions.name, name))
            .limit(1)
        if (!definition) continue
        const inserted = await tx
            .insert(userBadges)
            .values({
                userId,
                badgeId: definition.id,
                awardedAt: new Date(),
            })
            .onConflictDoNothing({
                target: [userBadges.userId, userBadges.badgeId],
            })
            .returning({ id: userBadges.id })
        if (inserted.length > 0) awarded.push(name)
    }
    return awarded
}

function buildCreateResponse(
    view: ReviewView,
    awarded: readonly string[],
): CreateReviewResponse {
    return {
        success: true,
        ...view,
        review: view,
        data: view,
        awarded_badges: [...awarded],
        awardedBadges: [...awarded],
    }
}

export async function createReview(input: CreateReviewInput): Promise<{
    status: number
    body: CreateReviewResponse
    replayed: boolean
}> {
    const parsed = parseCreateBody(input.body)
    const idempotencyKey = normalizeIdempotencyKey(input.idempotencyKey)
    const operation = `create_review:${input.cafeSlug}`
    const db = getDatabase()

    const outcome = await db.transaction(async (tx) => {
        if (idempotencyKey) {
            await tx.execute(
                sql`SELECT pg_advisory_xact_lock(hashtextextended(${`reviews:create:${input.userId}:${operation}:${idempotencyKey}`}, 0))`,
            )
            const [existing] = await tx
                .select({
                    responseStatus: reviewIdempotencyKeys.responseStatus,
                    responseBody: reviewIdempotencyKeys.responseBody,
                })
                .from(reviewIdempotencyKeys)
                .where(
                    and(
                        eq(reviewIdempotencyKeys.userId, input.userId),
                        eq(reviewIdempotencyKeys.operation, operation),
                        eq(reviewIdempotencyKeys.idempotencyKey, idempotencyKey),
                    ),
                )
                .limit(1)
            if (existing) {
                return {
                    status: existing.responseStatus,
                    body: parseStoredResponse<CreateReviewResponse>(
                        existing.responseBody,
                    ),
                    replayed: true,
                }
            }
        }

        await tx.execute(
            sql`SELECT pg_advisory_xact_lock(hashtextextended(${`reviews:create:${input.userId}:${operation}`}, 0))`,
        )

        const cafe = await resolvePublicCafeBySlug(tx, input.cafeSlug)
        const [existingReview] = await tx
            .select({ id: reviews.id })
            .from(reviews)
            .where(
                and(
                    eq(reviews.cafeId, cafe.id),
                    eq(reviews.userId, input.userId),
                ),
            )
            .limit(1)
        if (existingReview) {
            throw new ApiError("conflict", {
                message: "You have already reviewed this cafe",
            })
        }

        const images = await resolveImages(tx, input.userId, parsed.images)
        const [inserted] = await tx
            .insert(reviews)
            .values({
                cafeId: cafe.id,
                userId: input.userId,
                rating: parsed.rating,
                comment: parsed.comment,
                images: images.length > 0 ? images : null,
                status: "published",
            })
            .returning(reviewColumns)
        if (!inserted) throw new ApiError("internal_error")

        await addPassportVisited(tx, input.userId, cafe.id)
        const awarded = await awardReviewBadges(tx, input.userId)
        const view = reviewView(inserted as ReviewRow)
        const body = buildCreateResponse(view, awarded)

        if (idempotencyKey) {
            await tx.insert(reviewIdempotencyKeys).values({
                userId: input.userId,
                operation,
                idempotencyKey,
                responseStatus: 201,
                responseBody: body,
            })
        }

        return { status: 201, body, replayed: false }
    })

    if (!outcome.replayed) {
        try {
            const { updateUserActivityStats } = await import(
                "../manage/users-repository"
            )
            await updateUserActivityStats(input.userId)
        } catch (error) {
            console.error("[api] review activity stats update failed", error)
        }
        try {
            await refreshUserWidgetSnapshots({
                userId: input.userId,
                kinds: ["journey", "home", "activity"],
            })
        } catch (error) {
            console.error("[api] widget snapshot refresh failed", error)
        }
    }

    return outcome
}

export async function getUserReviewForCafe(
    userId: string,
    cafeSlug: string,
): Promise<MineReviewResponse> {
    const db = getDatabase()
    const cafe = await resolvePublicCafeBySlug(db, cafeSlug)
    const [row] = await db
        .select({
            ...reviewColumns,
            authorDisplayName: user.name,
            authorUsername: user.username,
            authorAvatarUrl: user.image,
            authorIsSupporter: user.isSupporter,
            authorSupporterExpiresAt: user.supporterExpiresAt,
        })
        .from(reviews)
        .innerJoin(user, eq(reviews.userId, user.id))
        .where(
            and(
                eq(reviews.cafeId, cafe.id),
                eq(reviews.userId, userId),
            ),
        )
        .limit(1)
    if (!row) throw new ApiError("not_found")
    const view = {
        ...reviewView(row as ReviewRow),
        author: {
            display_name: row.authorDisplayName ?? "",
            username: row.authorUsername ?? "",
            avatar_url: row.authorAvatarUrl ?? null,
            is_supporter: isActiveSupporterRow(
                row,
                new Date(),
                "author",
            ),
        },
    }
    return { success: true, ...view, review: view, data: view }
}

export async function updateReview(
    input: UpdateReviewInput,
): Promise<UpdateReviewResponse> {
    const reviewId = resolveReviewId(input.reviewId)
    const parsed = parseUpdateBody(input.body)
    const db = getDatabase()

    const updated = await db.transaction(async (tx) => {
        const [existing] = await tx
            .select(reviewColumns)
            .from(reviews)
            .where(eq(reviews.id, reviewId))
            .limit(1)
            .for("update")
        if (!existing) throw new ApiError("not_found")
        if (existing.userId !== input.userId) {
            throw new ApiError("forbidden", {
                message: "You can only edit your own review.",
            })
        }

        let images: string[] | null = existing.images ?? null
        if (parsed.images.provided) {
            const resolved = await resolveImages(
                tx,
                input.userId,
                parsed.images,
            )
            images = resolved.length > 0 ? resolved : null
        }

        const [row] = await tx
            .update(reviews)
            .set({
                rating: parsed.rating ?? existing.rating,
                comment: parsed.comment ?? existing.comment,
                images,
                isEdited: true,
                updatedAt: new Date(),
            })
            .where(
                and(
                    eq(reviews.id, reviewId),
                    eq(reviews.userId, input.userId),
                ),
            )
            .returning(reviewColumns)
        if (!row) throw new ApiError("not_found")
        return reviewView(row as ReviewRow)
    })

    try {
        await refreshUserWidgetSnapshots({
            userId: input.userId,
            kinds: ["journey", "home", "activity"],
        })
    } catch (error) {
        console.error("[api] widget snapshot refresh failed", error)
    }

    return { success: true, ...updated, review: updated, data: updated }
}

function extractPath(
    storage: ReviewStorage | undefined,
    url: string,
    bucket: StorageBucket,
): string | null {
    if (storage?.extractPathFromUrl) {
        const extracted = storage.extractPathFromUrl(url, bucket)
        if (extracted) return extracted
    }
    if (!url.includes("://")) return url.split("?")[0] || null
    try {
        const parsed = new URL(url)
        const marker = `/${bucket}/`
        const index = parsed.pathname.indexOf(marker)
        if (index < 0) return null
        return decodeURIComponent(parsed.pathname.slice(index + marker.length)) || null
    } catch {
        return null
    }
}

async function deleteReviewImages(
    storage: ReviewStorage | undefined,
    images: readonly string[] | null,
): Promise<void> {
    if (!images || images.length === 0) return
    let target = storage
    if (!target) {
        if (process.env.NODE_ENV !== "production") return
        try {
            const { getDefaultMediaStorage } = await import("../media/storage")
            target = (await getDefaultMediaStorage()) as ReviewStorage
        } catch (error) {
            console.error("[api] review image storage unavailable", error)
            return
        }
    }
    if (typeof target.delete !== "function") return
    const bucket = STORAGE_BUCKETS.REVIEWS
    const paths = Array.from(
        new Set(
            images
                .map((url) => extractPath(target, url, bucket))
                .filter((path): path is string => Boolean(path)),
        ),
    )
    if (paths.length === 0) return
    try {
        const result = await target.delete(bucket, paths)
        if (!result.success) {
            console.error("[api] review image delete failed", result.error)
        }
    } catch (error) {
        console.error("[api] review image delete failed", error)
    }
}

export async function deleteReview(
    input: DeleteReviewInput,
): Promise<DeleteReviewResponse> {
    const reviewId = resolveReviewId(input.reviewId)
    const db = getDatabase()

    const images = await db.transaction(async (tx) => {
        const [existing] = await tx
            .select({ id: reviews.id, userId: reviews.userId, images: reviews.images })
            .from(reviews)
            .where(eq(reviews.id, reviewId))
            .limit(1)
            .for("update")
        if (!existing) throw new ApiError("not_found")
        if (existing.userId !== input.userId) {
            throw new ApiError("forbidden", {
                message: "You can only delete your own review.",
            })
        }
        await tx.delete(reviews).where(eq(reviews.id, reviewId))
        return existing.images ?? null
    })

    try {
        await refreshUserWidgetSnapshots({
            userId: input.userId,
            kinds: ["journey", "home", "activity"],
        })
    } catch (error) {
        console.error("[api] widget snapshot refresh failed", error)
    }

    await deleteReviewImages(input.storage, images)
    return { success: true, deleted: true, id: reviewId }
}

export async function toggleReviewLike(
    input: ToggleReviewLikeInput,
): Promise<ToggleReviewLikeResponse> {
    const reviewId = resolveReviewId(input.reviewId)
    const db = getDatabase()

    return db.transaction(async (tx) => {
        const [review] = await tx
            .select({ id: reviews.id })
            .from(reviews)
            .where(eq(reviews.id, reviewId))
            .limit(1)
            .for("update")
        if (!review) throw new ApiError("not_found")

        const [existing] = await tx
            .select({ id: reviewInteractions.id })
            .from(reviewInteractions)
            .where(
                and(
                    eq(reviewInteractions.reviewId, reviewId),
                    eq(reviewInteractions.userId, input.userId),
                    eq(reviewInteractions.interactionType, "like"),
                ),
            )
            .limit(1)

        let liked: boolean
        if (existing) {
            await tx
                .delete(reviewInteractions)
                .where(
                    and(
                        eq(reviewInteractions.reviewId, reviewId),
                        eq(reviewInteractions.userId, input.userId),
                        eq(reviewInteractions.interactionType, "like"),
                    ),
                )
            liked = false
        } else {
            await tx.insert(reviewInteractions).values({
                reviewId,
                userId: input.userId,
                interactionType: "like",
            })
            liked = true
        }

        // reviews.likes_count is trigger-owned; read it rather than writing it.
        const [counter] = await tx
            .select({ likesCount: reviews.likesCount })
            .from(reviews)
            .where(eq(reviews.id, reviewId))
            .limit(1)
        const likesCount = Number(counter?.likesCount ?? 0)
        return {
            success: true as const,
            liked,
            likes_count: likesCount,
            likesCount,
            review_id: reviewId,
        }
    })
}

async function notifyReviewReport(input: {
    reviewId: string
    cafeName: string | null
    cafeSlug: string | null
    reportCount: number
    reporterName: string | null
}): Promise<void> {
    if (process.env.NODE_ENV !== "production") return
    const webhookUrl = process.env.DISCORD_WEBHOOK_URL
    if (!webhookUrl || !input.cafeName || !input.cafeSlug) return
    try {
        await fetch(webhookUrl, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                embeds: [
                    {
                        title: "Review Reported",
                        description: "A review has been flagged for moderation.",
                        color: 0xef4444,
                        fields: [
                            { name: "Cafe", value: input.cafeName, inline: true },
                            {
                                name: "Total Reports",
                                value: String(input.reportCount),
                                inline: true,
                            },
                            {
                                name: "Reported By",
                                value: input.reporterName || "Anonymous User",
                                inline: true,
                            },
                        ],
                        timestamp: new Date().toISOString(),
                    },
                ],
            }),
        })
    } catch (error) {
        console.error("[api] review report notification failed", error)
    }
}

export async function reportReview(
    input: ReportReviewInput,
): Promise<ReportReviewResponse> {
    const reviewId = resolveReviewId(input.reviewId)
    const db = getDatabase()

    const result = await db.transaction(async (tx) => {
        const [review] = await tx
            .select({
                id: reviews.id,
                userId: reviews.userId,
                status: reviews.status,
                cafeName: cafes.name,
                cafeSlug: cafes.slug,
            })
            .from(reviews)
            .leftJoin(cafes, eq(reviews.cafeId, cafes.id))
            .where(eq(reviews.id, reviewId))
            .limit(1)
            .for("update", { of: reviews })
        if (!review) throw new ApiError("not_found")
        if (review.userId === input.userId) {
            throw new ApiError("forbidden", {
                message: "You cannot report your own review.",
            })
        }

        const [existing] = await tx
            .select({ id: reviewInteractions.id })
            .from(reviewInteractions)
            .where(
                and(
                    eq(reviewInteractions.reviewId, reviewId),
                    eq(reviewInteractions.userId, input.userId),
                    eq(reviewInteractions.interactionType, "report"),
                ),
            )
            .limit(1)
        if (existing) {
            failValidation("report", "You have already reported this review.")
        }

        await tx.insert(reviewInteractions).values({
            reviewId,
            userId: input.userId,
            interactionType: "report",
        })
        const [countRow] = await tx
            .select({ value: count() })
            .from(reviewInteractions)
            .where(
                and(
                    eq(reviewInteractions.reviewId, reviewId),
                    eq(reviewInteractions.interactionType, "report"),
                ),
            )
        const reportCount = Number(countRow?.value ?? 0)
        let status = review.status ?? "published"
        let flagged = false
        let autoFlaggedAuthorId: string | null = null
        if (reportCount >= REPORT_THRESHOLD && status === "published") {
            await tx
                .update(reviews)
                .set({ status: "flagged", updatedAt: new Date() })
                .where(eq(reviews.id, reviewId))
            status = "flagged"
            flagged = true
            autoFlaggedAuthorId = review.userId
        } else if (status === "flagged") {
            flagged = true
        }

        const [reporter] = await tx
            .select({ name: user.name, username: user.username })
            .from(user)
            .where(eq(user.id, input.userId))
            .limit(1)

        return {
            reportCount,
            status,
            flagged,
            autoFlaggedAuthorId,
            cafeName: review.cafeName ?? null,
            cafeSlug: review.cafeSlug ?? null,
            reporterName: reporter?.name || reporter?.username || null,
        }
    })

    if (result.autoFlaggedAuthorId) {
        await expireUserWidgetSnapshots({
            userIds: [result.autoFlaggedAuthorId],
            kinds: ["journey"],
        })
    }

    await notifyReviewReport({
        reviewId,
        cafeName: result.cafeName,
        cafeSlug: result.cafeSlug,
        reportCount: result.reportCount,
        reporterName: result.reporterName,
    })

    return {
        success: true,
        reported: true,
        report_count: result.reportCount,
        flagged: result.flagged,
        review_id: reviewId,
        status: result.status,
    }
}

export async function getRecentReviews(
    input: RecentReviewsInput = {},
): Promise<RecentReviewItem[]> {
    const limit = input.limit ?? 6
    const db = getDatabase()
    const now = new Date()
    const rows = await db
        .select({
            id: reviews.id,
            rating: reviews.rating,
            comment: reviews.comment,
            createdAt: reviews.createdAt,
            authorDisplayName: user.name,
            authorUsername: user.username,
            authorAvatarUrl: user.image,
            authorIsSupporter: user.isSupporter,
            authorSupporterExpiresAt: user.supporterExpiresAt,
            cafeName: cafes.name,
            cafeSlug: cafes.slug,
            cafeThumbnail: cafes.thumbnail,
        })
        .from(reviews)
        .innerJoin(user, eq(reviews.userId, user.id))
        .innerJoin(cafes, eq(reviews.cafeId, cafes.id))
        .where(
            and(
                eq(reviews.status, "published"),
                ...publicCafeConditions({ includeDrafts: true }),
            ),
        )
        .orderBy(desc(reviews.createdAt), desc(reviews.id))
        .limit(limit)

    return rows.map((row) => ({
        id: row.id,
        rating: row.rating,
        comment: row.comment,
        created_at: iso(row.createdAt),
        author: {
            display_name: row.authorDisplayName ?? "",
            username: row.authorUsername ?? "",
            avatar_url: row.authorAvatarUrl ?? null,
            is_supporter: isActiveSupporterRow(row, now, "author"),
        },
        cafe: {
            name: row.cafeName,
            slug: row.cafeSlug,
            thumbnail: row.cafeThumbnail ?? null,
        },
    }))
}
