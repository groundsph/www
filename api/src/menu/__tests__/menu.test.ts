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
        await client.query("SELECT 1 FROM cafe_menu_items LIMIT 0")
        await client.query("SELECT 1 FROM menu_item_suggestions LIMIT 0")
        await client.query("SELECT 1 FROM media_uploads LIMIT 0")
        return url
    } catch {
        return null
    } finally {
        await client.end().catch(() => {})
    }
}

const liveDatabaseUrl = await reachable(localDatabaseUrl())
if (liveDatabaseUrl) process.env.DATABASE_URL ??= liveDatabaseUrl
const { createApp } = await import("../../app")

const PNG_BYTES = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0,
])

class MemoryStorage implements MediaObjectStorage {
    private objects = new Map<string, Uint8Array>()

    put(bucket: string, path: string, bytes: Uint8Array): void {
        this.objects.set(`${bucket}/${path}`, bytes)
    }

    async createPresignedUploadUrl() {
        return { success: true, signedUrl: "https://r2.test/put" }
    }

    async head(bucket: string, path: string) {
        const bytes = this.objects.get(`${bucket}/${path}`)
        if (!bytes) return { success: true, exists: false }
        return { success: true, exists: true, size: bytes.length, contentType: "image/png" }
    }

    async readPrefix(bucket: string, path: string, maxBytes: number) {
        const bytes = this.objects.get(`${bucket}/${path}`)
        if (!bytes) return { success: false, error: "not found" }
        return { success: true, bytes: bytes.slice(0, maxBytes) }
    }

    async upload() {
        return { success: true, path: "x", url: "https://cdn.test/x" }
    }

    async delete() {
        return { success: true, deleted: 0 }
    }

    getPublicUrl(bucket: string, path: string) {
        return `https://cdn.test/${bucket}/${path}`
    }
}

const createdCafeIds: string[] = []
const createdUserIds: string[] = []

async function withClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({ connectionString: liveDatabaseUrl! })
    await client.connect()
    try {
        return await fn(client)
    } finally {
        await client.end().catch(() => {})
    }
}

async function cleanup(): Promise<void> {
    if (!liveDatabaseUrl) return
    await withClient(async (client) => {
        const userIds = createdUserIds.splice(0)
        if (userIds.length > 0) {
            await client.query("DELETE FROM system_logs WHERE user_id = ANY($1::uuid[])", [
                userIds,
            ])
            await client.query("DELETE FROM notifications WHERE user_id = ANY($1::uuid[])", [
                userIds,
            ])
        }
        if (createdCafeIds.length > 0) {
            await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [
                createdCafeIds.splice(0),
            ])
        }
        if (userIds.length > 0) {
            await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [userIds])
        }
    })
}

afterEach(cleanup)

async function createUser(role = "user", label = "menu"): Promise<string> {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO "user" (id, name, email, role) VALUES ($1, $2, $3, $4)`,
            [id, `${label} ${id.slice(0, 6)}`, `${label}-${id}@example.test`, role],
        )
    })
    createdUserIds.push(id)
    return id
}

interface CafeFixture {
    id: string
    slug: string
}

async function createCafe(
    options: { ownerIds?: string[]; priceLevel?: string } = {},
): Promise<CafeFixture> {
    const id = randomUUID()
    const slug = `menu-test-${id.slice(0, 8)}`
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafes
                (id, name, slug, address_display, city_municipality, province, region, price_level, owner_ids, is_published, is_active, is_test)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::uuid[], true, true, false)`,
            [
                id,
                `Cafe ${slug}`,
                slug,
                "123 Test Street",
                "Cebu City",
                "Cebu",
                "Central Visayas",
                options.priceLevel ?? "budget",
                options.ownerIds ?? [],
            ],
        )
    })
    createdCafeIds.push(id)
    return { id, slug }
}

async function seedMenuItem(
    cafeId: string,
    item: { name: string; price: number; sortOrder?: number },
): Promise<string> {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafe_menu_items (id, cafe_id, name, category, price, sort_order, is_available)
             VALUES ($1, $2, $3, $4, $5, $6, true)`,
            [id, cafeId, item.name, "Coffee", item.price, item.sortOrder ?? 0],
        )
    })
    return id
}

async function createUploadRow(
    userId: string,
    bucket: string,
    objectPath: string,
): Promise<string> {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO media_uploads
                (id, user_id, purpose, bucket, object_path, filename,
                 declared_content_type, declared_size, actual_content_type,
                 actual_size, status, expires_at, completed_at)
             VALUES ($1, $2, 'menu_scan', $3, $4, 'menu.png',
                     'image/png', $5, 'image/png', $5, 'ready', now(), now())`,
            [id, userId, bucket, objectPath, PNG_BYTES.length],
        )
    })
    return id
}

function buildApp(options: {
    storage?: MemoryStorage
    extractMenuItems?: () => Promise<{ items: unknown[] }>
} = {}) {
    return createApp({
        resolveSession: async (request) => {
            const id = request.headers.get("x-test-user")
            if (!id) return null
            return {
                id: `session-${id}`,
                userId: id,
                user: { id, email: `${id}@example.test`, name: "Test" },
            }
        },
        storage: options.storage,
        menu: options.extractMenuItems
            ? { extractMenuItems: options.extractMenuItems }
            : undefined,
    })
}

async function request(
    app: ReturnType<typeof createApp>,
    method: string,
    path: string,
    options: { user?: string; body?: unknown } = {},
) {
    const headers: Record<string, string> = {}
    if (options.user) headers["x-test-user"] = options.user
    if (options.body !== undefined) headers["content-type"] = "application/json"
    const response = await app.handle(
        new Request(`http://localhost${path}`, {
            method,
            headers,
            body: options.body === undefined ? undefined : JSON.stringify(options.body),
        }),
    )
    const text = await response.text()
    let json: any = null
    try {
        json = text ? JSON.parse(text) : null
    } catch {
        json = text
    }
    return { response, json }
}

async function pollScan(
    app: ReturnType<typeof createApp>,
    scanId: string,
    userId: string,
): Promise<any> {
    for (let attempt = 0; attempt < 100; attempt += 1) {
        const { json } = await request(app, "GET", `/v1/menu/scans/${scanId}`, {
            user: userId,
        })
        if (json?.status === "completed" || json?.status === "failed") return json
        await new Promise((resolve) => setTimeout(resolve, 20))
    }
    throw new Error("scan did not finish")
}

const describeDb = liveDatabaseUrl ? describe : describe.skip

describeDb("menu suggestions, scans and comparison", () => {
    test("a suggestion whose target item belongs to a different cafe is refused", async () => {
        const owner = await createUser("user", "owner")
        const cafeA = await createCafe({ ownerIds: [owner] })
        const cafeB = await createCafe({ ownerIds: [owner] })
        const foreignItemId = await seedMenuItem(cafeA.id, { name: "Americano", price: 120 })
        const stranger = await createUser("user", "stranger")
        const app = buildApp()

        const refused = await request(app, "POST", "/v1/menu/suggestions", {
            user: stranger,
            body: {
                cafe_id: cafeB.id,
                type: "edit",
                target_item_id: foreignItemId,
                suggested_data: { name: "Americano", category: "Coffee", price: 100 },
            },
        })

        expect(refused.response.status).toBe(422)
        expect(refused.json.error.code).toBe("validation_failed")
        const count = await withClient(async (client) => {
            const result = await client.query(
                "SELECT count(*)::int AS count FROM menu_item_suggestions WHERE cafe_id = $1",
                [cafeB.id],
            )
            return result.rows[0].count as number
        })
        expect(count).toBe(0)

        const ownItemId = await seedMenuItem(cafeB.id, { name: "Latte", price: 150 })
        const accepted = await request(app, "POST", "/v1/menu/suggestions", {
            user: stranger,
            body: {
                cafe_id: cafeB.id,
                type: "edit",
                target_item_id: ownItemId,
                suggested_data: { name: "Latte", category: "Coffee", price: 140 },
            },
        })
        expect(accepted.response.status).toBe(201)
    })

    test("a scan changes nothing until it is accepted", async () => {
        const owner = await createUser("user", "owner")
        const cafe = await createCafe({ ownerIds: [owner] })
        await seedMenuItem(cafe.id, { name: "Americano", price: 120 })
        const stranger = await createUser("user", "stranger")
        const storage = new MemoryStorage()
        const objectPath = `uploads/${randomUUID()}.png`
        storage.put("menu-photos", objectPath, PNG_BYTES)
        const uploadId = await createUploadRow(stranger, "menu-photos", objectPath)
        const app = buildApp({
            storage,
            extractMenuItems: async () => ({
                items: [
                    { name: "Latte", category: "Espresso Drinks", price: 150 },
                    { name: "Americano", category: "Coffee", price: 120 },
                ],
            }),
        })

        const started = await request(app, "POST", "/v1/menu/scans", {
            user: stranger,
            body: { cafe_id: cafe.id, upload_id: uploadId },
        })
        expect(started.response.status).toBe(202)
        const scanId = started.json.scan_id
        expect(typeof scanId).toBe("string")

        const status = await pollScan(app, scanId, stranger)
        expect(status.status).toBe("completed")
        expect(status.items.map((item: any) => item.name)).toEqual(["Latte"])
        expect(status.extracted_items.map((item: any) => item.name)).toEqual([
            "Latte",
            "Americano",
        ])
        expect(status.duplicates).toEqual(["Americano"])

        const afterScan = await withClient(async (client) => {
            const menu = await client.query(
                "SELECT count(*)::int AS count FROM cafe_menu_items WHERE cafe_id = $1",
                [cafe.id],
            )
            const suggestions = await client.query(
                "SELECT count(*)::int AS count FROM menu_item_suggestions WHERE cafe_id = $1",
                [cafe.id],
            )
            return { menu: menu.rows[0].count, suggestions: suggestions.rows[0].count }
        })
        expect(afterScan).toEqual({ menu: 1, suggestions: 0 })
    })

    test("a scan job reports per-size pricing as size_options, never text in description", async () => {
        const stranger = await createUser("user", "stranger")
        const cafe = await createCafe()
        const storage = new MemoryStorage()
        const objectPath = `uploads/${randomUUID()}.png`
        storage.put("menu-photos", objectPath, PNG_BYTES)
        const uploadId = await createUploadRow(stranger, "menu-photos", objectPath)
        const app = buildApp({
            storage,
            extractMenuItems: async () => ({
                items: [
                    {
                        name: "Latte",
                        category: "Espresso Drinks",
                        price: 190,
                        description: "Hot 12oz 190 / 16oz 210; Iced 16oz 200 / 22oz 220",
                    },
                    {
                        name: "Mocha",
                        category: "Espresso Drinks",
                        price: 200,
                        description: "Smooth espresso with chocolate",
                        size_options: [
                            { label: "Hot 12oz", price: 200 },
                            { label: "Iced 16oz", price: "220" },
                        ],
                    },
                ],
            }),
        })

        const started = await request(app, "POST", "/v1/menu/scans", {
            user: stranger,
            body: { cafe_id: cafe.id, upload_id: uploadId },
        })
        const status = await pollScan(app, started.json.scan_id, stranger)
        expect(status.status).toBe("completed")

        const [latte, mocha] = status.items
        expect(latte.size_options).toEqual([
            { label: "Hot 12oz", price: 190 },
            { label: "Hot 16oz", price: 210 },
            { label: "Iced 16oz", price: 200 },
            { label: "Iced 22oz", price: 220 },
        ])
        expect(latte.description ?? null).toBeNull()
        expect(mocha.size_options).toEqual([
            { label: "Hot 12oz", price: 200 },
            { label: "Iced 16oz", price: 220 },
        ])
        expect(mocha.description).toBe("Smooth espresso with chocolate")
    })

    test("a stranger's scan produces one batch of suggestions rather than writing to the menu", async () => {
        const owner = await createUser("user", "owner")
        const stranger = await createUser("user", "stranger")
        const cafe = await createCafe({ ownerIds: [owner] })
        const storage = new MemoryStorage()
        const objectPath = `uploads/${randomUUID()}.png`
        storage.put("menu-photos", objectPath, PNG_BYTES)
        const uploadId = await createUploadRow(stranger, "menu-photos", objectPath)
        const app = buildApp({
            storage,
            extractMenuItems: async () => ({
                items: [
                    { name: "Latte", category: "Espresso Drinks", price: 150 },
                    { name: "Mocha", category: "Espresso Drinks", price: 170 },
                ],
            }),
        })

        const started = await request(app, "POST", "/v1/menu/scans", {
            user: stranger,
            body: { cafe_id: cafe.id, upload_id: uploadId },
        })
        const scanId = started.json.scan_id
        await pollScan(app, scanId, stranger)

        const accepted = await request(app, "POST", `/v1/menu/scans/${scanId}/accept`, {
            user: stranger,
        })

        expect(accepted.response.status).toBe(200)
        expect(accepted.json.under_review).toBe(true)
        expect(accepted.json.queued).toBe(2)
        expect(accepted.json.saved ?? 0).toBe(0)
        expect(typeof accepted.json.batch_id).toBe("string")

        const rows = await withClient(async (client) => {
            const menu = await client.query(
                "SELECT count(*)::int AS count FROM cafe_menu_items WHERE cafe_id = $1",
                [cafe.id],
            )
            const suggestions = await client.query(
                `SELECT batch_id, status, type, user_id FROM menu_item_suggestions WHERE cafe_id = $1`,
                [cafe.id],
            )
            return { menu: menu.rows[0].count, suggestions: suggestions.rows }
        })
        expect(rows.menu).toBe(0)
        expect(rows.suggestions).toHaveLength(2)
        expect(new Set(rows.suggestions.map((row: any) => row.batch_id)).size).toBe(1)
        expect(rows.suggestions.every((row: any) => row.status === "pending")).toBe(true)
        expect(rows.suggestions.every((row: any) => row.type === "add")).toBe(true)
    })

    test("an owner's scan writes to the menu directly and records provenance", async () => {
        const owner = await createUser("user", "owner")
        const cafe = await createCafe({ ownerIds: [owner] })
        const storage = new MemoryStorage()
        const objectPath = `uploads/${randomUUID()}.png`
        storage.put("menu-photos", objectPath, PNG_BYTES)
        const uploadId = await createUploadRow(owner, "menu-photos", objectPath)
        const app = buildApp({
            storage,
            extractMenuItems: async () => ({
                items: [
                    { name: "Latte", category: "Espresso Drinks", price: 150 },
                    { name: "Mocha", category: "Espresso Drinks", price: 170 },
                ],
            }),
        })

        const started = await request(app, "POST", "/v1/menu/scans", {
            user: owner,
            body: { cafe_id: cafe.id, upload_id: uploadId },
        })
        const scanId = started.json.scan_id
        await pollScan(app, scanId, owner)

        const accepted = await request(app, "POST", `/v1/menu/scans/${scanId}/accept`, {
            user: owner,
        })
        expect(accepted.response.status).toBe(200)
        expect(accepted.json.saved).toBe(2)
        expect(accepted.json.under_review).toBe(false)

        const rows = await withClient(async (client) => {
            const menu = await client.query(
                `SELECT name, community_submitted, last_updated_by, sort_order
                   FROM cafe_menu_items WHERE cafe_id = $1 ORDER BY sort_order`,
                [cafe.id],
            )
            const suggestions = await client.query(
                "SELECT count(*)::int AS count FROM menu_item_suggestions WHERE cafe_id = $1",
                [cafe.id],
            )
            return { menu: menu.rows, suggestions: suggestions.rows[0].count }
        })
        expect(rows.suggestions).toBe(0)
        expect(rows.menu.map((row: any) => row.name)).toEqual(["Latte", "Mocha"])
        expect(rows.menu.every((row: any) => row.community_submitted === true)).toBe(true)
        expect(rows.menu.every((row: any) => row.last_updated_by === owner)).toBe(true)
        expect(rows.menu.map((row: any) => row.sort_order)).toEqual([0, 1])
    })

    test("approving a suggestion lands allergens and size_options through the mapper and recomputes price level", async () => {
        const owner = await createUser("user", "owner")
        const reviewer = await createUser("moderator", "reviewer")
        const submitter = await createUser("user", "submitter")
        const cafe = await createCafe({ ownerIds: [owner], priceLevel: "budget" })
        for (let i = 0; i < 4; i += 1) {
            await seedMenuItem(cafe.id, { name: `Existing ${i}`, price: 500, sortOrder: i })
        }
        const app = buildApp()

        const submitted = await request(app, "POST", "/v1/menu/suggestions", {
            user: submitter,
            body: {
                cafe_id: cafe.id,
                type: "add",
                suggested_data: {
                    name: "Spanish Latte",
                    category: "Espresso Drinks",
                    price: 500,
                    allergens: ["milk", "bogus_token", "sesame"],
                    size_options: [
                        { label: "Hot 12oz", price: 500 },
                        { label: "Iced 16oz", price: 550 },
                    ],
                },
            },
        })
        expect(submitted.response.status).toBe(201)
        const suggestionId = submitted.json.suggestion_id

        const approved = await request(app, "POST", `/v1/manage/menu-suggestions/${suggestionId}/approve`, {
            user: reviewer,
        })
        expect(approved.response.status).toBe(200)

        const rows = await withClient(async (client) => {
            const item = await client.query(
                "SELECT * FROM cafe_menu_items WHERE cafe_id = $1 AND name = $2",
                [cafe.id, "Spanish Latte"],
            )
            const cafeRow = await client.query(
                "SELECT price_level FROM cafes WHERE id = $1",
                [cafe.id],
            )
            return { item: item.rows[0], priceLevel: cafeRow.rows[0].price_level }
        })
        expect(rows.item.allergens).toEqual(["milk", "sesame"])
        expect(rows.item.size_options).toEqual([
            { label: "Hot 12oz", price: 500 },
            { label: "Iced 16oz", price: 550 },
        ])
        expect(rows.item.community_submitted).toBe(true)
        expect(rows.item.last_updated_by).toBe(submitter)
        expect(rows.priceLevel).toBe("luxury")
    })

    test("approving a scan batch lands allergens and size_options and recomputes price level", async () => {
        const owner = await createUser("user", "owner")
        const reviewer = await createUser("admin", "reviewer")
        const stranger = await createUser("user", "stranger")
        const cafe = await createCafe({ ownerIds: [owner], priceLevel: "budget" })
        await seedMenuItem(cafe.id, { name: "Existing", price: 500 })
        const storage = new MemoryStorage()
        const objectPath = `uploads/${randomUUID()}.png`
        storage.put("menu-photos", objectPath, PNG_BYTES)
        const uploadId = await createUploadRow(stranger, "menu-photos", objectPath)
        const app = buildApp({
            storage,
            extractMenuItems: async () => ({
                items: [
                    {
                        name: "Item A",
                        category: "Coffee",
                        price: 500,
                        allergens: ["milk"],
                        size_options: [{ label: "Large", price: 500 }],
                    },
                    { name: "Item B", category: "Coffee", price: 500 },
                    { name: "Item C", category: "Coffee", price: 500 },
                    { name: "Item D", category: "Coffee", price: 500 },
                ],
            }),
        })

        const started = await request(app, "POST", "/v1/menu/scans", {
            user: stranger,
            body: { cafe_id: cafe.id, upload_id: uploadId },
        })
        const scanId = started.json.scan_id
        await pollScan(app, scanId, stranger)
        const accepted = await request(app, "POST", `/v1/menu/scans/${scanId}/accept`, {
            user: stranger,
        })
        const batchId = accepted.json.batch_id

        const approved = await request(
            app,
            "POST",
            `/v1/manage/menu-suggestions/batches/${batchId}/approve`,
            { user: reviewer },
        )
        expect(approved.response.status).toBe(200)
        expect(approved.json.approved).toBe(4)

        const rows = await withClient(async (client) => {
            const items = await client.query(
                "SELECT name, allergens, size_options FROM cafe_menu_items WHERE cafe_id = $1 ORDER BY name",
                [cafe.id],
            )
            const cafeRow = await client.query(
                "SELECT price_level FROM cafes WHERE id = $1",
                [cafe.id],
            )
            return { items: items.rows, priceLevel: cafeRow.rows[0].price_level }
        })
        const itemA = rows.items.find((row: any) => row.name === "Item A")
        expect(itemA.allergens).toEqual(["milk"])
        expect(itemA.size_options).toEqual([{ label: "Large", price: 500 }])
        expect(rows.items).toHaveLength(5)
        expect(rows.priceLevel).toBe("luxury")
    })

    test("cross-cafe price comparison returns items with their cafe and price", async () => {
        const cafeA = await createCafe()
        const cafeB = await createCafe()
        await seedMenuItem(cafeA.id, { name: "Iced Latte", price: 150 })
        await seedMenuItem(cafeB.id, { name: "Iced Latte", price: 180 })
        const app = buildApp()

        const { response, json } = await request(
            app,
            "GET",
            "/v1/menu/comparison?q=latte",
        )

        expect(response.status).toBe(200)
        expect(json.items).toHaveLength(2)
        const prices = json.items.map((item: any) => item.price).sort((a: number, b: number) => a - b)
        expect(prices).toEqual([150, 180])
        for (const item of json.items) {
            expect(typeof item.cafe_id).toBe("string")
            expect(typeof item.cafe_name).toBe("string")
            expect(typeof item.cafe_slug).toBe("string")
            expect(item.cafe?.id).toBe(item.cafe_id)
            expect(item.name).toBe("Iced Latte")
        }
        expect(json.price_range).toEqual({ min: 150, max: 180 })
        expect(json.avg_price).toBe(165)
    })

    test("menu endpoints require a session where the contract says so", async () => {
        const app = buildApp()
        const suggestion = await request(app, "POST", "/v1/menu/suggestions", {
            body: {
                cafe_id: randomUUID(),
                type: "add",
                suggested_data: { name: "Latte", category: "Coffee", price: 150 },
            },
        })
        expect(suggestion.response.status).toBe(401)
        expect(suggestion.json.error.code).toBe("unauthenticated")

        const scan = await request(app, "POST", "/v1/menu/scans", {
            body: { cafe_id: randomUUID(), upload_id: randomUUID() },
        })
        expect(scan.response.status).toBe(401)

        const count = await request(app, "GET", "/v1/menu/suggestions/pending/count")
        expect(count.response.status).toBe(401)

        const comparison = await request(app, "GET", "/v1/menu/comparison?q=co")
        expect(comparison.response.status).toBe(200)
    })
})

describeDb("menu OCR parsing", () => {
    test("parses size_options and lifts size pricing out of descriptions", async () => {
        const { parseOcrMenuItems } = await import("../ocr")
        const items = parseOcrMenuItems(
            JSON.stringify([
                {
                    name: "Latte",
                    category: "Espresso Drinks",
                    price: 190,
                    description: "Hot 12oz 190 / 16oz 210; Iced 16oz 200 / 22oz 220",
                },
                {
                    name: "Mocha",
                    category: "Espresso Drinks",
                    price: 200,
                    description: "Smooth espresso with chocolate",
                    size_options: [
                        { label: "Hot 12oz", price: 200 },
                        { label: "", price: 1 },
                        { label: "Iced 16oz", price: "220" },
                    ],
                },
            ]),
        )
        expect(items[0].size_options).toEqual([
            { label: "Hot 12oz", price: 190 },
            { label: "Hot 16oz", price: 210 },
            { label: "Iced 16oz", price: 200 },
            { label: "Iced 22oz", price: 220 },
        ])
        expect(items[0].description ?? null).toBeNull()
        expect(items[1].size_options).toEqual([
            { label: "Hot 12oz", price: 200 },
            { label: "Iced 16oz", price: 220 },
        ])
        expect(items[1].description).toBe("Smooth espresso with chocolate")
    })
})
