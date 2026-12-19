import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { localDatabaseUrl } from "../../__tests__/support"

setDefaultTimeout(20_000)

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

async function reachable(url: string | null): Promise<string | null> {
    if (!url) return null
    try {
        const database = new URL(url).pathname.replace(/^\//, "")
        // Never run fixtures against the live production database.
        if (database === "groundsph") return null
    } catch {
        return null
    }
    const client = new Client({ connectionString: url, connectionTimeoutMillis: 2000 })
    try {
        await client.connect()
        await client.query("SELECT 1 FROM inventory_items LIMIT 0")
        await client.query("SELECT entry_type FROM inventory_restock_history LIMIT 0")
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

type Role = "user" | "writer" | "moderator" | "admin"
const roles = new Map<string, Role>()

function buildApp() {
    return createApp({
        allowedOrigins: ["https://grounds.ph"],
        identity: {
            resolveSession: async (request) => {
                const userId = request.headers.get("x-test-user")
                if (!userId) return null
                return {
                    id: `session-${userId}`,
                    userId,
                    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                    user: {
                        id: userId,
                        email: `${userId}@example.test`,
                        name: "Inventory Test",
                        image: null,
                    },
                }
            },
            loadProfile: async (userId) => ({
                id: userId,
                username: `inventory_${userId.replace(/-/g, "").slice(-12)}`,
                role: roles.get(userId) ?? "user",
                isPrivate: false,
                profileCompleted: true,
                moderatorRegions: [],
            }),
        },
    })
}

async function withClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({ connectionString: liveDatabaseUrl! })
    await client.connect()
    try {
        return await fn(client)
    } finally {
        await client.end().catch(() => {})
    }
}

const createdCafeIds: string[] = []
const createdUserIds: string[] = []

async function createUser(label = "inventory", role: Role = "user"): Promise<string> {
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
                `inventory_${id.replace(/-/g, "").slice(-12)}`,
                role,
            ],
        )
    })
    return id
}

async function createCafe(ownerIds: string[] = []): Promise<{ id: string; slug: string }> {
    const id = randomUUID()
    const slug = `inventory-test-${id.slice(0, 8)}`
    createdCafeIds.push(id)
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafes
                (id, name, slug, address_display, city_municipality, province, region,
                 price_level, owner_ids, is_published, is_active, is_test)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'budget', $8::uuid[], true, true, false)`,
            [
                id,
                `Cafe ${slug}`,
                slug,
                "123 Test Street",
                "Cebu City",
                "Cebu",
                "Central Visayas",
                ownerIds,
            ],
        )
    })
    return { id, slug }
}

afterEach(async () => {
    if (!liveDatabaseUrl) return
    await withClient(async (client) => {
        if (createdCafeIds.length > 0) {
            await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [
                createdCafeIds.splice(0),
            ])
        }
        if (createdUserIds.length > 0) {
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
    headers: Headers
}

async function request(
    app: ReturnType<typeof buildApp>,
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
    return { status: response.status, json, text, headers: response.headers }
}

function errorCode(response: ApiResponse): string | undefined {
    return response.json?.error?.code
}

async function createItem(
    app: ReturnType<typeof buildApp>,
    cafeSlug: string,
    ownerId: string,
    overrides: Record<string, unknown> = {},
): Promise<any> {
    const response = await request(
        app,
        "POST",
        `/v1/cafes/${cafeSlug}/inventory/items`,
        ownerId,
        {
            name: "Ethiopian Beans",
            category: "Coffee Beans",
            stock: 10,
            warning_threshold: 3,
            cost_price: 2,
            ...overrides,
        },
    )
    expect(response.status).toBe(201)
    return response.json.item
}

describe.skipIf(liveDatabaseUrl === null)("owner inventory API", () => {
    test("an owner lists, creates and edits inventory for their own cafe and is refused another's", async () => {
        const app = buildApp()
        const owner = await createUser("owner")
        const otherOwner = await createUser("other-owner")
        const admin = await createUser("admin", "admin")
        const cafe = await createCafe([owner])
        const otherCafe = await createCafe([otherOwner])

        const created = await request(
            app,
            "POST",
            `/v1/cafes/${cafe.slug}/inventory/items`,
            owner,
            {
                name: "Ethiopian Beans",
                category: "Coffee Beans",
                stock: 12,
                warning_threshold: 4,
                cost_price: 2.5,
                link: "https://example.test/beans",
            },
        )
        expect(created.status).toBe(201)
        const item = created.json.item
        expect(item.cafe_id).toBe(cafe.id)
        expect(item.name).toBe("Ethiopian Beans")
        expect(item.stock).toBe(12)
        expect(item.warning_threshold).toBe(4)
        expect(item.status).toBe("active")

        const listed = await request(app, "GET", `/v1/cafes/${cafe.slug}/inventory`, owner)
        expect(listed.status).toBe(200)
        expect(listed.json.items).toHaveLength(1)
        expect(listed.json.items[0].id).toBe(item.id)
        expect(listed.json.total).toBe(1)

        const stats = await request(app, "GET", `/v1/cafes/${cafe.slug}/inventory/stats`, owner)
        expect(stats.status).toBe(200)
        expect(stats.json.total_items).toBe(1)

        const edited = await request(
            app,
            "PATCH",
            `/v1/inventory/items/${item.id}`,
            owner,
            { name: "Kenyan Beans", warning_threshold: 5 },
        )
        expect(edited.status).toBe(200)
        expect(edited.json.item.name).toBe("Kenyan Beans")
        expect(edited.json.item.warning_threshold).toBe(5)

        // Anonymous callers are refused by the session guard.
        expect((await request(app, "GET", `/v1/cafes/${cafe.slug}/inventory`)).status).toBe(401)
        expect(
            (
                await request(app, "POST", `/v1/cafes/${cafe.slug}/inventory/items`, undefined, {
                    name: "Nope",
                    category: "Raw",
                    stock: 1,
                    warning_threshold: 0,
                })
            ).status,
        ).toBe(401)
        expect((await request(app, "PATCH", `/v1/inventory/items/${item.id}`, undefined, {})).status).toBe(401)

        // Another cafe's owner cannot see, create, export, or mutate this cafe's inventory.
        const otherItem = await createItem(app, otherCafe.slug, otherOwner)
        const refusedCafeCalls = [
            await request(app, "GET", `/v1/cafes/${cafe.slug}/inventory`, otherOwner),
            await request(app, "GET", `/v1/cafes/${cafe.slug}/inventory/stats`, otherOwner),
            await request(app, "GET", `/v1/cafes/${cafe.slug}/inventory/export`, otherOwner),
            await request(
                app,
                "POST",
                `/v1/cafes/${cafe.slug}/inventory/items`,
                otherOwner,
                {
                    name: "Intruder Beans",
                    category: "Coffee Beans",
                    stock: 1,
                    warning_threshold: 1,
                },
            ),
        ]
        for (const refused of refusedCafeCalls) {
            expect(refused.status).toBe(403)
            expect(errorCode(refused)).toBe("forbidden")
        }

        const refusedItemCalls = [
            await request(app, "PATCH", `/v1/inventory/items/${item.id}`, otherOwner, { name: "Stolen" }),
            await request(app, "POST", `/v1/inventory/items/${item.id}/archive`, otherOwner),
            await request(app, "POST", `/v1/inventory/items/${item.id}/restore`, otherOwner),
            await request(app, "DELETE", `/v1/inventory/items/${item.id}`, otherOwner),
            await request(app, "POST", `/v1/inventory/items/${item.id}/adjust`, otherOwner, { quantity: 1 }),
            await request(
                app,
                "POST",
                `/v1/inventory/items/${item.id}/restock`,
                otherOwner,
                { quantity: 1 },
            ),
            await request(app, "GET", `/v1/inventory/items/${item.id}/restock-history`, otherOwner),
        ]
        for (const refused of refusedItemCalls) {
            expect(refused.status).toBe(403)
            expect(errorCode(refused)).toBe("forbidden")
        }

        // Staff may manage any cafe's inventory.
        const staffList = await request(app, "GET", `/v1/cafes/${cafe.slug}/inventory`, admin)
        expect(staffList.status).toBe(200)
        const staffEdit = await request(
            app,
            "PATCH",
            `/v1/inventory/items/${item.id}`,
            admin,
            { description: "Staff note" },
        )
        expect(staffEdit.status).toBe(200)
        expect(staffEdit.json.item.description).toBe("Staff note")

        // The refused mutations left the owner's data untouched.
        const afterRefusal = await request(app, "GET", `/v1/cafes/${cafe.slug}/inventory`, owner)
        expect(afterRefusal.json.items).toHaveLength(1)
        expect(afterRefusal.json.items[0].name).toBe("Kenyan Beans")
        expect(otherItem.cafe_id).toBe(otherCafe.id)
    })

    test("an item is scoped to the cafe it belongs to, so an identifier from another cafe is refused", async () => {
        const app = buildApp()
        const ownerA = await createUser("owner-a")
        const ownerB = await createUser("owner-b")
        const cafeA = await createCafe([ownerA])
        const cafeB = await createCafe([ownerB])
        const itemA = await createItem(app, cafeA.slug, ownerA, { name: "A Beans" })
        const itemB = await createItem(app, cafeB.slug, ownerB, { name: "B Beans" })

        // Owner A presents Cafe B's item identifier: every item-level operation resolves
        // the item's own cafe and refuses because A does not own that cafe.
        const itemCalls = [
            await request(app, "PATCH", `/v1/inventory/items/${itemB.id}`, ownerA, { name: "Hijacked" }),
            await request(app, "POST", `/v1/inventory/items/${itemB.id}/archive`, ownerA),
            await request(app, "POST", `/v1/inventory/items/${itemB.id}/restore`, ownerA),
            await request(app, "DELETE", `/v1/inventory/items/${itemB.id}`, ownerA),
            await request(app, "POST", `/v1/inventory/items/${itemB.id}/adjust`, ownerA, { quantity: 5 }),
            await request(app, "POST", `/v1/inventory/items/${itemB.id}/restock`, ownerA, { quantity: 5 }),
            await request(app, "GET", `/v1/inventory/items/${itemB.id}/restock-history`, ownerA),
        ]
        for (const refused of itemCalls) {
            expect(refused.status).toBe(403)
            expect(errorCode(refused)).toBe("forbidden")
        }

        // An identifier supplied in the body must match the cafe in the path / item's cafe.
        const mismatchedCreate = await request(
            app,
            "POST",
            `/v1/cafes/${cafeA.slug}/inventory/items`,
            ownerA,
            {
                cafe_id: cafeB.id,
                name: "Wrong Cafe",
                category: "Beans",
                stock: 1,
                warning_threshold: 0,
            },
        )
        expect([403, 422]).toContain(mismatchedCreate.status)
        expect(["forbidden", "validation_failed"]).toContain(errorCode(mismatchedCreate) ?? "")

        const mismatchedEdit = await request(
            app,
            "PATCH",
            `/v1/inventory/items/${itemA.id}`,
            ownerA,
            { cafe_id: cafeB.id, name: "Moved Item" },
        )
        expect([403, 422]).toContain(mismatchedEdit.status)

        // Nothing leaked across cafes.
        const listA = await request(app, "GET", `/v1/cafes/${cafeA.slug}/inventory`, ownerA)
        const listB = await request(app, "GET", `/v1/cafes/${cafeB.slug}/inventory`, ownerB)
        expect(listA.json.items.map((row: any) => row.id)).toEqual([itemA.id])
        expect(listB.json.items.map((row: any) => row.id)).toEqual([itemB.id])
        expect(listB.json.items[0].name).toBe("B Beans")

        // Unknown and malformed identifiers are not found.
        const missing = await request(
            app,
            "PATCH",
            `/v1/inventory/items/${randomUUID()}`,
            ownerA,
            { name: "Ghost" },
        )
        expect(missing.status).toBe(404)
        const malformed = await request(
            app,
            "PATCH",
            "/v1/inventory/items/not-a-uuid",
            ownerA,
            { name: "Ghost" },
        )
        expect(malformed.status).toBe(404)
    })

    test("archiving and restoring an item are distinct from deleting it", async () => {
        const app = buildApp()
        const owner = await createUser("owner")
        const cafe = await createCafe([owner])
        const item = await createItem(app, cafe.slug, owner, { name: "Archive Me" })

        await request(app, "POST", `/v1/inventory/items/${item.id}/restock`, owner, {
            quantity: 5,
            unit_cost: 1,
        })

        const archived = await request(app, "POST", `/v1/inventory/items/${item.id}/archive`, owner)
        expect(archived.status).toBe(200)
        expect(archived.json.item.status).toBe("inactive")

        const allAfterArchive = await request(
            app,
            "GET",
            `/v1/cafes/${cafe.slug}/inventory?status=all`,
            owner,
        )
        expect(allAfterArchive.json.items.map((row: any) => row.id)).toEqual([item.id])
        expect(allAfterArchive.json.items[0].status).toBe("inactive")

        const activeAfterArchive = await request(
            app,
            "GET",
            `/v1/cafes/${cafe.slug}/inventory?status=active`,
            owner,
        )
        expect(activeAfterArchive.json.items).toHaveLength(0)

        const restored = await request(app, "POST", `/v1/inventory/items/${item.id}/restore`, owner)
        expect(restored.status).toBe(200)
        expect(restored.json.item.status).toBe("active")

        const historyAfterRestore = await request(
            app,
            "GET",
            `/v1/inventory/items/${item.id}/restock-history`,
            owner,
        )
        expect(historyAfterRestore.status).toBe(200)
        expect(historyAfterRestore.json.history).toHaveLength(1)

        const deleted = await request(app, "DELETE", `/v1/inventory/items/${item.id}`, owner)
        expect(deleted.status).toBe(200)
        expect(deleted.json.deleted).toBe(true)

        const listAfterDelete = await request(
            app,
            "GET",
            `/v1/cafes/${cafe.slug}/inventory?status=all`,
            owner,
        )
        expect(listAfterDelete.json.items).toHaveLength(0)
        const historyAfterDelete = await request(
            app,
            "GET",
            `/v1/inventory/items/${item.id}/restock-history`,
            owner,
        )
        expect(historyAfterDelete.status).toBe(404)

        let remaining = 0
        await withClient(async (client) => {
            const result = await client.query(
                "SELECT count(*)::int AS count FROM inventory_items WHERE id = $1",
                [item.id],
            )
            remaining = result.rows[0]?.count ?? 0
        })
        expect(remaining).toBe(0)
    })

    test("a stock adjustment and a restock both record history, and the history is readable", async () => {
        const app = buildApp()
        const owner = await createUser("owner")
        const cafe = await createCafe([owner])
        const item = await createItem(app, cafe.slug, owner, { stock: 5 })

        const adjusted = await request(app, "POST", `/v1/inventory/items/${item.id}/adjust`, owner, {
            quantity: -2,
        })
        expect(adjusted.status).toBe(200)
        expect(adjusted.json.item.stock).toBe(3)
        expect(adjusted.json.history.entry_type).toBe("adjustment")
        expect(adjusted.json.history.quantity).toBe(-2)

        const restocked = await request(app, "POST", `/v1/inventory/items/${item.id}/restock`, owner, {
            quantity: 10,
            unit_cost: 12.5,
            total_amount: 125,
        })
        expect(restocked.status).toBe(200)
        expect(restocked.json.item.stock).toBe(13)
        expect(restocked.json.item.cost_price).toBe(12.5)
        expect(restocked.json.item.last_restocked).toBeTruthy()
        expect(restocked.json.history.entry_type).toBe("restock")
        expect(restocked.json.history.quantity).toBe(10)
        expect(restocked.json.history.unit_cost).toBe(12.5)
        expect(restocked.json.history.total_amount).toBe(125)

        const positiveAdjust = await request(app, "POST", `/v1/inventory/items/${item.id}/adjust`, owner, {
            quantity: 4,
        })
        expect(positiveAdjust.status).toBe(200)
        expect(positiveAdjust.json.item.stock).toBe(17)

        const negativeBelowZero = await request(
            app,
            "POST",
            `/v1/inventory/items/${item.id}/adjust`,
            owner,
            { quantity: -100 },
        )
        expect(negativeBelowZero.status).toBe(422)
        expect(errorCode(negativeBelowZero)).toBe("validation_failed")

        const history = await request(
            app,
            "GET",
            `/v1/inventory/items/${item.id}/restock-history`,
            owner,
        )
        expect(history.status).toBe(200)
        expect(history.json.history).toHaveLength(3)
        const quantities = history.json.history.map((entry: any) => entry.quantity)
        expect(quantities).toEqual([4, 10, -2])
        const types = history.json.history.map((entry: any) => entry.entry_type)
        expect(types).toEqual(["adjustment", "restock", "adjustment"])
        for (const entry of history.json.history) {
            expect(entry.item_id).toBe(item.id)
            expect(typeof entry.date).toBe("string")
        }

        const after = await request(app, "GET", `/v1/cafes/${cafe.slug}/inventory`, owner)
        expect(after.json.items[0].stock).toBe(17)
    })

    test("the statistics and the export reflect the current items", async () => {
        const app = buildApp()
        const owner = await createUser("owner")
        const cafe = await createCafe([owner])

        const first = await createItem(app, cafe.slug, owner, {
            name: "House Beans",
            category: "Coffee Beans",
            stock: 10,
            warning_threshold: 5,
            cost_price: 2,
        })
        const second = await createItem(app, cafe.slug, owner, {
            name: "Oat Milk",
            category: "Dairy Alternatives",
            stock: 1,
            warning_threshold: 3,
            cost_price: 5,
        })

        const initialStats = await request(app, "GET", `/v1/cafes/${cafe.slug}/inventory/stats`, owner)
        expect(initialStats.status).toBe(200)
        expect(initialStats.json).toEqual({
            total_items: 2,
            low_stock_count: 1,
            valuation: 25,
        })

        await request(app, "PATCH", `/v1/inventory/items/${first.id}`, owner, { stock: 0 })
        const updatedStats = await request(app, "GET", `/v1/cafes/${cafe.slug}/inventory/stats`, owner)
        expect(updatedStats.json).toEqual({
            total_items: 2,
            low_stock_count: 2,
            valuation: 5,
        })

        await request(app, "POST", `/v1/inventory/items/${second.id}/archive`, owner)
        const archivedStats = await request(app, "GET", `/v1/cafes/${cafe.slug}/inventory/stats`, owner)
        expect(archivedStats.json).toEqual({
            total_items: 2,
            low_stock_count: 1,
            valuation: 0,
        })

        const exportAll = await request(app, "GET", `/v1/cafes/${cafe.slug}/inventory/export`, owner)
        expect(exportAll.status).toBe(200)
        expect(exportAll.headers.get("content-type")).toContain("text/csv")
        expect(exportAll.headers.get("content-disposition")).toContain("attachment")
        expect(exportAll.text).toContain("Name,SKU,Category,Stock,Warning Threshold,Low Stock,Status")
        expect(exportAll.text).toContain("House Beans")
        expect(exportAll.text).toContain("Oat Milk")
        expect(exportAll.text).toContain("inactive")

        const exportActive = await request(
            app,
            "GET",
            `/v1/cafes/${cafe.slug}/inventory/export?status=active`,
            owner,
        )
        expect(exportActive.status).toBe(200)
        expect(exportActive.text).toContain("House Beans")
        expect(exportActive.text).not.toContain("Oat Milk")

        await request(app, "DELETE", `/v1/inventory/items/${second.id}`, owner)
        const afterDeleteStats = await request(app, "GET", `/v1/cafes/${cafe.slug}/inventory/stats`, owner)
        expect(afterDeleteStats.json).toEqual({
            total_items: 1,
            low_stock_count: 1,
            valuation: 0,
        })
        const exportAfterDelete = await request(
            app,
            "GET",
            `/v1/cafes/${cafe.slug}/inventory/export`,
            owner,
        )
        expect(exportAfterDelete.text).toContain("House Beans")
        expect(exportAfterDelete.text).not.toContain("Oat Milk")
    })
})
