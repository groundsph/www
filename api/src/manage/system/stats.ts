import { count, eq, sql } from "drizzle-orm"
import { db } from "@/db"
import { blogPosts, cafeClaims, cafes, reviews, user } from "@/db/schema"
import { STORAGE_BUCKETS, type StorageBucket } from "@/utils/storage/types"
import type { HousekeepingStorage } from "./housekeeping"

export type StatsStorage = HousekeepingStorage & { name?: string }

export interface StorageBucketBytes {
    cafes: number
    reviews: number
    avatars: number
    blogs: number
    badges: number
    menu_photos: number
    events: number
    ownership_proofs: number
    collections: number
    crawls: number
}

export interface SystemStats {
    system: {
        users_count: number
        db_size_bytes: number
    }
    storage: {
        total_bytes: number
        buckets: StorageBucketBytes
        storage_limit_bytes: number
        storage_left_bytes: number
        provider: string
    }
    business: {
        cafes_total: number
        cafes_verified: number
        cafes_published: number
        reviews_total: number
        blog_posts_total: number
        pending_claims: number
    }
}

async function collectStorageStats(storage: StatsStorage): Promise<{
    total_bytes: number
    buckets: StorageBucketBytes
    provider: string
}> {
    const buckets: StorageBucket[] = [
        STORAGE_BUCKETS.CAFES,
        STORAGE_BUCKETS.REVIEWS,
        STORAGE_BUCKETS.AVATARS,
        STORAGE_BUCKETS.BLOGS,
        STORAGE_BUCKETS.BADGES,
        STORAGE_BUCKETS.MENU_PHOTOS,
        STORAGE_BUCKETS.EVENTS,
        STORAGE_BUCKETS.OWNERSHIP_PROOFS,
        STORAGE_BUCKETS.COLLECTIONS,
    ]

    const bucketBytes: StorageBucketBytes = {
        cafes: 0,
        reviews: 0,
        avatars: 0,
        blogs: 0,
        badges: 0,
        menu_photos: 0,
        events: 0,
        ownership_proofs: 0,
        collections: 0,
        crawls: 0,
    }

    const bucketKeyMap: Record<StorageBucket, keyof StorageBucketBytes> = {
        cafes: "cafes",
        reviews: "reviews",
        avatars: "avatars",
        blogs: "blogs",
        badges: "badges",
        "menu-photos": "menu_photos",
        events: "events",
        "ownership-proofs": "ownership_proofs",
        collections: "collections",
        crawls: "crawls",
    }

    for (const bucket of buckets) {
        try {
            const listResult = await storage.list(bucket, { limit: 10000 })
            if (listResult.success && listResult.files) {
                bucketBytes[bucketKeyMap[bucket]] = listResult.files.reduce(
                    (sum, file) => sum + (file.size || 0),
                    0,
                )
            }
        } catch (error) {
            console.warn(`Failed to get size for bucket ${bucket}:`, error)
        }
    }

    const totalBytes = Object.values(bucketBytes).reduce(
        (sum, size) => sum + size,
        0,
    )

    return {
        total_bytes: totalBytes,
        buckets: bucketBytes,
        provider: storage.name ?? "unknown",
    }
}

/**
 * System statistics matching the website's admin stats: database counts,
 * storage bucket usage and business totals.
 */
export async function getSystemStats(
    storage: StatsStorage,
): Promise<SystemStats> {
    const [
        usersCountResult,
        dbSizeResult,
        cafesTotalResult,
        cafesVerifiedResult,
        cafesPublishedResult,
        reviewsTotalResult,
        blogPostsTotalResult,
        pendingClaimsResult,
        storageStats,
    ] = await Promise.all([
        db.select({ count: count() }).from(user),
        db.execute(sql`SELECT pg_database_size(current_database()) as size`),
        db.select({ count: count() }).from(cafes),
        db.select({ count: count() }).from(cafes).where(eq(cafes.isVerified, true)),
        db.select({ count: count() }).from(cafes).where(eq(cafes.isPublished, true)),
        db.select({ count: count() }).from(reviews),
        db.select({ count: count() }).from(blogPosts),
        db
            .select({ count: count() })
            .from(cafeClaims)
            .where(eq(cafeClaims.status, "pending")),
        collectStorageStats(storage),
    ])

    const dbSizeRow = (
        dbSizeResult as unknown as {
            rows?: Array<{ size?: string | number }>
        }
    ).rows?.[0]

    const storageLimitBytes =
        (storageStats.provider === "cloudflare-r2" ? 10 : 1) *
        1024 *
        1024 *
        1024

    return {
        system: {
            users_count: Number(usersCountResult[0]?.count ?? 0),
            db_size_bytes: Number(dbSizeRow?.size ?? 0),
        },
        storage: {
            total_bytes: storageStats.total_bytes,
            buckets: storageStats.buckets,
            storage_limit_bytes: storageLimitBytes,
            storage_left_bytes: Math.max(
                0,
                storageLimitBytes - storageStats.total_bytes,
            ),
            provider: storageStats.provider,
        },
        business: {
            cafes_total: Number(cafesTotalResult[0]?.count ?? 0),
            cafes_verified: Number(cafesVerifiedResult[0]?.count ?? 0),
            cafes_published: Number(cafesPublishedResult[0]?.count ?? 0),
            reviews_total: Number(reviewsTotalResult[0]?.count ?? 0),
            blog_posts_total: Number(blogPostsTotalResult[0]?.count ?? 0),
            pending_claims: Number(pendingClaimsResult[0]?.count ?? 0),
        },
    }
}
