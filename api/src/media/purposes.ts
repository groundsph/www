import {
    BUCKET_CONFIGS,
    STORAGE_BUCKETS,
    type StorageBucket,
} from "@/utils/storage/types"

/**
 * How long a presigned PUT stays valid. Short enough that a leaked address is
 * not a lasting write credential; long enough for a phone on mobile data.
 */
export const PRESIGNED_UPLOAD_TTL_SECONDS = 5 * 60

/**
 * Ceiling for the legacy multipart path. Larger uploads use the presigned
 * direct-to-storage flow so they do not hit Cloudflare's 30-second proxy write
 * timeout.
 */
export const DIRECT_UPLOAD_MAX_BYTES = 1024 * 1024

/** Bytes read back from storage for magic-byte sniffing on completion. */
export const OBJECT_PREFIX_BYTES = 64

export const UPLOAD_PURPOSES = {
    cafe_photo: { bucket: STORAGE_BUCKETS.CAFES },
    badge_stamp: { bucket: STORAGE_BUCKETS.BADGES },
    cafe_badge_stamp: { bucket: STORAGE_BUCKETS.BADGES },
    cafe_badge_stamp_photo: { bucket: STORAGE_BUCKETS.BADGES },
    review_photo: { bucket: STORAGE_BUCKETS.REVIEWS },
    avatar: { bucket: STORAGE_BUCKETS.AVATARS },
    menu_scan: { bucket: STORAGE_BUCKETS.MENU_PHOTOS },
    claim_proof: { bucket: STORAGE_BUCKETS.OWNERSHIP_PROOFS },
    blog_image: { bucket: STORAGE_BUCKETS.BLOGS },
    event_image: { bucket: STORAGE_BUCKETS.EVENTS },
    collection_cover: { bucket: STORAGE_BUCKETS.COLLECTIONS },
    crawl_cover: { bucket: STORAGE_BUCKETS.CRAWLS },
} as const satisfies Record<string, { bucket: StorageBucket }>

export type UploadPurpose = keyof typeof UPLOAD_PURPOSES

export function isUploadPurpose(value: string): value is UploadPurpose {
    return Object.hasOwn(UPLOAD_PURPOSES, value)
}

export function bucketForPurpose(purpose: UploadPurpose): StorageBucket {
    return UPLOAD_PURPOSES[purpose].bucket
}

export function acceptedTypesForPurpose(purpose: UploadPurpose): string[] {
    const config = BUCKET_CONFIGS[bucketForPurpose(purpose)]
    return [...(config.allowedMimeTypes ?? [])]
}

export function maxBytesForPurpose(purpose: UploadPurpose): number {
    const config = BUCKET_CONFIGS[bucketForPurpose(purpose)]
    return config.maxFileSize ?? DIRECT_UPLOAD_MAX_BYTES
}

export function purposeForBucket(bucket: string): UploadPurpose | null {
    for (const purpose of Object.keys(UPLOAD_PURPOSES) as UploadPurpose[]) {
        if (UPLOAD_PURPOSES[purpose].bucket === bucket) return purpose
    }
    return null
}
