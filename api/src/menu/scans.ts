import { randomUUID } from "node:crypto"
import { and, db, desc, eq } from "@/db"
import { mediaUploads } from "@/db/schema/media"
import { cafeMenuItems, menuItemSuggestions } from "@/db/schema/tables"
import type { StorageBucket } from "@/utils/storage/types"
import { ApiError } from "../contract/errors"
import { getDefaultMediaStorage, type MediaObjectStorage } from "../media/storage"
import { normalizeAllergens } from "./allergens"
import { deduplicateMenuItems } from "./dedupe"
import {
    extractMenuItemsFromImage,
    normalizeExtractedItems,
    type ExtractedMenuItem,
    type ExtractMenuItems,
} from "./ocr"
import { recalculatePriceLevel } from "./price-level"
import { getCafeById, getCafeByIdOrSlug, UUID_RE } from "./repository"
import { normalizeSuggestionData } from "./suggestions"

export type ScanJobStatus =
    | "pending"
    | "processing"
    | "completed"
    | "failed"
    | "accepted"

export type ScanAcceptOutcome = "direct_write" | "queued_batch"

export interface ScanJob {
    id: string
    userId: string
    cafeId: string
    cafeSlug: string
    status: ScanJobStatus
    extractedItems: ExtractedMenuItem[]
    items: ExtractedMenuItem[]
    duplicates: string[]
    error: string | null
    batchId: string | null
    outcome: ScanAcceptOutcome | null
    saved: number
    queued: number
    createdAt: Date
    updatedAt: Date
    done: Promise<void> | null
    acceptResult: Record<string, unknown> | null
}

const scanUploadColumns = {
    userId: mediaUploads.userId,
    purpose: mediaUploads.purpose,
    status: mediaUploads.status,
    actualSize: mediaUploads.actualSize,
    declaredSize: mediaUploads.declaredSize,
    bucket: mediaUploads.bucket,
    objectPath: mediaUploads.objectPath,
} as const

const scanJobs = new Map<string, ScanJob>()

export interface MenuScanOptions {
    storage?: MediaObjectStorage
    extractMenuItems?: ExtractMenuItems
}

async function resolveStorage(options: MenuScanOptions): Promise<MediaObjectStorage> {
    return options.storage ?? (await getDefaultMediaStorage())
}

async function findMediaUpload(input: {
    uploadId?: string | null
    objectKey?: string | null
    userId: string
}) {
    if (input.uploadId) {
        if (!UUID_RE.test(input.uploadId)) {
            throw new ApiError("validation_failed", {
                details: { field: "upload_id", reason: "Upload id is invalid" },
            })
        }
        const [row] = await db
            .select(scanUploadColumns)
            .from(mediaUploads)
            .where(eq(mediaUploads.id, input.uploadId))
            .limit(1)
        if (!row) throw new ApiError("not_found")
        if (row.userId !== input.userId) throw new ApiError("forbidden")
        return row
    }

    if (input.objectKey) {
        const trimmed = input.objectKey.trim()
        const slash = trimmed.indexOf("/")
        let bucket = "menu-photos"
        let objectPath = trimmed
        if (slash > 0) {
            const prefix = trimmed.slice(0, slash)
            const rest = trimmed.slice(slash + 1)
            if (prefix === "menu-photos" || prefix === "menu_photos") {
                bucket = "menu-photos"
                objectPath = rest
            }
        }
        const [row] = await db
            .select(scanUploadColumns)
            .from(mediaUploads)
            .where(
                and(
                    eq(mediaUploads.bucket, bucket),
                    eq(mediaUploads.objectPath, objectPath),
                ),
            )
            .limit(1)
        if (!row) throw new ApiError("not_found")
        if (row.userId !== input.userId) throw new ApiError("forbidden")
        return row
    }

    throw new ApiError("validation_failed", {
        details: {
            field: "upload_id",
            reason: "An upload_id or object_key is required",
        },
    })
}

async function runScanJob(
    job: ScanJob,
    imageBase64: string,
    options: MenuScanOptions,
): Promise<void> {
    job.status = "processing"
    job.updatedAt = new Date()
    try {
        const extract = options.extractMenuItems ?? extractMenuItemsFromImage
        const result = await extract(imageBase64)
        const extracted = normalizeExtractedItems(Array.isArray(result.items) ? result.items : [])

        const existing = await db
            .select({
                name: cafeMenuItems.name,
                category: cafeMenuItems.category,
                price: cafeMenuItems.price,
            })
            .from(cafeMenuItems)
            .where(eq(cafeMenuItems.cafeId, job.cafeId))

        const deduplicated = deduplicateMenuItems(extracted, existing)
        const duplicateNames = extracted
            .filter((item) => !deduplicated.includes(item))
            .map((item) => item.name)

        job.extractedItems = extracted
        job.items = deduplicated
        job.duplicates = duplicateNames
        job.status = "completed"
        job.updatedAt = new Date()
    } catch (error) {
        job.status = "failed"
        job.error =
            error instanceof Error ? error.message : "Failed to extract menu items from image"
        job.updatedAt = new Date()
    }
}

export async function startMenuScan(
    userId: string,
    input: {
        cafeId?: string | null
        cafeSlug?: string | null
        uploadId?: string | null
        objectKey?: string | null
    },
    options: MenuScanOptions = {},
): Promise<ScanJob> {
    const cafe = await getCafeByIdOrSlug({
        cafeId: input.cafeId,
        cafeSlug: input.cafeSlug,
    })
    if (!cafe) throw new ApiError("not_found")

    const upload = await findMediaUpload({
        uploadId: input.uploadId,
        objectKey: input.objectKey,
        userId,
    })
    if (upload.purpose !== "menu_scan") {
        throw new ApiError("validation_failed", {
            details: {
                field: "upload_id",
                reason: "The upload purpose must be menu_scan",
            },
        })
    }
    if (upload.status !== "ready") {
        throw new ApiError("validation_failed", {
            details: {
                field: "upload_id",
                reason: "The upload has not been completed",
            },
        })
    }

    const store = await resolveStorage(options)
    const size = upload.actualSize ?? upload.declaredSize
    const prefix = await store.readPrefix(
        upload.bucket as StorageBucket,
        upload.objectPath,
        size,
    )
    if (!prefix.success || !prefix.bytes) {
        throw new ApiError("internal_error")
    }
    const imageBase64 = Buffer.from(prefix.bytes).toString("base64")

    const now = new Date()
    const job: ScanJob = {
        id: randomUUID(),
        userId,
        cafeId: cafe.id,
        cafeSlug: cafe.slug,
        status: "pending",
        extractedItems: [],
        items: [],
        duplicates: [],
        error: null,
        batchId: null,
        outcome: null,
        saved: 0,
        queued: 0,
        createdAt: now,
        updatedAt: now,
        done: null,
        acceptResult: null,
    }
    scanJobs.set(job.id, job)

    job.done = runScanJob(job, imageBase64, options)
    return job
}

export function getScanJob(userId: string, scanId: string): ScanJob {
    if (!UUID_RE.test(scanId)) throw new ApiError("not_found")
    const job = scanJobs.get(scanId)
    if (!job || job.userId !== userId) throw new ApiError("not_found")
    return job
}

export function scanJobView(job: ScanJob) {
    return {
        id: job.id,
        scan_id: job.id,
        cafe_id: job.cafeId,
        cafe_slug: job.cafeSlug,
        status: job.status,
        items: job.items,
        deduplicated: job.items,
        extracted_items: job.extractedItems,
        duplicates: job.duplicates,
        error: job.error,
        batch_id: job.batchId,
        outcome: job.outcome,
        saved: job.saved,
        queued: job.queued,
        under_review: job.outcome === "queued_batch",
        created_at: job.createdAt.toISOString(),
        updated_at: job.updatedAt.toISOString(),
    }
}

function normalizeAcceptItems(raw: unknown[]): ExtractedMenuItem[] {
    return normalizeExtractedItems(raw).map((item) => ({
        ...item,
        allergens: item.allergens ? normalizeAllergens(item.allergens) : undefined,
    }))
}

export async function acceptMenuScan(
    userId: string,
    viewerRole: string,
    scanId: string,
    body: unknown,
): Promise<Record<string, unknown>> {
    const job = getScanJob(userId, scanId)
    if (job.done) await job.done
    if (job.acceptResult) return job.acceptResult
    if (job.status === "failed") {
        throw new ApiError("validation_failed", {
            details: { field: "scan", reason: job.error ?? "The scan failed" },
        })
    }
    if (job.status !== "completed") {
        throw new ApiError("validation_failed", {
            details: { field: "scan", reason: "The scan has not completed" },
        })
    }

    const cafe = await getCafeById(job.cafeId)
    if (!cafe) throw new ApiError("not_found")

    const bodyRecord =
        body && typeof body === "object" && !Array.isArray(body)
            ? (body as Record<string, unknown>)
            : {}
    const overrideItems = Array.isArray(bodyRecord.items) ? bodyRecord.items : null
    const items = overrideItems
        ? normalizeAcceptItems(overrideItems)
        : job.items.map((item) => ({
              ...item,
              allergens: item.allergens ? normalizeAllergens(item.allergens) : undefined,
          }))

    const trusted = viewerRole === "admin" || cafe.ownerIds.includes(userId)

    if (items.length === 0) {
        const result = {
            scan_id: job.id,
            id: job.id,
            status: "accepted",
            outcome: trusted ? "direct_write" : "queued_batch",
            saved: 0,
            queued: 0,
            batch_id: null,
            batchId: null,
            under_review: false,
        }
        job.status = "accepted"
        job.outcome = trusted ? "direct_write" : "queued_batch"
        job.acceptResult = result
        job.updatedAt = new Date()
        return result
    }

    if (trusted) {
        const [highest] = await db
            .select({ sortOrder: cafeMenuItems.sortOrder })
            .from(cafeMenuItems)
            .where(eq(cafeMenuItems.cafeId, cafe.id))
            .orderBy(desc(cafeMenuItems.sortOrder))
            .limit(1)
        const firstSortOrder = (highest?.sortOrder ?? -1) + 1

        await db.insert(cafeMenuItems).values(
            items.map((item, index) => ({
                cafeId: cafe.id,
                name: item.name,
                category: item.category,
                price: item.price,
                description: item.description ?? null,
                isFood: item.is_food ?? false,
                isHot: item.is_hot ?? false,
                isCold: item.is_cold ?? false,
                isVegan: item.is_vegan ?? false,
                isVegetarian: item.is_vegetarian ?? false,
                calories: item.calories ?? null,
                allergens: item.allergens ? normalizeAllergens(item.allergens) : null,
                sizeOptions:
                    item.size_options && item.size_options.length > 0
                        ? item.size_options
                        : null,
                communitySubmitted: true,
                sortOrder: firstSortOrder + index,
                lastUpdatedBy: userId,
            })),
        )
        await recalculatePriceLevel(cafe.id)

        const result = {
            scan_id: job.id,
            id: job.id,
            status: "accepted",
            outcome: "direct_write" as const,
            saved: items.length,
            menu_written: items.length,
            queued: 0,
            batch_id: null,
            batchId: null,
            under_review: false,
        }
        job.status = "accepted"
        job.outcome = "direct_write"
        job.saved = items.length
        job.acceptResult = result
        job.updatedAt = new Date()
        return result
    }

    const batchId = randomUUID()
    await db.insert(menuItemSuggestions).values(
        items.map((item) => ({
            cafeId: cafe.id,
            userId,
            type: "add",
            targetItemId: null,
            suggestedData: normalizeSuggestionData({
                name: item.name,
                category: item.category,
                price: item.price,
                description: item.description,
                is_food: item.is_food ?? false,
                is_hot: item.is_hot ?? false,
                is_cold: item.is_cold ?? false,
                is_vegan: item.is_vegan ?? false,
                is_vegetarian: item.is_vegetarian ?? false,
                calories: item.calories ?? null,
                allergens: item.allergens ?? [],
                size_options: item.size_options ?? [],
            }) as unknown as Record<string, unknown>,
            status: "pending",
            batchId,
        })),
    )

    const result = {
        scan_id: job.id,
        id: job.id,
        status: "accepted",
        outcome: "queued_batch" as const,
        saved: 0,
        queued: items.length,
        batch_id: batchId,
        under_review: true,
    }
    job.status = "accepted"
    job.outcome = "queued_batch"
    job.batchId = batchId
    job.queued = items.length
    job.acceptResult = result
    job.updatedAt = new Date()
    return result
}
