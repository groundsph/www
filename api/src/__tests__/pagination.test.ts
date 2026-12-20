import { afterEach, describe, expect, test } from "bun:test"
import { randomBytes } from "node:crypto"
import { resolve } from "node:path"
import { eq } from "drizzle-orm"
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres"
import { doublePrecision, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core"
import { Client, Pool } from "pg"
import { t } from "elysia"
import { createApp } from "../app"
import {
    buildPage,
    defineList,
    defineSorts,
    detailWithIncludes,
    keysetAfter,
    keysetOrderBy,
    listQuerySchema,
    parseInclude,
    parseListQuery,
    type CursorValue,
} from "../query"

const apiRoot = resolve(import.meta.dir, "../..")

async function readRootEnvDatabaseUrl(): Promise<string | undefined> {
    const envFile = Bun.file(resolve(apiRoot, "../.env.local"))
    if (!(await envFile.exists())) return undefined
    const contents = await envFile.text()
    const match = contents.match(/^\s*DATABASE_URL\s*=\s*"?([^"\n]+)"?\s*$/m)
    return match?.[1]?.trim()
}

async function reachableDatabaseUrl(): Promise<string | null> {
    let candidate = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
    if (!candidate) candidate = await readRootEnvDatabaseUrl()
    if (!candidate) return null

    try {
        const url = new URL(candidate)
        const database = url.pathname.replace(/^\//, "")
        // Never run conformance fixtures against the live production database.
        if (database === "groundsph") return null
    } catch {
        return null
    }

    const client = new Client({ connectionString: candidate, connectionTimeoutMillis: 2000 })
    try {
        await client.connect()
        await client.query("SELECT 1")
        return candidate
    } catch {
        return null
    } finally {
        await client.end().catch(() => {})
    }
}

const databaseUrl = await reachableDatabaseUrl()

const SORTS = defineSorts({
    newest: { direction: "desc" },
    rating: { direction: "desc" },
    name: { direction: "asc" },
    distance: { direction: "asc", requires: ["lat", "lng"] },
    updated: { direction: "desc" },
})

const ITEM_LIST = defineList({
    sorts: SORTS,
    defaultSort: "newest",
    defaultLimit: 2,
    maxLimit: 10,
})

function itemTable(name: string) {
    return pgTable(name, {
        id: integer("id").primaryKey(),
        name: text("name").notNull(),
        rating: doublePrecision("rating").notNull(),
        createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
        updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
    })
}

function statsTable(name: string) {
    return pgTable(name, {
        itemId: integer("item_id").primaryKey(),
        views: integer("views").notNull(),
    })
}

function ownerTable(name: string) {
    return pgTable(name, {
        itemId: integer("item_id").primaryKey(),
        name: text("name").notNull(),
    })
}

type Fixture = {
    db: NodePgDatabase
    pool: Pool
    items: ReturnType<typeof itemTable>
    stats: ReturnType<typeof statsTable>
    owners: ReturnType<typeof ownerTable>
    drop: () => Promise<void>
}

const fixtures: Fixture[] = []

async function createFixture(): Promise<Fixture> {
    const suffix = `${process.pid}_${randomBytes(4).toString("hex")}`
    const itemsName = `api_items_${suffix}`
    const statsName = `api_item_stats_${suffix}`
    const ownersName = `api_item_owners_${suffix}`
    const pool = new Pool({ connectionString: databaseUrl! })
    await pool.query(
        `CREATE TABLE ${itemsName} (
            id integer PRIMARY KEY,
            name text NOT NULL,
            rating double precision NOT NULL,
            created_at timestamptz NOT NULL,
            updated_at timestamptz NOT NULL
        )`,
    )
    await pool.query(
        `CREATE TABLE ${statsName} (
            item_id integer PRIMARY KEY REFERENCES ${itemsName}(id) ON DELETE CASCADE,
            views integer NOT NULL
        )`,
    )
    await pool.query(
        `CREATE TABLE ${ownersName} (
            item_id integer PRIMARY KEY REFERENCES ${itemsName}(id) ON DELETE CASCADE,
            name text NOT NULL
        )`,
    )

    const items = itemTable(itemsName)
    const stats = statsTable(statsName)
    const owners = ownerTable(ownersName)

    const fixture: Fixture = {
        db: drizzle(pool),
        pool,
        items,
        stats,
        owners,
        drop: async () => {
            await pool.query(
                `DROP TABLE IF EXISTS ${ownersName}, ${statsName}, ${itemsName} CASCADE`,
            )
            await pool.end()
        },
    }
    fixtures.push(fixture)
    return fixture
}

afterEach(async () => {
    for (const fixture of fixtures.splice(0)) {
        await fixture.drop()
    }
})

type ItemRow = {
    id: number
    name: string
    rating: number
    createdAt: Date
    updatedAt: Date
}

function sortValueFor(sort: string, row: ItemRow): CursorValue {
    switch (sort) {
        case "newest":
            return row.createdAt.toISOString()
        case "rating":
            return row.rating
        case "name":
            return row.name
        case "updated":
            return row.updatedAt.toISOString()
        case "distance":
            return row.rating
        default:
            throw new Error(`unexpected sort ${sort}`)
    }
}

function sortColumnsFor(table: ReturnType<typeof itemTable>) {
    return {
        newest: table.createdAt,
        rating: table.rating,
        name: table.name,
        distance: table.rating,
        updated: table.updatedAt,
        id: table.id,
    }
}

function buildConformanceApp(fixture: Fixture, access: "public" | "admin" = "public") {
    const app = createApp()
    const table = fixture.items
    const columns = sortColumnsFor(table)
    const sortColumn = (sort: string) =>
        columns[sort as keyof typeof columns]

    const handler = async ({ query }: { query: Record<string, unknown> }) => {
        const parsed = parseListQuery(query, ITEM_LIST, { access })
        const column = sortColumn(parsed.sort)
        const condition = parsed.cursor
            ? keysetAfter(column, columns.id, parsed.cursor)
            : undefined
        const base = fixture.db.select().from(table)
        const filtered = condition ? base.where(condition) : base
        const rows = (await filtered
            .orderBy(...keysetOrderBy(column, columns.id, parsed.direction))
            .limit(parsed.limit + 1)) as unknown as ItemRow[]
        return buildPage(rows, parsed.limit, (row) => ({
            sort: parsed.sort,
            direction: parsed.direction,
            value: sortValueFor(parsed.sort, row),
            id: row.id,
        }))
    }

    const querySchema = listQuerySchema({
        list: ITEM_LIST,
        access,
        filters: {
            lat: t.Optional(t.Numeric()),
            lng: t.Optional(t.Numeric()),
        },
    })

    if (access === "public") {
        app.get("/v1/__conformance/items", handler, { query: querySchema, auth: "public" })
    } else {
        app.get("/v1/__conformance/admin/items", handler, { query: querySchema, auth: "public" })
    }

    app.get(
        "/v1/__conformance/items/:id",
        async ({ params, query }) => {
            const include = parseInclude((query as { include?: string }).include, [
                "stats",
                "owner",
            ] as const)
            const id = Number(params.id)
            const [row] = (await fixture.db
                .select()
                .from(table)
                .where(eq(table.id, id))) as unknown as ItemRow[]
            if (!row) {
                const { ApiError } = await import("../contract/errors")
                throw new ApiError("not_found")
            }
            return detailWithIncludes(row, include, row.id, {
                stats: async (itemId) => {
                    const [result] = await fixture.db
                        .select()
                        .from(fixture.stats)
                        .where(eq(fixture.stats.itemId, itemId))
                    return result ?? null
                },
                owner: async (itemId) => {
                    const [result] = await fixture.db
                        .select()
                        .from(fixture.owners)
                        .where(eq(fixture.owners.itemId, itemId))
                    return result ?? null
                },
            })
        },
        { query: t.Object({ include: t.Optional(t.String()) }), auth: "public" },
    )

    return app
}

function seedItems(fixture: Fixture, rows: Array<Partial<ItemRow> & { id: number }>) {
    const table = fixture.items
    const full = rows.map((row) => ({
        id: row.id,
        name: row.name ?? `Item ${row.id}`,
        rating: row.rating ?? 4,
        createdAt: row.createdAt ?? new Date("2026-01-01T00:00:00Z"),
        updatedAt: row.updatedAt ?? new Date("2026-01-01T00:00:00Z"),
    }))
    return fixture.db.insert(table).values(full).returning()
}

type ListBody = {
    data: ItemRow[]
    page: { next_cursor: string | null; has_more: boolean; limit: number }
}

async function fetchJson(app: ReturnType<typeof createApp>, path: string) {
    const response = await app.handle(new Request(`http://localhost${path}`))
    return { response, body: await response.json() }
}

describe("keyset pagination conformance", () => {
    test.skipIf(databaseUrl === null)(
        "paging through a list while rows are inserted returns every row exactly once",
        async () => {
            const fixture = await createFixture()
            await seedItems(fixture, [
                { id: 1, createdAt: new Date("2026-01-01T00:01:00Z") },
                { id: 2, createdAt: new Date("2026-01-01T00:02:00Z") },
                { id: 3, createdAt: new Date("2026-01-01T00:03:00Z") },
                { id: 4, createdAt: new Date("2026-01-01T00:04:00Z") },
                { id: 5, createdAt: new Date("2026-01-01T00:05:00Z") },
            ])
            const app = buildConformanceApp(fixture)

            const seen: number[] = []
            const first = await fetchJson(app, "/v1/__conformance/items?sort=newest&limit=2")
            expect(first.response.status).toBe(200)
            const firstBody = first.body as ListBody
            expect(firstBody.data.map((row) => row.id)).toEqual([5, 4])
            expect(firstBody.page.has_more).toBe(true)
            expect(firstBody.page.limit).toBe(2)
            expect(typeof firstBody.page.next_cursor).toBe("string")
            seen.push(...firstBody.data.map((row) => row.id))

            // Insert a row between page 1's boundary and the rest of the list.
            await seedItems(fixture, [
                { id: 6, createdAt: new Date("2026-01-01T00:03:30Z") },
            ])

            const second = await fetchJson(
                app,
                `/v1/__conformance/items?sort=newest&limit=2&cursor=${firstBody.page.next_cursor}`,
            )
            expect(second.response.status).toBe(200)
            const secondBody = second.body as ListBody
            expect(secondBody.data.map((row) => row.id)).toEqual([6, 3])
            seen.push(...secondBody.data.map((row) => row.id))

            // Insert another row inside the remaining window; it must not duplicate page 1 or 2.
            await seedItems(fixture, [
                { id: 7, createdAt: new Date("2026-01-01T00:02:30Z") },
            ])

            let cursor: string | null = secondBody.page.next_cursor
            let guard = 0
            while (cursor !== null && guard < 10) {
                guard += 1
                const next = await fetchJson(
                    app,
                    `/v1/__conformance/items?sort=newest&limit=2&cursor=${cursor}`,
                )
                expect(next.response.status).toBe(200)
                const body = next.body as ListBody
                seen.push(...body.data.map((row) => row.id))
                cursor = body.page.has_more ? body.page.next_cursor : null
            }

            expect(seen).toEqual([5, 4, 6, 3, 7, 2, 1])
            expect(new Set(seen).size).toBe(seen.length)
            expect(new Set(seen)).toEqual(new Set([1, 2, 3, 4, 5, 6, 7]))
        },
    )

    test.skipIf(databaseUrl === null)(
        "a cursor whose sort key does not match the requested sort is refused",
        async () => {
            const fixture = await createFixture()
            await seedItems(fixture, [
                { id: 1, createdAt: new Date("2026-01-01T00:01:00Z"), rating: 3 },
                { id: 2, createdAt: new Date("2026-01-01T00:02:00Z"), rating: 5 },
                { id: 3, createdAt: new Date("2026-01-01T00:03:00Z"), rating: 4 },
            ])
            const app = buildConformanceApp(fixture)

            const ratingPage = await fetchJson(
                app,
                "/v1/__conformance/items?sort=rating&limit=1",
            )
            expect(ratingPage.response.status).toBe(200)
            const cursor = (ratingPage.body as ListBody).page.next_cursor
            expect(typeof cursor).toBe("string")

            const mismatch = await fetchJson(
                app,
                `/v1/__conformance/items?sort=newest&limit=1&cursor=${cursor}`,
            )
            expect(mismatch.response.status).toBe(422)
            const envelope = mismatch.body as {
                error: {
                    code: string
                    details: { issues?: Array<{ path: string; message: string }> }
                }
            }
            expect(envelope.error.code).toBe("validation_failed")
            expect(Array.isArray(envelope.error.details.issues)).toBe(true)
            expect(envelope.error.details.issues?.some((issue) => issue.path === "cursor")).toBe(
                true,
            )

            const malformed = await fetchJson(
                app,
                "/v1/__conformance/items?sort=newest&limit=1&cursor=not-a-cursor",
            )
            expect(malformed.response.status).toBe(422)
            expect(
                (malformed.body as { error: { code: string } }).error.code,
            ).toBe("validation_failed")
        },
    )

    test.skipIf(databaseUrl === null)(
        "every list endpoint accepts only sorts from its declared set, and equal sort values are ordered deterministically",
        async () => {
            const fixture = await createFixture()
            await seedItems(fixture, [
                { id: 1, rating: 4.5 },
                { id: 2, rating: 4.5 },
                { id: 3, rating: 4.5 },
                { id: 4, rating: 4.5 },
                { id: 5, rating: 3 },
            ])
            const app = buildConformanceApp(fixture)

            const undeclared = await fetchJson(
                app,
                "/v1/__conformance/items?sort=popular",
            )
            expect(undeclared.response.status).toBe(422)
            expect(
                (undeclared.body as { error: { code: string } }).error.code,
            ).toBe("validation_failed")

            const seen: number[] = []
            let cursor: string | null = null
            for (let index = 0; index < 5; index += 1) {
                const suffix = cursor ? `&cursor=${cursor}` : ""
                const page = await fetchJson(
                    app,
                    `/v1/__conformance/items?sort=rating&limit=2${suffix}`,
                )
                expect(page.response.status).toBe(200)
                const body = page.body as ListBody
                expect(body.data.every((row) => row.rating === 4.5 || row.id === 5)).toBe(true)
                seen.push(...body.data.map((row) => row.id))
                cursor = body.page.has_more ? body.page.next_cursor : null
                if (!cursor) break
            }
            expect(seen).toEqual([4, 3, 2, 1, 5])

            const tooSmall = await fetchJson(
                app,
                "/v1/__conformance/items?sort=name&limit=0",
            )
            expect(tooSmall.response.status).toBe(422)
            const tooLarge = await fetchJson(
                app,
                "/v1/__conformance/items?sort=name&limit=11",
            )
            expect(tooLarge.response.status).toBe(422)

            const missingCoordinates = await fetchJson(
                app,
                "/v1/__conformance/items?sort=distance",
            )
            expect(missingCoordinates.response.status).toBe(422)
            const withCoordinates = await fetchJson(
                app,
                "/v1/__conformance/items?sort=distance&limit=1&lat=10.3&lng=123.9",
            )
            expect(withCoordinates.response.status).toBe(200)
        },
    )

    test.skipIf(databaseUrl === null)(
        "a sort that would reorder a list when a row changes is not offered to ordinary callers",
        async () => {
            const fixture = await createFixture()
            await seedItems(fixture, [
                {
                    id: 1,
                    updatedAt: new Date("2026-01-01T00:01:00Z"),
                    createdAt: new Date("2026-01-01T00:03:00Z"),
                },
                {
                    id: 2,
                    updatedAt: new Date("2026-01-01T00:03:00Z"),
                    createdAt: new Date("2026-01-01T00:01:00Z"),
                },
                {
                    id: 3,
                    updatedAt: new Date("2026-01-01T00:02:00Z"),
                    createdAt: new Date("2026-01-01T00:02:00Z"),
                },
            ])
            const publicApp = buildConformanceApp(fixture, "public")
            const adminApp = buildConformanceApp(fixture, "admin")

            const refused = await fetchJson(
                publicApp,
                "/v1/__conformance/items?sort=updated",
            )
            expect(refused.response.status).toBe(422)
            expect((refused.body as { error: { code: string } }).error.code).toBe(
                "validation_failed",
            )

            const admin = await fetchJson(
                adminApp,
                "/v1/__conformance/admin/items?sort=updated&limit=2",
            )
            expect(admin.response.status).toBe(200)
            expect((admin.body as ListBody).data.map((row) => row.id)).toEqual([2, 3])
        },
    )

    test.skipIf(databaseUrl === null)(
        "a detail endpoint with an include parameter returns the named related data in one response",
        async () => {
            const fixture = await createFixture()
            await seedItems(fixture, [{ id: 10, name: "Included item", rating: 4.8 }])
            await fixture.db.insert(fixture.stats).values({ itemId: 10, views: 42 })
            await fixture.db.insert(fixture.owners).values({ itemId: 10, name: "Ana" })
            const app = buildConformanceApp(fixture)

            const both = await fetchJson(
                app,
                "/v1/__conformance/items/10?include=stats,owner",
            )
            expect(both.response.status).toBe(200)
            const body = both.body as {
                data: ItemRow
                included?: { stats?: { views: number }; owner?: { name: string } }
            }
            expect(body.data.id).toBe(10)
            expect(body.data.name).toBe("Included item")
            expect(body.included?.stats?.views).toBe(42)
            expect(body.included?.owner?.name).toBe("Ana")

            const none = await fetchJson(app, "/v1/__conformance/items/10")
            expect(none.response.status).toBe(200)
            expect((none.body as { included?: unknown }).included).toBeUndefined()

            const duplicate = await fetchJson(
                app,
                "/v1/__conformance/items/10?include=stats,stats",
            )
            expect(duplicate.response.status).toBe(200)
            expect(Object.keys((duplicate.body as { included: object }).included)).toEqual([
                "stats",
            ])

            const unknown = await fetchJson(
                app,
                "/v1/__conformance/items/10?include=menu",
            )
            expect(unknown.response.status).toBe(422)
            const envelope = unknown.body as {
                error: {
                    code: string
                    details: { issues?: Array<{ path: string }> }
                }
            }
            expect(envelope.error.code).toBe("validation_failed")
            expect(envelope.error.details.issues?.some((issue) => issue.path === "include")).toBe(
                true,
            )
        },
    )
})

describe("query contract", () => {
    test("the updated sort is forced to admin-only when declared", () => {
        const sorts = defineSorts({
            newest: { direction: "desc" },
            updated: { direction: "desc" },
        })
        expect(sorts.updated.adminOnly).toBe(true)
        expect(sorts.newest.adminOnly).toBe(false)
        expect(() =>
            defineSorts({
                updated: { direction: "desc", adminOnly: false },
            }),
        ).toThrow()
    })

    test("cursor codec refuses non-cursor values and mismatched directions", () => {
        expect(() => parseListQuery({ cursor: "%%%%" }, ITEM_LIST)).toThrow()
        expect(() =>
            parseListQuery(
                { sort: "newest", cursor: "eyJzIjoibmV3ZXN0In0" },
                ITEM_LIST,
            ),
        ).toThrow()
    })
})
