import { getStorageProvider } from "./factory"
import { STORAGE_BUCKETS, type DeleteResult, type StorageBucket } from "./types"

/**
 * Internal storage-deletion helpers.
 *
 * These live outside the `"use server"` actions module on purpose: they accept
 * storage references that a server handler has already read from a database
 * row, and must never become callable endpoints of their own.
 */

export function isStoredObjectUrl(value: string): boolean {
    return /^https?:\/\//i.test(value)
}

export function cafeImageUrls(row: {
    thumbnail: string | null
    gallery: string[] | null
}): string[] {
    const urls: string[] = []
    if (row.thumbnail) urls.push(row.thumbnail)
    if (row.gallery) urls.push(...row.gallery)
    return urls
}

export function findCafeImageIdentifier(
    row: { thumbnail: string | null; gallery: string[] | null },
    identifier: string | null | undefined
): string | null {
    if (!identifier || !isStoredObjectUrl(identifier)) return null
    return cafeImageUrls(row).find((url) => url === identifier) ?? null
}

export function removedCafeImageUrls(
    previous: { thumbnail: string | null; gallery: string[] | null },
    next: { thumbnail: string | null; gallery: string[] | null }
): string[] {
    const kept = new Set<string>()
    if (next.thumbnail) kept.add(next.thumbnail)
    if (next.gallery) next.gallery.forEach((url) => kept.add(url))

    return Array.from(new Set(cafeImageUrls(previous).filter((url) => !kept.has(url))))
}

/**
 * Delete objects whose stored references were read from a database row.
 * A bare path with no scheme is refused even though the storage provider's
 * URL extractor still accepts one for private-bucket reads.
 */
export async function deleteRowObjectUrls(
    bucket: StorageBucket,
    urls: Array<string | null | undefined>
): Promise<DeleteResult> {
    const references = Array.from(
        new Set(urls.filter((url): url is string => typeof url === "string" && url.length > 0))
    )

    if (references.length === 0) {
        return { success: true, deleted: 0 }
    }

    if (references.some((url) => !isStoredObjectUrl(url))) {
        return {
            success: false,
            error: "Refusing to delete a storage reference that is not a URL",
        }
    }

    try {
        const storage = await getStorageProvider()
        const paths: string[] = []

        for (const url of references) {
            const path = storage.extractPathFromUrl(url, bucket)
            if (!path) {
                return {
                    success: false,
                    error: `Stored reference is outside the ${bucket} bucket`,
                }
            }
            paths.push(path)
        }

        return await storage.delete(bucket, paths)
    } catch (error) {
        console.error(`[Storage] Delete error for ${bucket}:`, error)
        return {
            success: false,
            error: error instanceof Error ? error.message : "Delete failed",
        }
    }
}

export async function deleteCafeImagesRemovedByPatch(
    previous: { thumbnail: string | null; gallery: string[] | null },
    next: { thumbnail: string | null; gallery: string[] | null }
): Promise<DeleteResult> {
    return deleteRowObjectUrls(
        STORAGE_BUCKETS.CAFES,
        removedCafeImageUrls(previous, next)
    )
}
