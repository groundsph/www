import { asc, db, eq } from "@/db"
import {
    avatarDeletionQueue,
    badgeDefinitions,
    blogPosts,
    cafeClaims,
    cafeCrawls,
    cafeMenuItems,
    cafes,
    collections,
    discountCampaigns,
    events,
    inventoryRestockHistory,
    mallCafeVerifications,
    mediaUploads,
    ownerVerificationRequests,
    reviews,
    user as userTable,
} from "@/db/schema"
import { ApiError } from "../../contract/errors"
import type { Viewer } from "../../identity/types"
import {
    STORAGE_BUCKETS,
    type StorageBucket,
    type StorageProvider,
} from "@/utils/storage/types"
import { stableEntityId, writeAudit } from "./audit"

export type HousekeepingStorage = Pick<
    StorageProvider,
    "list" | "delete" | "getPublicUrl"
> &
    Partial<Pick<StorageProvider, "extractPathFromUrl">>

const CAFE_PLACEHOLDER_URL = "https://cdn.grounds.ph/cafes/placeholder.jpg"

export interface CleanupStats {
    cafes: number
    reviews: number
    avatars: number
    blogs: number
    events: number
    menuPhotos: number
    badges: number
    ownershipProofs: number
    collections: number
    crawls: number
}

export interface CleanupResult {
    success: true
    deleted: CleanupStats
}

function createEmptyStats(): CleanupStats {
    return {
        cafes: 0,
        reviews: 0,
        avatars: 0,
        blogs: 0,
        events: 0,
        menuPhotos: 0,
        badges: 0,
        ownershipProofs: 0,
        collections: 0,
        crawls: 0,
    }
}

function normalizeReference(raw: string): string {
    return raw.trim().split("?")[0]
}

interface ReferenceSets {
    urls: Set<string>
    paths: Map<StorageBucket, Set<string>>
}

function createReferenceSets(): ReferenceSets {
    return {
        urls: new Set<string>(),
        paths: new Map<StorageBucket, Set<string>>(),
    }
}

function pathForBucket(raw: string, bucket: StorageBucket): string | null {
    const normalized = normalizeReference(raw)
    if (!normalized) return null
    if (!/^https?:\/\//i.test(normalized)) return normalized
    const marker = `/${bucket}/`
    const index = normalized.indexOf(marker)
    if (index === -1) return null
    const path = normalized.slice(index + marker.length)
    return path || null
}

function addReference(
    refs: ReferenceSets,
    bucket: StorageBucket,
    raw: string | null | undefined,
): void {
    if (typeof raw !== "string") return
    const normalized = normalizeReference(raw)
    if (!normalized) return
    refs.urls.add(normalized)
    const path = pathForBucket(normalized, bucket)
    if (!path) return
    if (!refs.paths.has(bucket)) refs.paths.set(bucket, new Set())
    refs.paths.get(bucket)!.add(path)
}

function addReferences(
    refs: ReferenceSets,
    bucket: StorageBucket,
    values: Array<string | null | undefined> | string[] | null | undefined,
): void {
    if (!Array.isArray(values)) return
    for (const value of values) addReference(refs, bucket, value)
}

async function collectReferencedObjects(
    storage: HousekeepingStorage,
): Promise<ReferenceSets> {
    const refs = createReferenceSets()

    const cafeRows = await db
        .select({
            thumbnail: cafes.thumbnail,
            gallery: cafes.gallery,
            badgeStampUrl: cafes.badgeStampUrl,
        })
        .from(cafes)
    for (const cafe of cafeRows) {
        addReference(refs, STORAGE_BUCKETS.CAFES, cafe.thumbnail)
        addReferences(refs, STORAGE_BUCKETS.CAFES, cafe.gallery)
        addReference(refs, STORAGE_BUCKETS.BADGES, cafe.badgeStampUrl)
    }

    const badgeRows = await db
        .select({ imageUrl: badgeDefinitions.imageUrl })
        .from(badgeDefinitions)
    for (const badge of badgeRows) {
        addReference(refs, STORAGE_BUCKETS.BADGES, badge.imageUrl)
    }

    const profileRows = await db
        .select({ image: userTable.image })
        .from(userTable)
    for (const profile of profileRows) {
        addReference(refs, STORAGE_BUCKETS.AVATARS, profile.image)
    }

    const reviewRows = await db.select({ images: reviews.images }).from(reviews)
    for (const review of reviewRows) {
        addReferences(refs, STORAGE_BUCKETS.REVIEWS, review.images)
    }

    const blogRows = await db
        .select({ coverImage: blogPosts.coverImage, images: blogPosts.images })
        .from(blogPosts)
    for (const blog of blogRows) {
        addReference(refs, STORAGE_BUCKETS.BLOGS, blog.coverImage)
        addReferences(refs, STORAGE_BUCKETS.BLOGS, blog.images)
    }

    const eventRows = await db
        .select({ imageUrl: events.imageUrl })
        .from(events)
    for (const event of eventRows) {
        addReference(refs, STORAGE_BUCKETS.EVENTS, event.imageUrl)
    }

    const menuRows = await db
        .select({ imageUrl: cafeMenuItems.imageUrl })
        .from(cafeMenuItems)
    for (const item of menuRows) {
        addReference(refs, STORAGE_BUCKETS.MENU_PHOTOS, item.imageUrl)
    }

    const claimRows = await db
        .select({
            proofDocumentUrl: cafeClaims.proofDocumentUrl,
            proofDocumentUrls: cafeClaims.proofDocumentUrls,
        })
        .from(cafeClaims)
    for (const claim of claimRows) {
        addReference(
            refs,
            STORAGE_BUCKETS.OWNERSHIP_PROOFS,
            claim.proofDocumentUrl,
        )
        addReferences(
            refs,
            STORAGE_BUCKETS.OWNERSHIP_PROOFS,
            claim.proofDocumentUrls,
        )
    }

    const mallRows = await db
        .select({
            proofDocumentUrl: mallCafeVerifications.proofDocumentUrl,
            proofDocumentUrls: mallCafeVerifications.proofDocumentUrls,
        })
        .from(mallCafeVerifications)
    for (const verification of mallRows) {
        addReference(
            refs,
            STORAGE_BUCKETS.OWNERSHIP_PROOFS,
            verification.proofDocumentUrl,
        )
        addReferences(
            refs,
            STORAGE_BUCKETS.OWNERSHIP_PROOFS,
            verification.proofDocumentUrls,
        )
    }

    const ownerVerificationRows = await db
        .select({ proofUrls: ownerVerificationRequests.proofUrls })
        .from(ownerVerificationRequests)
    for (const request of ownerVerificationRows) {
        addReferences(
            refs,
            STORAGE_BUCKETS.OWNERSHIP_PROOFS,
            request.proofUrls,
        )
    }

    const collectionRows = await db
        .select({ coverImage: collections.coverImage })
        .from(collections)
    for (const collection of collectionRows) {
        addReference(refs, STORAGE_BUCKETS.COLLECTIONS, collection.coverImage)
    }

    const crawlRows = await db
        .select({ coverImage: cafeCrawls.coverImage })
        .from(cafeCrawls)
    for (const crawl of crawlRows) {
        addReference(refs, STORAGE_BUCKETS.CRAWLS, crawl.coverImage)
    }

    const campaignRows = await db
        .select({ imageUrl: discountCampaigns.imageUrl })
        .from(discountCampaigns)
    for (const campaign of campaignRows) {
        addReference(refs, STORAGE_BUCKETS.CAFES, campaign.imageUrl)
    }

    const restockRows = await db
        .select({ proofUrl: inventoryRestockHistory.proofUrl })
        .from(inventoryRestockHistory)
    for (const restock of restockRows) {
        addReference(
            refs,
            STORAGE_BUCKETS.OWNERSHIP_PROOFS,
            restock.proofUrl,
        )
    }

    const uploadRows = await db
        .select({
            bucket: mediaUploads.bucket,
            objectPath: mediaUploads.objectPath,
            publicUrl: mediaUploads.publicUrl,
        })
        .from(mediaUploads)
    for (const upload of uploadRows) {
        const bucket = upload.bucket as StorageBucket
        if (!refs.paths.has(bucket)) refs.paths.set(bucket, new Set())
        refs.paths.get(bucket)!.add(upload.objectPath)
        if (upload.publicUrl) {
            addReference(refs, bucket, upload.publicUrl)
        }
        try {
            const derived = storage.getPublicUrl(bucket, upload.objectPath)
            addReference(refs, bucket, derived)
        } catch {
            // A storage provider without a URL for a private bucket still keeps
            // the row's object path in the reference set above.
        }
    }

    return refs
}

export async function cleanupOrphanedImages(input: {
    storage: HousekeepingStorage
    viewer: Viewer
    userAgent?: string | null
}): Promise<CleanupResult> {
    const deleted = createEmptyStats()

    try {
        const refs = await collectReferencedObjects(input.storage)

        const processBucket = async (
            bucket: StorageBucket,
            statsKey: keyof CleanupStats,
        ) => {
            let offset = 0
            const limit = 1000
            let hasMore = true

            while (hasMore) {
                const result = await input.storage.list(bucket, {
                    limit,
                    offset,
                })
                if (!result.success || !result.files) break

                const toDelete: string[] = []
                for (const file of result.files) {
                    if (file.isDirectory) continue

                    const publicUrl = normalizeReference(
                        input.storage.getPublicUrl(bucket, file.path),
                    )
                    if (publicUrl === CAFE_PLACEHOLDER_URL) continue

                    const referencedByUrl = refs.urls.has(publicUrl)
                    const referencedByPath =
                        refs.paths.get(bucket)?.has(file.path) ?? false
                    if (!referencedByUrl && !referencedByPath) {
                        toDelete.push(file.path)
                    }
                }

                if (toDelete.length > 0) {
                    const removed = await input.storage.delete(bucket, toDelete)
                    if (!removed.success) {
                        throw new Error(
                            removed.error ?? `Failed to delete ${bucket} objects`,
                        )
                    }
                    deleted[statsKey] += removed.deleted ?? toDelete.length
                }

                if (result.files.length < limit) {
                    hasMore = false
                } else {
                    offset += limit
                }
            }
        }

        await processBucket(STORAGE_BUCKETS.CAFES, "cafes")
        await processBucket(STORAGE_BUCKETS.REVIEWS, "reviews")
        await processBucket(STORAGE_BUCKETS.AVATARS, "avatars")
        await processBucket(STORAGE_BUCKETS.BLOGS, "blogs")
        await processBucket(STORAGE_BUCKETS.EVENTS, "events")
        await processBucket(STORAGE_BUCKETS.MENU_PHOTOS, "menuPhotos")
        await processBucket(STORAGE_BUCKETS.BADGES, "badges")
        await processBucket(STORAGE_BUCKETS.OWNERSHIP_PROOFS, "ownershipProofs")
        await processBucket(STORAGE_BUCKETS.COLLECTIONS, "collections")
        await processBucket(STORAGE_BUCKETS.CRAWLS, "crawls")

        await writeAudit({
            userId: input.viewer.id,
            action: "delete",
            entityType: "storage_cleanup",
            entityId: stableEntityId("storage:cleanup_orphaned_images"),
            before: null,
            after: { deleted },
            metadata: { deleted },
            userAgent: input.userAgent,
        })

        return { success: true, deleted }
    } catch (error) {
        console.error("[API Housekeeping] Cleanup error:", error)
        throw new ApiError("internal_error")
    }
}

export async function processAvatarDeletionQueue(input: {
    storage: HousekeepingStorage
    viewer: Viewer
    userAgent?: string | null
}): Promise<{ success: true; processed: number }> {
    try {
        const queue = await db
            .select({
                id: avatarDeletionQueue.id,
                avatarUrl: avatarDeletionQueue.avatarUrl,
            })
            .from(avatarDeletionQueue)
            .orderBy(asc(avatarDeletionQueue.createdAt))
            .limit(100)

        if (queue.length === 0) {
            await writeAudit({
                userId: input.viewer.id,
                action: "delete",
                entityType: "storage_cleanup",
                entityId: stableEntityId("storage:process_avatar_queue"),
                before: null,
                after: { processed: 0 },
                metadata: { processed: 0 },
                userAgent: input.userAgent,
            })
            return { success: true, processed: 0 }
        }

        const profileRows = await db
            .select({ image: userTable.image })
            .from(userTable)
        const referencedUrls = new Set<string>()
        for (const profile of profileRows) {
            if (profile.image) {
                referencedUrls.add(normalizeReference(profile.image))
            }
        }

        let processed = 0
        for (const item of queue) {
            const normalized = normalizeReference(item.avatarUrl)
            const stillReferenced = referencedUrls.has(normalized)

            if (!stillReferenced) {
                const path =
                    input.storage.extractPathFromUrl?.(
                        item.avatarUrl,
                        STORAGE_BUCKETS.AVATARS,
                    ) ?? pathForBucket(item.avatarUrl, STORAGE_BUCKETS.AVATARS)

                if (path) {
                    const removed = await input.storage.delete(
                        STORAGE_BUCKETS.AVATARS,
                        [path],
                    )
                    if (!removed.success) {
                        throw new Error(
                            removed.error ?? "Failed to delete queued avatar",
                        )
                    }
                }
            }

            await db
                .delete(avatarDeletionQueue)
                .where(eq(avatarDeletionQueue.id, item.id))
            processed += 1
        }

        await writeAudit({
            userId: input.viewer.id,
            action: "delete",
            entityType: "storage_cleanup",
            entityId: stableEntityId("storage:process_avatar_queue"),
            before: { queued: queue.length },
            after: { processed },
            metadata: { processed },
            userAgent: input.userAgent,
        })

        return { success: true, processed }
    } catch (error) {
        console.error("[API Housekeeping] Avatar queue error:", error)
        throw new ApiError("internal_error")
    }
}
