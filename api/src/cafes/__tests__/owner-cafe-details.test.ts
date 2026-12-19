import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { localDatabaseUrl } from "../../__tests__/support"
import type { MediaObjectStorage } from "../../media"

setDefaultTimeout(20_000)

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

async function reachable(url: string | null): Promise<string | null> {
    if (!url) return null
    try {
        const database = new URL(url).pathname.replace(/^\//, "")
        if (database === "groundsph") return null
    } catch {
        return null
    }
    const client = new Client({ connectionString: url, connectionTimeoutMillis: 2000 })
    try {
        await client.connect()
        await client.query("SELECT 1 FROM cafes LIMIT 0")
        await client.query("SELECT 1 FROM media_uploads LIMIT 0")
        await client.query("SELECT 1 FROM cafe_stories LIMIT 0")
        return url
    } catch {
        return null
    } finally {
        await client.end().catch(() => {})
    }
}

const liveDatabaseUrl = await reachable(localDatabaseUrl())
if (liveDatabaseUrl) process.env.DATABASE_URL = liveDatabaseUrl

const { createApp } = await import("../../app")

class MemoryStorage implements MediaObjectStorage {
    readonly deleted: Array<{ bucket: string; paths: string[] }> = []
    async createPresignedUploadUrl() {
        return { success: true, signedUrl: "https://r2.test/upload" }
    }
    async head() {
        return { success: true, exists: true, size: 1, contentType: "image/png" }
    }
    async readPrefix() {
        return { success: true, bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]) }
    }
    async upload() {
        return { success: true }
    }
    async delete(bucket: string, paths: string[]) {
        this.deleted.push({ bucket, paths: [...paths] })
        return { success: true, deleted: paths.length }
    }
    getPublicUrl(bucket: string, path: string) {
        return `https://cdn.test/${bucket}/${path}`
    }
}

type Role = "user" | "writer" | "moderator" | "admin"
const roles = new Map<string, Role>()

function buildApp(storage: MemoryStorage) {
    return createApp({
        allowedOrigins: ["https://grounds.ph"],
        storage,
        resolveSession: async (request: Request) => {
            const userId = request.headers.get("x-test-user")
            if (!userId) return null
            return {
                id: `session-${userId}`,
                userId,
                expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                user: {
                    id: userId,
                    email: `${userId}@example.test`,
                    name: "Owner Test",
                    image: null,
                },
            }
        },
        identity: {
            loadProfile: async (userId: string) => ({
                id: userId,
                username: `owner_${userId.replace(/-/g, "").slice(-12)}`,
                role: roles.get(userId) ?? "user",
                isPrivate: false,
                profileCompleted: true,
                moderatorRegions: [],
            }),
        },
    })
}

type App = ReturnType<typeof buildApp>

async function withClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({ connectionString: liveDatabaseUrl! })
    await client.connect()
    try {
        return await fn(client)
    } finally {
        await client.end().catch(() => {})
    }
}

const createdUserIds: string[] = []
const createdCafeIds: string[] = []
const createdUploadIds: string[] = []

async function createUser(label = "owner", role: Role = "user"): Promise<string> {
    const id = randomUUID()
    roles.set(id, role)
    createdUserIds.push(id)
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO "user"
                (id, name, email, username, role, is_private, profile_completed, moderator_regions)
             VALUES ($1, $2, $3, $4, $5, false, true, '{}')`,
            [
                id,
                `${label} ${id.slice(0, 6)}`,
                `${label}-${id}@example.test`,
                `owner_details_${id.replace(/-/g, "").slice(-12)}`,
                role,
            ],
        )
    })
    return id
}

async function createCafe(options: {
    ownerIds?: string[]
    slug?: string
    thumbnail?: string | null
    gallery?: string[] | null
    badgeStampUrl?: string | null
} = {}): Promise<{ id: string; slug: string }> {
    const id = randomUUID()
    const slug = options.slug ?? `owner-details-${id.slice(0, 8)}`
    createdCafeIds.push(id)
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafes
                (id, name, slug, description, address_display, city_municipality, province, region,
                 price_level, owner_ids, thumbnail, gallery, badge_stamp_url,
                 is_published, is_active, is_verified, is_claimed, is_test)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'mid', $9::uuid[], $10, $11::text[], $12,
                     true, true, false, false, false)`,
            [
                id,
                `Cafe ${slug}`,
                slug,
                null,
                "123 Test Street",
                "Cebu City",
                "Cebu",
                "Central Visayas",
                options.ownerIds ?? [],
                options.thumbnail === undefined ? null : options.thumbnail,
                options.gallery === undefined ? null : options.gallery,
                options.badgeStampUrl ?? null,
            ],
        )
    })
    return { id, slug }
}

async function createUpload(input: {
    userId: string
    cafeId?: string
    purpose?: string
    bucket?: string
    ext?: string
    publicUrl?: string | null
    status?: "ready" | "pending"
}): Promise<{ id: string; publicUrl: string | null; objectPath: string }> {
    const id = randomUUID()
    const bucket = input.bucket ?? "cafes"
    const purpose = input.purpose ?? "cafe_photo"
    const ext = input.ext ?? "webp"
    const objectPath = `${input.cafeId ?? input.userId}/${id}.${ext}`
    const publicUrl =
        input.publicUrl === undefined
            ? `https://cdn.test/${bucket}/${objectPath}`
            : input.publicUrl
    const status = input.status ?? "ready"
    createdUploadIds.push(id)
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO media_uploads
                (id, user_id, purpose, bucket, object_path, filename,
                 declared_content_type, declared_size, actual_content_type, actual_size,
                 status, public_url, expires_at, completed_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 10, $7, $8, $9, $10, $11, $12)`,
            [
                id,
                input.userId,
                purpose,
                bucket,
                objectPath,
                `photo.${ext}`,
                bucket === "badges" ? "image/png" : "image/webp",
                status === "ready" ? 10 : null,
                status,
                publicUrl,
                new Date(Date.now() + 60 * 60 * 1000),
                status === "ready" ? new Date() : null,
            ],
        )
    })
    return { id, publicUrl, objectPath }
}

afterEach(async () => {
    if (!liveDatabaseUrl) return
    await withClient(async (client) => {
        if (createdUploadIds.length > 0) {
            await client.query("DELETE FROM media_uploads WHERE id = ANY($1::uuid[])", [
                createdUploadIds.splice(0),
            ])
        }
        if (createdCafeIds.length > 0) {
            await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [
                createdCafeIds.splice(0),
            ])
        }
        if (createdUserIds.length > 0) {
            await client.query("DELETE FROM system_logs WHERE user_id = ANY($1::uuid[])", [
                createdUserIds,
            ])
            await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [
                createdUserIds.splice(0),
            ])
        }
    })
    roles.clear()
})

interface ApiResponse {
    status: number
    json: any
    text: string
}

async function request(
    app: App,
    method: string,
    path: string,
    userId?: string,
    body?: unknown,
): Promise<ApiResponse> {
    const headers = new Headers()
    if (userId) headers.set("x-test-user", userId)
    if (body !== undefined) headers.set("content-type", "application/json")
    const response = await app.handle(
        new Request(`http://localhost${path}`, {
            method,
            headers,
            body: body === undefined ? undefined : JSON.stringify(body),
        }),
    )
    const text = await response.text()
    let json: unknown = null
    try {
        json = JSON.parse(text)
    } catch {
        json = null
    }
    return { status: response.status, json, text }
}

async function cafeRow(cafeId: string): Promise<Record<string, any>> {
    return withClient(async (client) => {
        const result = await client.query("SELECT * FROM cafes WHERE id = $1 LIMIT 1", [cafeId])
        return result.rows[0]
    })
}

describe.skipIf(liveDatabaseUrl === null)("owner cafe details", () => {
    test("an owner edits their own cafe and is refused a cafe they do not own", async () => {
        const storage = new MemoryStorage()
        const app = buildApp(storage)
        const owner = await createUser("owner")
        const other = await createUser("other")
        const cafe = await createCafe({ ownerIds: [owner] })
        const otherCafe = await createCafe({ ownerIds: [other] })

        const me = await request(app, "GET", "/v1/me/cafes", owner)
        expect(me.status).toBe(200)
        expect(me.json.data.map((c: any) => c.id)).toContain(cafe.id)
        expect(me.json.data.map((c: any) => c.id)).not.toContain(otherCafe.id)

        expect((await request(app, "GET", "/v1/me/cafes")).status).toBe(401)

        const manage = await request(app, "GET", `/v1/cafes/${cafe.slug}/manage`, owner)
        expect(manage.status).toBe(200)
        expect(manage.json.cafe.id).toBe(cafe.id)

        const refusedManage = await request(app, "GET", `/v1/cafes/${cafe.slug}/manage`, other)
        expect(refusedManage.status).toBe(403)
        expect(refusedManage.json.error.code).toBe("forbidden")

        const edited = await request(app, "PATCH", `/v1/cafes/${cafe.slug}`, owner, {
            name: "Renamed Cafe",
            description: "New description",
            has_wifi: true,
            payment_methods: "credit_card, GCash",
        })
        expect(edited.status).toBe(200)
        expect(edited.json.success).toBe(true)
        const stored = await cafeRow(cafe.id)
        expect(stored.name).toBe("Renamed Cafe")
        expect(stored.description).toBe("New description")
        expect(stored.has_wifi).toBe(true)
        expect(stored.payment_methods).toBe("card, gcash")

        const refusedEdit = await request(app, "PATCH", `/v1/cafes/${cafe.slug}`, other, {
            name: "Hijacked",
        })
        expect(refusedEdit.status).toBe(403)
        expect(refusedEdit.json.error.code).toBe("forbidden")
        expect((await cafeRow(cafe.id)).name).toBe("Renamed Cafe")
        expect((await request(app, "PATCH", `/v1/cafes/${cafe.slug}`, undefined, { name: "Nope" })).status).toBe(401)
    })

    test("an owner cannot change fields outside the allowlist while staff can", async () => {
        const storage = new MemoryStorage()
        const app = buildApp(storage)
        const owner = await createUser("owner")
        const admin = await createUser("admin", "admin")
        const cafe = await createCafe({ ownerIds: [owner] })

        for (const payload of [
            { is_verified: true },
            { is_claimed: true },
            { is_published: false },
            { is_active: false },
            { is_test: true },
            { owner_ids: [owner] },
            { slug: "hijacked-slug" },
            { arbitrary_column: "x" },
            { isVerified: true },
            { ownerIds: [owner] },
        ]) {
            const refused = await request(app, "PATCH", `/v1/cafes/${cafe.slug}`, owner, payload)
            expect(refused.status).toBe(422)
            expect(refused.json.error.code).toBe("validation_failed")
        }
        const unchanged = await cafeRow(cafe.id)
        expect(unchanged.is_verified).toBe(false)
        expect(unchanged.is_claimed).toBe(false)
        expect(unchanged.is_published).toBe(true)
        expect(unchanged.is_active).toBe(true)
        expect(unchanged.is_test).toBe(false)

        const staffEdit = await request(app, "PATCH", `/v1/cafes/${cafe.slug}`, admin, {
            is_verified: true,
            is_claimed: true,
            is_published: false,
            is_active: false,
            is_test: true,
            owner_ids: [owner, admin],
            slug: `${cafe.slug}-staff`,
        })
        expect(staffEdit.status).toBe(200)
        const after = await cafeRow(cafe.id)
        expect(after.is_verified).toBe(true)
        expect(after.is_claimed).toBe(true)
        expect(after.is_published).toBe(false)
        expect(after.is_active).toBe(false)
        expect(after.is_test).toBe(true)
        expect(after.owner_ids).toContain(admin)
        expect(after.slug).toBe(`${cafe.slug}-staff`)
    })

    test("image deletion takes an upload row identifier and refuses URLs and foreign images", async () => {
        const storage = new MemoryStorage()
        const app = buildApp(storage)
        const owner = await createUser("owner")
        const other = await createUser("other")
        const cafe = await createCafe({ ownerIds: [owner] })
        const otherCafe = await createCafe({ ownerIds: [other] })

        const thumbnail = await createUpload({ userId: owner, cafeId: cafe.id })
        const galleryOne = await createUpload({ userId: owner, cafeId: cafe.id })
        const galleryTwo = await createUpload({ userId: owner, cafeId: cafe.id })
        const foreign = await createUpload({ userId: other, cafeId: otherCafe.id })

        const put = await request(app, "PUT", `/v1/cafes/${cafe.slug}/images`, owner, {
            thumbnail_upload_id: thumbnail.id,
            gallery_upload_ids: [galleryOne.id, galleryTwo.id],
        })
        expect(put.status).toBe(200)
        const afterPut = await cafeRow(cafe.id)
        expect(afterPut.thumbnail).toBe(thumbnail.publicUrl)
        expect(afterPut.gallery).toEqual([galleryOne.publicUrl, galleryTwo.publicUrl])

        const byUrl = await request(app, "DELETE", `/v1/cafes/${cafe.slug}/images`, owner, {
            image_upload_id: galleryOne.publicUrl,
        })
        expect(byUrl.status).toBe(422)
        expect(byUrl.json.error.code).toBe("validation_failed")
        expect(storage.deleted).toHaveLength(0)

        const barePath = await request(app, "DELETE", `/v1/cafes/${cafe.slug}/images`, owner, {
            image_upload_id: `${cafe.id}/photo.webp`,
        })
        expect(barePath.status).toBe(422)
        expect(storage.deleted).toHaveLength(0)

        const notInSet = await request(app, "DELETE", `/v1/cafes/${cafe.slug}/images`, owner, {
            image_upload_id: foreign.id,
        })
        expect(notInSet.status).toBe(403)
        expect(storage.deleted).toHaveLength(0)

        const removed = await request(app, "DELETE", `/v1/cafes/${cafe.slug}/images`, owner, {
            image_upload_id: galleryOne.id,
        })
        expect(removed.status).toBe(200)
        expect(removed.json.deleted).toBe(true)
        expect(storage.deleted).toEqual([
            { bucket: "cafes", paths: [galleryOne.objectPath] },
        ])
        const afterDelete = await cafeRow(cafe.id)
        expect(afterDelete.gallery).toEqual([galleryTwo.publicUrl])
        expect(afterDelete.thumbnail).toBe(thumbnail.publicUrl)

        const refusedQueryUrl = await request(
            app,
            "DELETE",
            `/v1/cafes/${cafe.slug}/images?image_upload_id=${encodeURIComponent(thumbnail.publicUrl!)}`,
            owner,
        )
        expect(refusedQueryUrl.status).toBe(422)
        expect(storage.deleted).toHaveLength(1)

        const removeThumbnail = await request(
            app,
            "DELETE",
            `/v1/cafes/${cafe.slug}/images?image_upload_id=${thumbnail.id}`,
            owner,
        )
        expect(removeThumbnail.status).toBe(200)
        expect(storage.deleted).toEqual([
            { bucket: "cafes", paths: [galleryOne.objectPath] },
            { bucket: "cafes", paths: [thumbnail.objectPath] },
        ])
        expect((await cafeRow(cafe.id)).thumbnail).toBeNull()

        const refused = await request(app, "DELETE", `/v1/cafes/${cafe.slug}/images`, other, {
            image_upload_id: galleryTwo.id,
        })
        expect(refused.status).toBe(403)
    })

    test("story and badge stamp can be set and removed by owner and staff", async () => {
        const storage = new MemoryStorage()
        const app = buildApp(storage)
        const owner = await createUser("owner")
        const other = await createUser("other")
        const admin = await createUser("admin", "admin")
        const cafe = await createCafe({ ownerIds: [owner] })

        const setStory = await request(app, "PUT", `/v1/cafes/${cafe.slug}/story`, owner, {
            content: "Our story",
        })
        expect(setStory.status).toBe(200)
        const manageWithStory = await request(app, "GET", `/v1/cafes/${cafe.slug}/manage`, owner)
        expect(manageWithStory.json.cafe.story.content).toBe("Our story")

        expect(
            (await request(app, "PUT", `/v1/cafes/${cafe.slug}/story`, other, { content: "Nope" })).status,
        ).toBe(403)

        const clearStory = await request(app, "DELETE", `/v1/cafes/${cafe.slug}/story`, owner)
        expect(clearStory.status).toBe(200)
        const manageNoStory = await request(app, "GET", `/v1/cafes/${cafe.slug}/manage`, owner)
        expect(manageNoStory.json.cafe.story).toBeNull()

        const staffStory = await request(app, "PUT", `/v1/cafes/${cafe.slug}/story`, admin, {
            content: "Staff story",
        })
        expect(staffStory.status).toBe(200)
        expect(
            (await request(app, "GET", `/v1/cafes/${cafe.slug}/manage`, owner)).json.cafe.story.content,
        ).toBe("Staff story")

        const stampUpload = await createUpload({
            userId: owner,
            cafeId: cafe.id,
            purpose: "badge_stamp",
            bucket: "badges",
            ext: "png",
        })
        const setStamp = await request(app, "PUT", `/v1/cafes/${cafe.slug}/badge-stamp`, owner, {
            image_upload_id: stampUpload.id,
        })
        expect(setStamp.status).toBe(200)
        expect((await cafeRow(cafe.id)).badge_stamp_url).toBe(stampUpload.publicUrl)

        expect(
            (await request(app, "PUT", `/v1/cafes/${cafe.slug}/badge-stamp`, other, {
                image_upload_id: stampUpload.id,
            })).status,
        ).toBe(403)

        const removeStamp = await request(app, "DELETE", `/v1/cafes/${cafe.slug}/badge-stamp`, owner)
        expect(removeStamp.status).toBe(200)
        expect(removeStamp.json.deleted).toBe(true)
        expect(storage.deleted).toEqual([{ bucket: "badges", paths: [stampUpload.objectPath] }])
        expect((await cafeRow(cafe.id)).badge_stamp_url).toBeNull()

        const staffUpload = await createUpload({
            userId: admin,
            cafeId: cafe.id,
            purpose: "badge_stamp",
            bucket: "badges",
            ext: "png",
        })
        const staffStamp = await request(app, "PUT", `/v1/cafes/${cafe.slug}/badge-stamp`, admin, {
            image_upload_id: staffUpload.id,
        })
        expect(staffStamp.status).toBe(200)
        expect((await cafeRow(cafe.id)).badge_stamp_url).toBe(staffUpload.publicUrl)
        expect(
            (await request(app, "DELETE", `/v1/cafes/${cafe.slug}/badge-stamp`, admin)).status,
        ).toBe(200)
        expect((await cafeRow(cafe.id)).badge_stamp_url).toBeNull()
    })
})
