import { Elysia, t } from "elysia"
import type { PoolClient } from "pg"
import { ApiError } from "../contract/errors"
import {
    BUCKET_CONFIGS,
    type StorageBucket,
} from "@/utils/storage/types"
import {
    extensionFromFilename,
    generateCafeFilePath,
    generateFilePath,
    mimeMatchesExtension,
    normalizeContentType,
    validateFile,
    validateStoredObject,
} from "@/utils/storage/helpers"
import {
    DIRECT_UPLOAD_MAX_BYTES,
    OBJECT_PREFIX_BYTES,
    PRESIGNED_UPLOAD_TTL_SECONDS,
    acceptedTypesForPurpose,
    bucketForPurpose,
    isUploadPurpose,
    maxBytesForPurpose,
    purposeForBucket,
    type UploadPurpose,
} from "./purposes"
import { getDefaultMediaStorage, type MediaObjectStorage } from "./storage"
import {
    createMediaUpload,
    deleteMediaUpload,
    getMediaUpload,
    markMediaUploadReady,
    withMediaIdempotency,
} from "./repository"

export interface SessionUser {
    id: string
    role?: string | null
}

export type SessionResolver = (request: Request) => Promise<SessionUser | null>

export interface MediaOptions {
    resolveSession?: SessionResolver
    storage?: MediaObjectStorage
}

async function defaultResolveSession(request: Request): Promise<SessionUser | null> {
    const { auth } = await import("@/lib/auth-config")
    const session = await auth.api.getSession({ headers: request.headers })
    if (!session?.user) return null
    return {
        id: session.user.id,
        role: (session.user as { role?: string | null }).role ?? null,
    }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SAFE_ID_RE = /^[A-Za-z0-9_-]+$/

const createUploadBody = t.Object({
    purpose: t.String(),
    filename: t.String(),
    content_type: t.String(),
    size: t.Integer(),
    cafe_id: t.Optional(t.String()),
    checksum_sha256: t.Optional(t.String()),
})

const createUploadResponse = t.Object({
    upload_id: t.String(),
    method: t.String(),
    url: t.String(),
    headers: t.Record(t.String(), t.String()),
    object_key: t.String(),
    expires_at: t.String(),
    max_bytes: t.Number(),
    accepted_content_types: t.Array(t.String()),
})

const completeUploadBody = t.Object({
    checksum_sha256: t.Optional(t.String()),
})

const completedUploadResponse = t.Object({
    upload_id: t.String(),
    status: t.String(),
    object_key: t.String(),
    public_url: t.Union([t.String(), t.Null()]),
    content_type: t.String(),
    size: t.Number(),
})

const deleteUploadResponse = t.Object({
    upload_id: t.String(),
    deleted: t.Boolean(),
})

function requireSession(user: SessionUser | null): SessionUser {
    if (!user) throw new ApiError("unauthenticated")
    return user
}

function validationError(field: string, reason: string): never {
    throw new ApiError("validation_failed", { details: { field, reason } })
}

function readIdempotencyKey(request: Request): string | null {
    const raw = request.headers.get("idempotency-key")
    if (raw === null) return null
    const key = raw.trim()
    if (key.length === 0 || key.length > 255) {
        throw new ApiError("validation_failed", {
            details: {
                issues: [
                    {
                        path: "idempotency-key",
                        message:
                            "Idempotency key must be between 1 and 255 characters.",
                    },
                ],
            },
        })
    }
    return key
}

function fullObjectKey(bucket: string, path: string): string {
    return `${bucket}/${path}`
}

async function loadUploadRow(id: string, client?: PoolClient) {
    if (!UUID_RE.test(id)) throw new ApiError("not_found")
    const row = await getMediaUpload(id, client)
    if (!row) throw new ApiError("not_found")
    return row
}

function completedResponse(row: {
    id: string
    bucket: string
    objectPath: string
    actualContentType: string | null
    declaredContentType: string
    actualSize: number | null
    declaredSize: number
    publicUrl: string | null
}) {
    return {
        upload_id: row.id,
        status: "ready",
        object_key: fullObjectKey(row.bucket, row.objectPath),
        public_url: row.publicUrl,
        content_type: row.actualContentType ?? row.declaredContentType,
        size: row.actualSize ?? row.declaredSize,
    }
}

function validatePurposeRequest(input: {
    purpose: string
    filename: string
    contentType: string
    size: number
}) {
    if (!isUploadPurpose(input.purpose)) {
        validationError("purpose", `Unsupported upload purpose: ${input.purpose}`)
    }
    const purpose = input.purpose as UploadPurpose
    const bucket = bucketForPurpose(purpose)
    const config = BUCKET_CONFIGS[bucket]
    const acceptedTypes = acceptedTypesForPurpose(purpose)

    const filename = input.filename.trim()
    if (!filename) validationError("filename", "Filename is required")

    const extension = extensionFromFilename(filename)
    if (config.allowedExtensions && !config.allowedExtensions.includes(extension)) {
        validationError(
            "filename",
            `Extension .${extension || "(none)"} is not allowed for ${purpose}. Allowed: ${config.allowedExtensions.join(", ")}`
        )
    }

    const contentType = normalizeContentType(input.contentType)
    if (!contentType || !acceptedTypes.includes(contentType)) {
        validationError(
            "content_type",
            `Content type ${contentType || "(none)"} is not allowed for ${purpose}. Accepted: ${acceptedTypes.join(", ")}`
        )
    }
    if (!mimeMatchesExtension(filename, contentType)) {
        validationError(
            "content_type",
            `Content type ${contentType} does not match filename extension .${extension}`
        )
    }

    if (!Number.isInteger(input.size) || input.size <= 0) {
        validationError("size", "Size must be a positive integer")
    }
    const maxBytes = maxBytesForPurpose(purpose)
    if (input.size > maxBytes) {
        validationError("size", `File too large (max ${maxBytes} bytes)`)
    }

    return { purpose, bucket, config, contentType, maxBytes, acceptedTypes }
}

function buildObjectPath(userId: string, filename: string, cafeId?: string): string {
    if (cafeId !== undefined && cafeId.length > 0) {
        if (!SAFE_ID_RE.test(cafeId)) {
            validationError("cafe_id", "Invalid cafe_id")
        }
        return generateCafeFilePath(cafeId, filename)
    }
    return generateFilePath(userId, filename)
}

async function parseDirectForm(request: Request) {
    try {
        return await request.formData()
    } catch {
        throw new ApiError("malformed_request")
    }
}

export function mediaPlugin(options: MediaOptions = {}) {
    const resolveSession = options.resolveSession ?? defaultResolveSession
    let cachedStorage = options.storage

    async function storage(): Promise<MediaObjectStorage> {
        if (!cachedStorage) cachedStorage = await getDefaultMediaStorage()
        return cachedStorage
    }

    return new Elysia({ name: "grounds-media" })
        .post(
            "/v1/media/uploads",
            async ({ body, request, set }) => {
                const user = requireSession(await resolveSession(request))
                const checked = validatePurposeRequest({
                    purpose: body.purpose,
                    filename: body.filename,
                    contentType: body.content_type,
                    size: body.size,
                })
                const path = buildObjectPath(user.id, body.filename.trim(), body.cafe_id)
                const idempotencyKey = readIdempotencyKey(request)
                const outcome = await withMediaIdempotency(
                    {
                        userId: user.id,
                        operation: "create_upload",
                        idempotencyKey,
                    },
                    async (client) => {
                        const expiresAt = new Date(
                            Date.now() + PRESIGNED_UPLOAD_TTL_SECONDS * 1000
                        )
                        const store = await storage()
                        const presigned = await store.createPresignedUploadUrl(
                            checked.bucket,
                            path,
                            {
                                contentType: checked.contentType,
                                expiresIn: PRESIGNED_UPLOAD_TTL_SECONDS,
                            }
                        )
                        if (!presigned.success || !presigned.signedUrl) {
                            throw new ApiError("internal_error")
                        }

                        const row = await createMediaUpload(
                            {
                                userId: user.id,
                                purpose: checked.purpose,
                                bucket: checked.bucket,
                                objectPath: path,
                                filename: body.filename.trim(),
                                declaredContentType: checked.contentType,
                                declaredSize: body.size,
                                checksumSha256: body.checksum_sha256 ?? null,
                                status: "pending",
                                expiresAt,
                            },
                            client,
                        )

                        return {
                            status: 201,
                            body: {
                                upload_id: row.id,
                                method: "PUT",
                                url: presigned.signedUrl,
                                headers: presigned.headers ?? {
                                    "content-type": checked.contentType,
                                },
                                object_key: fullObjectKey(checked.bucket, path),
                                expires_at: expiresAt.toISOString(),
                                max_bytes: checked.maxBytes,
                                accepted_content_types: checked.acceptedTypes,
                            },
                        }
                    },
                )

                set.status = outcome.status
                return outcome.body
            },
            {
                body: createUploadBody,
                response: { 201: createUploadResponse },
                detail: {
                    tags: ["media"],
                    summary: "Start a direct-to-storage upload",
                },
            }
        )
        .post(
            "/v1/media/uploads/:id/complete",
            async ({ params, request, set }) => {
                const user = requireSession(await resolveSession(request))
                const idempotencyKey = readIdempotencyKey(request)
                const outcome = await withMediaIdempotency(
                    {
                        userId: user.id,
                        operation: `complete_upload:${params.id}`,
                        idempotencyKey,
                    },
                    async (client) => {
                        const row = await loadUploadRow(params.id, client)
                        if (row.userId !== user.id) throw new ApiError("forbidden")

                        if (row.status === "ready") {
                            return { status: 200, body: completedResponse(row) }
                        }
                        if (row.status !== "pending") {
                            throw new ApiError("not_found")
                        }

                        const store = await storage()
                        const head = await store.head(
                            row.bucket as StorageBucket,
                            row.objectPath
                        )
                        if (!head.success) throw new ApiError("internal_error")
                        if (!head.exists) {
                            validationError(
                                "object",
                                "Uploaded object was not found in storage"
                            )
                        }

                        const prefix = await store.readPrefix(
                            row.bucket as StorageBucket,
                            row.objectPath,
                            OBJECT_PREFIX_BYTES
                        )
                        if (!prefix.success || !prefix.bytes) {
                            throw new ApiError("internal_error")
                        }

                        const validation = validateStoredObject({
                            bucket: row.bucket as StorageBucket,
                            filename: row.filename,
                            declaredContentType: row.declaredContentType,
                            declaredSize: row.declaredSize,
                            actualSize: head.size ?? -1,
                            actualContentType: head.contentType ?? "",
                            headBytes: prefix.bytes,
                        })
                        if (!validation.valid) {
                            validationError(validation.field, validation.error)
                        }

                        const config = BUCKET_CONFIGS[row.bucket as StorageBucket]
                        const publicUrl = config.isPublic
                            ? store.getPublicUrl(row.bucket as StorageBucket, row.objectPath)
                            : null
                        const completedAt = new Date()
                        await markMediaUploadReady(
                            row.id,
                            {
                                actualContentType: validation.contentType,
                                actualSize: head.size ?? row.declaredSize,
                                publicUrl,
                                completedAt,
                            },
                            client,
                        )

                        return {
                            status: 200,
                            body: completedResponse({
                                ...row,
                                actualContentType: validation.contentType,
                                actualSize: head.size ?? row.declaredSize,
                                publicUrl,
                            }),
                        }
                    },
                )

                set.status = outcome.status
                return outcome.body
            },
            {
                params: t.Object({ id: t.String() }),
                body: t.Optional(completeUploadBody),
                response: { 200: completedUploadResponse },
                detail: {
                    tags: ["media"],
                    summary: "Re-validate and complete an upload",
                },
            }
        )
        .delete(
            "/v1/media/uploads/:id",
            async ({ params, request }) => {
                const user = requireSession(await resolveSession(request))
                const row = await loadUploadRow(params.id)
                if (row.userId !== user.id) throw new ApiError("forbidden")

                // The object key comes only from the upload row. Query strings
                // and request bodies are never read as storage paths.
                const store = await storage()
                const deleted = await store.delete(row.bucket as StorageBucket, [
                    row.objectPath,
                ])
                if (!deleted.success) throw new ApiError("internal_error")

                await deleteMediaUpload(row.id, user.id)
                return { upload_id: row.id, deleted: true }
            },
            {
                params: t.Object({ id: t.String() }),
                response: { 200: deleteUploadResponse },
                detail: {
                    tags: ["media"],
                    summary: "Delete an upload",
                },
            }
        )
        .post(
            "/v1/media/uploads/direct",
            async ({ request, set }) => {
                const user = requireSession(await resolveSession(request))
                const form = await parseDirectForm(request)
                const file = form.get("file")
                if (!(file instanceof File)) {
                    validationError("file", "A file field is required")
                }

                const rawPurpose = form.get("purpose")
                const rawBucket = form.get("bucket")
                let purpose: UploadPurpose | null = null
                if (typeof rawPurpose === "string" && rawPurpose.length > 0) {
                    if (!isUploadPurpose(rawPurpose)) {
                        validationError("purpose", `Unsupported upload purpose: ${rawPurpose}`)
                    }
                    purpose = rawPurpose as UploadPurpose
                } else if (typeof rawBucket === "string" && rawBucket.length > 0) {
                    purpose = purposeForBucket(rawBucket)
                    if (!purpose) {
                        validationError("purpose", `Unsupported upload bucket: ${rawBucket}`)
                    }
                }
                if (!purpose) validationError("purpose", "An upload purpose is required")

                if (file.size > DIRECT_UPLOAD_MAX_BYTES) {
                    throw new ApiError("payload_too_large")
                }

                const bucket = bucketForPurpose(purpose)
                const validation = await validateFile(file, bucket)
                if (!validation.valid || !validation.contentType) {
                    validationError("file", validation.error ?? "File validation failed")
                }

                const rawCafeId = form.get("cafe_id") ?? form.get("cafeId")
                const cafeId = typeof rawCafeId === "string" ? rawCafeId : undefined
                const path = buildObjectPath(user.id, file.name, cafeId)
                const store = await storage()
                const result = await store.upload(bucket, path, file, {
                    contentType: validation.contentType,
                })
                if (!result.success) throw new ApiError("internal_error")

                const config = BUCKET_CONFIGS[bucket]
                const publicUrl = config.isPublic
                    ? result.url ?? store.getPublicUrl(bucket, path)
                    : null
                const now = new Date()
                const row = await createMediaUpload({
                    userId: user.id,
                    purpose,
                    bucket,
                    objectPath: path,
                    filename: file.name,
                    declaredContentType: validation.contentType,
                    declaredSize: file.size,
                    actualContentType: validation.contentType,
                    actualSize: file.size,
                    status: "ready",
                    publicUrl,
                    expiresAt: now,
                    completedAt: now,
                })

                set.status = 200
                return {
                    upload_id: row.id,
                    status: "ready",
                    object_key: fullObjectKey(bucket, path),
                    public_url: publicUrl,
                    content_type: validation.contentType,
                    size: file.size,
                }
            },
            {
                parse: "none",
                response: { 200: completedUploadResponse },
                detail: {
                    tags: ["media"],
                    summary: "Direct multipart upload for small files",
                    "x-request-body": {
                        contentType: "multipart/form-data",
                        required: true,
                        schema: {
                            type: "object",
                            required: ["file"],
                            properties: {
                                file: { type: "string", format: "binary" },
                                purpose: { type: "string" },
                                bucket: { type: "string" },
                                cafe_id: { type: "string" },
                                cafeId: { type: "string" },
                            },
                        },
                    },
                },
            }
        )
}

export {
    DIRECT_UPLOAD_MAX_BYTES,
    PRESIGNED_UPLOAD_TTL_SECONDS,
    UPLOAD_PURPOSES,
    acceptedTypesForPurpose,
} from "./purposes"
export type { MediaObjectStorage } from "./storage"
