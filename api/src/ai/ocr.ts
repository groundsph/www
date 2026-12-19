import type { StorageBucket } from "@/utils/storage/types"
import { ApiError } from "../contract/errors"
import { getDefaultMediaStorage, type MediaObjectStorage } from "../media/storage"
import { deduplicateMenuItems } from "../menu/dedupe"
import {
    extractMenuItemsFromImage,
    normalizeExtractedItems,
    type ExtractedMenuItem,
    type ExtractMenuItems,
} from "../menu/ocr"
import type { AiOptions } from "./chat"
import {
    createOcrJob,
    fetchMediaUploadForOcr,
    findCafeForOcr,
    getOcrJob,
    listExistingMenuItems,
    updateOcrJob,
    type OcrJobRow,
} from "./repository"

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function recordOf(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {}
    return value as Record<string, unknown>
}

function stringField(record: Record<string, unknown>, ...keys: string[]): string | null {
    for (const key of keys) {
        const value = record[key]
        if (typeof value === "string" && value.trim() !== "") return value.trim()
    }
    return null
}

async function resolveStorage(options: AiOptions): Promise<MediaObjectStorage> {
    return options.storage ?? (await getDefaultMediaStorage())
}

async function runOcrJob(input: {
    databaseUrl: string | undefined
    jobId: string
    cafeId: string
    imageBase64: string
    options: AiOptions
}): Promise<void> {
    try {
        await updateOcrJob(input.databaseUrl, input.jobId, { status: "processing" })
        const extract = input.options.extractMenuItems ?? extractMenuItemsFromImage
        const result = await extract(input.imageBase64)
        const extracted = normalizeExtractedItems(
            Array.isArray(result.items) ? result.items : [],
        )
        const existing = await listExistingMenuItems(input.databaseUrl, input.cafeId)
        const deduplicated = deduplicateMenuItems(extracted, existing)
        const duplicateNames = extracted
            .filter((item) => !deduplicated.includes(item))
            .map((item) => item.name)
        await updateOcrJob(input.databaseUrl, input.jobId, {
            status: "completed",
            extractedItems: extracted,
            items: deduplicated,
            duplicates: duplicateNames,
            error: null,
        })
    } catch (error) {
        await updateOcrJob(input.databaseUrl, input.jobId, {
            status: "failed",
            error:
                error instanceof Error
                    ? error.message
                    : "Failed to extract menu items from image",
        }).catch(() => undefined)
    }
}

export async function startOcrJob(
    databaseUrl: string | undefined,
    userId: string,
    body: unknown,
    options: AiOptions = {},
): Promise<OcrJobRow> {
    const record = recordOf(body)
    const cafeId = stringField(record, "cafe_id", "cafeId")
    const cafeSlug = stringField(record, "cafe_slug", "cafeSlug", "slug")
    if (!cafeId && !cafeSlug) {
        throw new ApiError("validation_failed", {
            details: {
                issues: [{ path: "cafe_id", message: "A cafe_id or cafe_slug is required." }],
            },
        })
    }
    const cafe = await findCafeForOcr(databaseUrl, { cafeId, cafeSlug })
    if (!cafe) throw new ApiError("not_found")

    const uploadId = stringField(record, "upload_id", "uploadId", "media_upload_id")
    const objectKey = stringField(record, "object_key", "objectKey", "key")
    if (!uploadId && !objectKey) {
        const hasInlineImage =
            record.image_base64 !== undefined ||
            record.imageBase64 !== undefined ||
            record.image !== undefined
        throw new ApiError("validation_failed", {
            details: {
                issues: [
                    {
                        path: "upload_id",
                        message: hasInlineImage
                            ? "Upload the image first; the request body cannot carry image bytes."
                            : "An upload_id or object_key is required.",
                    },
                ],
            },
        })
    }
    if (uploadId && !UUID_RE.test(uploadId)) {
        throw new ApiError("validation_failed", {
            details: {
                issues: [{ path: "upload_id", message: "Upload id is invalid." }],
            },
        })
    }

    const upload = await fetchMediaUploadForOcr(databaseUrl, { uploadId, objectKey })
    if (!upload) throw new ApiError("not_found")
    if (upload.userId !== userId) throw new ApiError("forbidden")
    if (upload.purpose !== "menu_scan") {
        throw new ApiError("validation_failed", {
            details: {
                issues: [
                    { path: "upload_id", message: "The upload purpose must be menu_scan." },
                ],
            },
        })
    }
    if (upload.status !== "ready") {
        throw new ApiError("validation_failed", {
            details: {
                issues: [{ path: "upload_id", message: "The upload has not been completed." }],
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

    const job = await createOcrJob(databaseUrl, {
        userId,
        cafeId: cafe.id,
        cafeSlug: cafe.slug,
        mediaUploadId: upload.id,
    })
    void runOcrJob({
        databaseUrl,
        jobId: job.id,
        cafeId: cafe.id,
        imageBase64,
        options,
    }).catch((error) => {
        console.error(
            "[api] detached OCR job failed",
            error instanceof Error ? error.message : String(error),
        )
    })
    return job
}

export async function getOwnedOcrJob(
    databaseUrl: string | undefined,
    userId: string,
    jobId: string,
): Promise<OcrJobRow> {
    if (!UUID_RE.test(jobId)) throw new ApiError("not_found")
    const job = await getOcrJob(databaseUrl, jobId)
    if (!job || job.userId !== userId) throw new ApiError("not_found")
    return job
}

export function ocrJobView(job: OcrJobRow) {
    return {
        id: job.id,
        job_id: job.id,
        status: job.status,
        cafe_id: job.cafeId,
        cafe_slug: job.cafeSlug,
        upload_id: job.mediaUploadId,
        items: job.items,
        deduplicated: job.items,
        extracted_items: job.extractedItems,
        duplicates: job.duplicates,
        error: job.error,
        batch_id: job.batchId,
        outcome: job.outcome,
        saved: job.saved,
        queued: job.queued,
        created_at: job.createdAt.toISOString(),
        updated_at: job.updatedAt.toISOString(),
    }
}

// Keeps the item type exported alongside the service for callers that map jobs.
export type { ExtractedMenuItem, ExtractMenuItems }
