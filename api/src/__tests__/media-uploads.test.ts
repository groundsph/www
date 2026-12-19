import { afterEach, describe, expect, test } from "bun:test"
import crypto from "node:crypto"
import { Client } from "pg"
import { createApp } from "../app"
import {
    DIRECT_UPLOAD_MAX_BYTES,
    PRESIGNED_UPLOAD_TTL_SECONDS,
    UPLOAD_PURPOSES,
    acceptedTypesForPurpose,
    type MediaObjectStorage,
} from "../media"

type ErrorEnvelope = {
    error: {
        code: string
        message: string
        details: Record<string, unknown>
        retryable: boolean
    }
    request_id: string
    server_time: string
}

const PNG_BYTES = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0,
])
const JPEG_BYTES = new Uint8Array([
    0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0, 0, 0, 0,
])

function ftypBytes(majorBrand: string, compatibleBrand = "mif1"): Uint8Array {
    const bytes = new Uint8Array(24)
    bytes[3] = 0x18
    bytes.set([0x66, 0x74, 0x79, 0x70], 4)
    bytes.set(
        Array.from(majorBrand, (char) => char.charCodeAt(0)),
        8
    )
    bytes.set(
        Array.from(compatibleBrand, (char) => char.charCodeAt(0)),
        16
    )
    return bytes
}

const HEIC_BYTES = ftypBytes("heic", "mif1")
const HEIF_BYTES = ftypBytes("mif1", "mif1")

class MemoryMediaStorage implements MediaObjectStorage {
    readonly objects = new Map<string, { bytes: Uint8Array; contentType: string }>()
    readonly presignCalls: Array<{
        bucket: string
        path: string
        contentType: string
        expiresIn: number
    }> = []
    readonly uploadCalls: Array<{ bucket: string; path: string; contentType: string }> = []
    readonly deleteCalls: Array<{ bucket: string; paths: string[] }> = []

    private key(bucket: string, path: string): string {
        return `${bucket}/${path}`
    }

    putForTest(bucket: string, path: string, bytes: Uint8Array, contentType: string): void {
        this.objects.set(this.key(bucket, path), { bytes, contentType })
    }

    async createPresignedUploadUrl(
        bucket: string,
        path: string,
        options: { contentType: string; expiresIn: number }
    ) {
        this.presignCalls.push({
            bucket,
            path,
            contentType: options.contentType,
            expiresIn: options.expiresIn,
        })
        return {
            success: true,
            signedUrl: `https://r2.test/${bucket}/${path}?X-Amz-Expires=${options.expiresIn}&X-Amz-Signature=test`,
            headers: { "content-type": options.contentType },
            expiresAt: new Date(Date.now() + options.expiresIn * 1000),
        }
    }

    async head(bucket: string, path: string) {
        const object = this.objects.get(this.key(bucket, path))
        if (!object) return { success: true, exists: false }
        return {
            success: true,
            exists: true,
            size: object.bytes.length,
            contentType: object.contentType,
        }
    }

    async readPrefix(bucket: string, path: string, maxBytes: number) {
        const object = this.objects.get(this.key(bucket, path))
        if (!object) return { success: false, error: "not found" }
        return { success: true, bytes: object.bytes.slice(0, maxBytes) }
    }

    async upload(
        bucket: string,
        path: string,
        file: File | Blob | Buffer,
        options?: { contentType?: string }
    ) {
        const bytes =
            file instanceof Blob
                ? new Uint8Array(await file.arrayBuffer())
                : new Uint8Array(file)
        const contentType =
            options?.contentType ??
            (file instanceof File ? file.type : "application/octet-stream")
        this.uploadCalls.push({ bucket, path, contentType })
        this.putForTest(bucket, path, bytes, contentType)
        return {
            success: true,
            path,
            url: this.getPublicUrl(bucket, path),
        }
    }

    async delete(bucket: string, paths: string[]) {
        this.deleteCalls.push({ bucket, paths: [...paths] })
        for (const path of paths) this.objects.delete(this.key(bucket, path))
        return { success: true, deleted: paths.length }
    }

    getPublicUrl(bucket: string, path: string): string {
        return `https://cdn.test/${bucket}/${path}`
    }
}

async function databaseIsReachable(): Promise<boolean> {
    if (!process.env.DATABASE_URL) return false
    const client = new Client({
        connectionString: process.env.DATABASE_URL,
        connectionTimeoutMillis: 1500,
    })
    try {
        await client.connect()
        await client.query("SELECT 1")
        return true
    } catch {
        return false
    } finally {
        await client.end().catch(() => {})
    }
}

const hasDatabase = await databaseIsReachable()
const createdUserIds: string[] = []

async function withClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({ connectionString: process.env.DATABASE_URL })
    await client.connect()
    try {
        return await fn(client)
    } finally {
        await client.end().catch(() => {})
    }
}

async function createTestUser(label: string): Promise<string> {
    const id = crypto.randomUUID()
    await withClient(async (client) => {
        await client.query(
            "INSERT INTO \"user\" (id, name, email) VALUES ($1, $2, $3)",
            [id, label, `${label}-${id}@example.test`]
        )
    })
    createdUserIds.push(id)
    return id
}

async function getUploadRow(id: string): Promise<Record<string, unknown> | null> {
    return withClient(async (client) => {
        const result = await client.query(
            "SELECT * FROM media_uploads WHERE id = $1 LIMIT 1",
            [id]
        )
        return result.rows[0] ?? null
    })
}

function buildApp(storage: MemoryMediaStorage) {
    return createApp({
        resolveSession: async (request) => {
            const id = request.headers.get("x-test-user")
            return id ? { id } : null
        },
        storage,
    })
}

async function createUpload(
    app: ReturnType<typeof createApp>,
    userId: string,
    body: Record<string, unknown> = {},
    extraHeaders: Record<string, string> = {}
) {
    const payload = {
        purpose: "cafe_photo",
        filename: "cover.png",
        content_type: "image/png",
        size: PNG_BYTES.length,
        ...body,
    }
    const response = await app.handle(
        new Request("http://localhost/v1/media/uploads", {
            method: "POST",
            headers: {
                "content-type": "application/json",
                "x-test-user": userId,
                ...extraHeaders,
            },
            body: JSON.stringify(payload),
        })
    )
    return { response, json: (await response.json()) as Record<string, unknown> }
}

function objectPathFromKey(objectKey: string): { bucket: string; path: string } {
    const slash = objectKey.indexOf("/")
    return { bucket: objectKey.slice(0, slash), path: objectKey.slice(slash + 1) }
}

afterEach(async () => {
    if (createdUserIds.length === 0) return
    await withClient(async (client) => {
        await client.query("DELETE FROM media_uploads WHERE user_id = ANY($1::uuid[])", [
            createdUserIds,
        ])
        await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [
            createdUserIds,
        ])
    })
    createdUserIds.length = 0
})

describe("upload purpose declarations", () => {
    test("the accepted-type lists include HEIC/HEIF originals and are enforced per purpose", () => {
        expect(UPLOAD_PURPOSES.cafe_photo.bucket).toBe("cafes")
        expect(acceptedTypesForPurpose("cafe_photo")).toEqual(
            expect.arrayContaining([
                "image/jpeg",
                "image/png",
                "image/webp",
                "image/heic",
                "image/heif",
            ])
        )
        expect(acceptedTypesForPurpose("cafe_photo")).not.toContain("image/svg+xml")
        expect(acceptedTypesForPurpose("claim_proof")).toEqual(
            expect.arrayContaining(["application/pdf", "image/heic", "image/heif"])
        )
        expect(DIRECT_UPLOAD_MAX_BYTES).toBe(1024 * 1024)
        expect(PRESIGNED_UPLOAD_TTL_SECONDS).toBeGreaterThan(0)
        expect(PRESIGNED_UPLOAD_TTL_SECONDS).toBeLessThanOrEqual(15 * 60)
    })
})

describe.skipIf(!hasDatabase)("presigned direct-to-R2 uploads", () => {
    test("an upload request returns a short-lived presigned address and identifier without receiving the bytes", async () => {
        const storage = new MemoryMediaStorage()
        const app = buildApp(storage)
        const userId = await createTestUser("uploader")

        const before = Date.now()
        const { response, json } = await createUpload(app, userId)
        expect(response.status).toBe(201)

        expect(typeof json.upload_id).toBe("string")
        expect(json.method).toBe("PUT")
        expect(typeof json.url).toBe("string")
        expect(json.url).toContain(`X-Amz-Expires=${PRESIGNED_UPLOAD_TTL_SECONDS}`)
        expect(json.url).toContain("r2.test/cafes/")
        expect(json.headers).toEqual({ "content-type": "image/png" })
        expect(json.max_bytes).toBe(5 * 1024 * 1024)
        expect(Array.isArray(json.accepted_content_types)).toBe(true)
        expect(json.accepted_content_types).toContain("image/heic")

        const expiresAt = Date.parse(String(json.expires_at))
        expect(expiresAt).toBeGreaterThanOrEqual(before + PRESIGNED_UPLOAD_TTL_SECONDS * 1000 - 2000)
        expect(expiresAt).toBeLessThanOrEqual(Date.now() + PRESIGNED_UPLOAD_TTL_SECONDS * 1000 + 2000)

        expect(storage.presignCalls).toHaveLength(1)
        expect(storage.presignCalls[0].expiresIn).toBe(PRESIGNED_UPLOAD_TTL_SECONDS)
        expect(storage.uploadCalls).toHaveLength(0)

        const { bucket, path } = objectPathFromKey(String(json.object_key))
        expect(bucket).toBe("cafes")
        expect(path.startsWith(`${userId}/`)).toBe(true)

        const row = await getUploadRow(String(json.upload_id))
        expect(row?.user_id).toBe(userId)
        expect(row?.bucket).toBe("cafes")
        expect(row?.object_path).toBe(path)
        expect(row?.status).toBe("pending")
    })

    test("completion re-reads the stored object and accepts a matching object", async () => {
        const storage = new MemoryMediaStorage()
        const app = buildApp(storage)
        const userId = await createTestUser("completer")

        const created = await createUpload(app, userId)
        expect(created.response.status).toBe(201)
        const uploadId = String(created.json.upload_id)
        const { bucket, path } = objectPathFromKey(String(created.json.object_key))
        storage.putForTest(bucket, path, PNG_BYTES, "image/png")

        const completed = await app.handle(
            new Request(`http://localhost/v1/media/uploads/${uploadId}/complete`, {
                method: "POST",
                headers: { "x-test-user": userId },
            })
        )
        expect(completed.status).toBe(200)
        const body = (await completed.json()) as Record<string, unknown>
        expect(body.upload_id).toBe(uploadId)
        expect(body.status).toBe("ready")
        expect(body.object_key).toBe(created.json.object_key)
        expect(body.public_url).toBe(`https://cdn.test/${bucket}/${path}`)
        expect(body.content_type).toBe("image/png")
        expect(body.size).toBe(PNG_BYTES.length)

        const row = await getUploadRow(uploadId)
        expect(row?.status).toBe("ready")
        expect(row?.actual_size).toBe(PNG_BYTES.length)
        expect(row?.actual_content_type).toBe("image/png")
        expect(row?.completed_at).toBeTruthy()
    })

    test("completion rejects a size that does not match the declaration", async () => {
        const storage = new MemoryMediaStorage()
        const app = buildApp(storage)
        const userId = await createTestUser("size-mismatch")

        const created = await createUpload(app, userId)
        const uploadId = String(created.json.upload_id)
        const { bucket, path } = objectPathFromKey(String(created.json.object_key))
        storage.putForTest(bucket, path, PNG_BYTES.slice(0, 12), "image/png")

        const response = await app.handle(
            new Request(`http://localhost/v1/media/uploads/${uploadId}/complete`, {
                method: "POST",
                headers: { "x-test-user": userId },
            })
        )
        expect(response.status).toBe(422)
        const body = (await response.json()) as ErrorEnvelope
        expect(body.error.code).toBe("validation_failed")
        expect(body.error.details.field).toBe("size")

        const row = await getUploadRow(uploadId)
        expect(row?.status).toBe("pending")
    })

    test("completion rejects a stored content type that differs from the declaration", async () => {
        const storage = new MemoryMediaStorage()
        const app = buildApp(storage)
        const userId = await createTestUser("type-mismatch")

        const created = await createUpload(app, userId)
        const uploadId = String(created.json.upload_id)
        const { bucket, path } = objectPathFromKey(String(created.json.object_key))
        storage.putForTest(bucket, path, PNG_BYTES, "image/jpeg")

        const response = await app.handle(
            new Request(`http://localhost/v1/media/uploads/${uploadId}/complete`, {
                method: "POST",
                headers: { "x-test-user": userId },
            })
        )
        expect(response.status).toBe(422)
        const body = (await response.json()) as ErrorEnvelope
        expect(body.error.code).toBe("validation_failed")
        expect(body.error.details.field).toBe("content_type")
    })

    test("completion rejects magic bytes that do not match the declaration", async () => {
        const storage = new MemoryMediaStorage()
        const app = buildApp(storage)
        const userId = await createTestUser("magic-mismatch")
        const text = new TextEncoder().encode("not an image at all!")

        const created = await createUpload(app, userId, {
            filename: "cover.png",
            content_type: "image/png",
            size: text.length,
        })
        expect(created.response.status).toBe(201)
        const uploadId = String(created.json.upload_id)
        const { bucket, path } = objectPathFromKey(String(created.json.object_key))
        storage.putForTest(bucket, path, text, "image/png")

        const response = await app.handle(
            new Request(`http://localhost/v1/media/uploads/${uploadId}/complete`, {
                method: "POST",
                headers: { "x-test-user": userId },
            })
        )
        expect(response.status).toBe(422)
        const body = (await response.json()) as ErrorEnvelope
        expect(body.error.code).toBe("validation_failed")
        expect(body.error.details.field).toBe("magic_bytes")
    })

    test("rejects an object whose bytes do not match its extension", async () => {
        const storage = new MemoryMediaStorage()
        const app = buildApp(storage)
        const userId = await createTestUser("extension-mismatch")

        const created = await createUpload(app, userId, {
            filename: "cover.png",
            content_type: "image/png",
            size: JPEG_BYTES.length,
        })
        expect(created.response.status).toBe(201)
        const uploadId = String(created.json.upload_id)
        const { bucket, path } = objectPathFromKey(String(created.json.object_key))
        // Simulate an attacker uploading JPEG bytes through a PUT whose stored
        // metadata still claims the declared PNG type.
        storage.putForTest(bucket, path, JPEG_BYTES, "image/png")

        const response = await app.handle(
            new Request(`http://localhost/v1/media/uploads/${uploadId}/complete`, {
                method: "POST",
                headers: { "x-test-user": userId },
            })
        )
        expect(response.status).toBe(422)
        const body = (await response.json()) as ErrorEnvelope
        expect(body.error.code).toBe("validation_failed")
        expect(body.error.details.field).toBe("extension")
    })

    test("completion accepts HEIC and HEIF originals from the iOS photo picker", async () => {
        const storage = new MemoryMediaStorage()
        const app = buildApp(storage)
        const userId = await createTestUser("ios-heic")

        for (const [filename, contentType, bytes] of [
            ["IMG_0001.HEIC", "image/heic", HEIC_BYTES],
            ["IMG_0002.heif", "image/heif", HEIF_BYTES],
        ] as const) {
            const created = await createUpload(app, userId, {
                filename,
                content_type: contentType,
                size: bytes.length,
            })
            expect(created.response.status).toBe(201)
            expect(created.json.accepted_content_types).toContain(contentType)
            const uploadId = String(created.json.upload_id)
            const { bucket, path } = objectPathFromKey(String(created.json.object_key))
            storage.putForTest(bucket, path, bytes, contentType)

            const response = await app.handle(
                new Request(`http://localhost/v1/media/uploads/${uploadId}/complete`, {
                    method: "POST",
                    headers: { "x-test-user": userId },
                })
            )
            expect(response.status).toBe(200)
            const body = (await response.json()) as Record<string, unknown>
            expect(body.status).toBe("ready")
            expect(body.content_type).toBe(contentType)
        }
    })

    test("the declared accepted-type list is enforced at request time", async () => {
        const storage = new MemoryMediaStorage()
        const app = buildApp(storage)
        const userId = await createTestUser("accepted-list")

        const svg = await createUpload(app, userId, {
            filename: "cover.svg",
            content_type: "image/svg+xml",
            size: 100,
        })
        expect(svg.response.status).toBe(422)
        expect((svg.json as unknown as ErrorEnvelope).error.code).toBe("validation_failed")

        const extensionMismatch = await createUpload(app, userId, {
            filename: "cover.png",
            content_type: "image/jpeg",
            size: JPEG_BYTES.length,
        })
        expect(extensionMismatch.response.status).toBe(422)
        expect(
            (extensionMismatch.json as unknown as ErrorEnvelope).error.code
        ).toBe("validation_failed")

        const tooLarge = await createUpload(app, userId, {
            filename: "huge.png",
            content_type: "image/png",
            size: 5 * 1024 * 1024 + 1,
        })
        expect(tooLarge.response.status).toBe(422)
        expect((tooLarge.json as unknown as ErrorEnvelope).error.code).toBe("validation_failed")

        expect(storage.presignCalls).toHaveLength(0)
    })

    test("a caller cannot complete an upload that belongs to someone else", async () => {
        const storage = new MemoryMediaStorage()
        const app = buildApp(storage)
        const owner = await createTestUser("owner")
        const other = await createTestUser("other")

        const created = await createUpload(app, owner)
        const uploadId = String(created.json.upload_id)
        const { bucket, path } = objectPathFromKey(String(created.json.object_key))
        storage.putForTest(bucket, path, PNG_BYTES, "image/png")

        const anonymous = await app.handle(
            new Request(`http://localhost/v1/media/uploads/${uploadId}/complete`, {
                method: "POST",
            })
        )
        expect(anonymous.status).toBe(401)
        expect(((await anonymous.json()) as ErrorEnvelope).error.code).toBe("unauthenticated")

        const response = await app.handle(
            new Request(`http://localhost/v1/media/uploads/${uploadId}/complete`, {
                method: "POST",
                headers: { "x-test-user": other },
            })
        )
        expect(response.status).toBe(403)
        expect(((await response.json()) as ErrorEnvelope).error.code).toBe("forbidden")

        const row = await getUploadRow(uploadId)
        expect(row?.status).toBe("pending")
    })

    test("deleting an upload resolves its key from the row, never from a caller-supplied string", async () => {
        const storage = new MemoryMediaStorage()
        const app = buildApp(storage)
        const userId = await createTestUser("deleter")
        const other = await createTestUser("other-deleter")

        const created = await createUpload(app, userId)
        const uploadId = String(created.json.upload_id)
        const { bucket, path } = objectPathFromKey(String(created.json.object_key))
        storage.putForTest(bucket, path, PNG_BYTES, "image/png")

        const forbidden = await app.handle(
            new Request(
                `http://localhost/v1/media/uploads/${uploadId}?key=avatars/evil.png`,
                { method: "DELETE", headers: { "x-test-user": other } }
            )
        )
        expect(forbidden.status).toBe(403)
        expect(storage.deleteCalls).toHaveLength(0)

        const response = await app.handle(
            new Request(
                `http://localhost/v1/media/uploads/${uploadId}?key=avatars/evil.png&path=../../evil.png`,
                {
                    method: "DELETE",
                    headers: {
                        "x-test-user": userId,
                        "content-type": "application/json",
                    },
                    body: JSON.stringify({ object_key: "avatars/evil.png", path: "evil.png" }),
                }
            )
        )
        expect(response.status).toBe(200)
        expect(storage.deleteCalls).toEqual([{ bucket, paths: [path] }])

        const row = await getUploadRow(uploadId)
        expect(row).toBeNull()
    })

    test("the direct multipart path accepts a small file, uses sniffed content type, and rejects files above the ceiling", async () => {
        const storage = new MemoryMediaStorage()
        const app = buildApp(storage)
        const userId = await createTestUser("direct")

        const form = new FormData()
        form.append("purpose", "avatar")
        form.append("file", new File([PNG_BYTES], "avatar.png", { type: "image/png" }))
        const small = await app.handle(
            new Request("http://localhost/v1/media/uploads/direct", {
                method: "POST",
                headers: { "x-test-user": userId },
                body: form,
            })
        )
        expect(small.status).toBe(200)
        const smallBody = (await small.json()) as Record<string, unknown>
        expect(smallBody.status).toBe("ready")
        expect(smallBody.content_type).toBe("image/png")
        expect(smallBody.public_url).toContain("cdn.test/avatars/")
        expect(storage.uploadCalls).toHaveLength(1)
        expect(storage.uploadCalls[0]).toMatchObject({
            bucket: "avatars",
            contentType: "image/png",
        })

        const hugeForm = new FormData()
        hugeForm.append("purpose", "avatar")
        hugeForm.append(
            "file",
            new File(
                [new Uint8Array(DIRECT_UPLOAD_MAX_BYTES + 1)],
                "big.png",
                { type: "image/png" }
            )
        )
        const huge = await app.handle(
            new Request("http://localhost/v1/media/uploads/direct", {
                method: "POST",
                headers: { "x-test-user": userId },
                body: hugeForm,
            })
        )
        expect(huge.status).toBe(413)
        expect(((await huge.json()) as ErrorEnvelope).error.code).toBe("payload_too_large")
        expect(storage.uploadCalls).toHaveLength(1)
    })
    test("an upload creation retried with the same Idempotency-Key replays the original response without a second presign or row", async () => {
        const storage = new MemoryMediaStorage()
        const app = buildApp(storage)
        const userId = await createTestUser("idempotent-upload")
        const key = crypto.randomUUID()

        const first = await createUpload(app, userId, {}, { "idempotency-key": key })
        expect(first.response.status).toBe(201)
        const second = await createUpload(app, userId, {}, { "idempotency-key": key })
        expect(second.response.status).toBe(201)
        expect(second.json).toEqual(first.json)
        expect(storage.presignCalls).toHaveLength(1)

        const rows = await withClient(async (client) => {
            const result = await client.query(
                "SELECT count(*)::int AS count FROM media_uploads WHERE user_id = $1",
                [userId],
            )
            return result.rows[0].count as number
        })
        expect(rows).toBe(1)

        const distinctKey = await createUpload(
            app,
            userId,
            {},
            { "idempotency-key": crypto.randomUUID() },
        )
        expect(distinctKey.response.status).toBe(201)
        expect(distinctKey.json.upload_id).not.toBe(first.json.upload_id)
        expect(storage.presignCalls).toHaveLength(2)
    })

    test("an upload completion retried with the same Idempotency-Key replays the stored result without touching storage", async () => {
        const storage = new MemoryMediaStorage()
        const app = buildApp(storage)
        const userId = await createTestUser("idempotent-complete")
        const created = await createUpload(app, userId)
        const uploadId = String(created.json.upload_id)
        const { bucket, path } = objectPathFromKey(String(created.json.object_key))
        storage.putForTest(bucket, path, PNG_BYTES, "image/png")
        const key = crypto.randomUUID()

        const complete = () =>
            app.handle(
                new Request(`http://localhost/v1/media/uploads/${uploadId}/complete`, {
                    method: "POST",
                    headers: {
                        "x-test-user": userId,
                        "idempotency-key": key,
                    },
                }),
            )

        const first = await complete()
        expect(first.status).toBe(200)
        const firstBody = (await first.json()) as Record<string, unknown>
        expect(firstBody.status).toBe("ready")

        // Replay must come from the stored response, not from re-reading an
        // object that may already have been moved or removed.
        storage.objects.delete(`${bucket}/${path}`)
        const second = await complete()
        expect(second.status).toBe(200)
        expect(await second.json()).toEqual(firstBody)

        const storedKeys = await withClient(async (client) => {
            const result = await client.query(
                "SELECT count(*)::int AS count FROM media_upload_idempotency_keys WHERE user_id = $1 AND idempotency_key = $2",
                [userId, key],
            )
            return result.rows[0].count as number
        })
        expect(storedKeys).toBe(1)
    })

})
