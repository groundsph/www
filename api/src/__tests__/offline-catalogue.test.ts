import { afterAll, describe, expect, test } from "bun:test"
import { createHash, randomUUID } from "node:crypto"
import { Client } from "pg"
import { createApp } from "../app"
import {
    CATALOGUE_SCHEMA_VERSION,
    CATALOGUE_SNAPSHOT_MAX_BYTES,
    CatalogueSchemaUnsupportedError,
    acceptCatalogueManifest,
    buildCatalogueManifest,
    buildCatalogueSnapshot,
    parseCatalogueManifest,
    parseCataloguePack,
    CatalogueValidationError,
    type CatalogueCafeRow,
    type CatalogueManifest,
    type CatalogueSnapshot,
} from "../sync"
import { reachableDatabaseUrl } from "./support"

const databaseUrl = await reachableDatabaseUrl()

interface ErrorBody {
    error: {
        code: string
        details: Record<string, unknown>
    }
}

const cleanupUserIds: string[] = []
const cleanupCafeIds: string[] = []
let cleanupClient: Client | null = null

async function dbClient(): Promise<Client> {
    if (!cleanupClient) {
        cleanupClient = new Client({ connectionString: databaseUrl! })
        await cleanupClient.connect()
    }
    return cleanupClient
}

afterAll(async () => {
    if (cleanupClient && databaseUrl) {
        if (cleanupCafeIds.length > 0) {
            await cleanupClient
                .query("DELETE FROM cafe_rating_stats WHERE cafe_id = ANY($1::uuid[])", [
                    cleanupCafeIds,
                ])
                .catch(() => {})
            await cleanupClient
                .query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [cleanupCafeIds])
                .catch(() => {})
        }
        if (cleanupUserIds.length > 0) {
            await cleanupClient
                .query("DELETE FROM sync_reports WHERE user_id = ANY($1::uuid[])", [
                    cleanupUserIds,
                ])
                .catch(() => {})
            await cleanupClient
                .query("DELETE FROM collections WHERE user_id = ANY($1::uuid[])", [
                    cleanupUserIds,
                ])
                .catch(() => {})
            await cleanupClient
                .query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [cleanupUserIds])
                .catch(() => {})
        }
        await cleanupClient.end().catch(() => {})
        cleanupClient = null
    }
})

async function insertUser(): Promise<string> {
    const id = randomUUID()
    const client = await dbClient()
    await client.query(
        `INSERT INTO "user" (id, name, email, email_verified, role)
         VALUES ($1, $2, $3, true, 'user')`,
        [id, `Sync Test ${id.slice(0, 8)}`, `sync-${id}@example.test`],
    )
    cleanupUserIds.push(id)
    return id
}

interface CafeAmenityFixture {
    wifi?: boolean | null
    sockets?: boolean | null
    aircon?: boolean | null
    petFriendly?: boolean | null
    workFriendly?: boolean | null
    servesFood?: boolean | null
    outdoor?: boolean | null
    parking?: boolean | null
    halal?: boolean | null
    decaf?: boolean | null
    nonDairy?: boolean | null
    smoking?: boolean | null
}

interface CafeFixtureInput {
    slug?: string
    name?: string
    isPublished?: boolean
    isActive?: boolean
    isTest?: boolean
    isChain?: boolean
    thumbnail?: string | null
    city?: string
    province?: string
    region?: string
    priceLevel?: string
    lat?: number | null
    lng?: number | null
    rating?: number | null
    reviewCount?: number
    updatedAt?: string
    isHiddenGem?: boolean | null
    amenities?: CafeAmenityFixture
}

async function insertCafe(input: CafeFixtureInput = {}): Promise<{ id: string; slug: string; syncId: number }> {
    const id = randomUUID()
    const suffix = id.slice(0, 8)
    const slug = input.slug ?? `sync-cafe-${suffix}`
    const client = await dbClient()
    const amenities = input.amenities ?? {}
    await client.query(
        `INSERT INTO cafes (
            id, name, slug, address_display, city_municipality, province,
            region, price_level, lat, lng, is_chain, thumbnail, is_published,
            is_active, is_test, updated_at, is_hidden_gem,
            has_wifi, has_sockets, has_aircon, is_pet_friendly,
            is_work_friendly, serves_food, has_outdoor_seating, has_parking,
            is_halal_certified, has_decaf, has_non_dairy, has_smoking
        ) VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8::price_level, $9, $10, $11, $12,
            $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25,
            $26, $27, $28, $29
        )`,
        [
            id,
            input.name ?? `Sync Cafe ${suffix}`,
            slug,
            "123 Test Street",
            input.city ?? "Makati",
            input.province ?? "Metro Manila",
            input.region ?? "NCR",
            input.priceLevel ?? "mid",
            input.lat === undefined ? 14.5547 : input.lat,
            input.lng === undefined ? 121.0244 : input.lng,
            input.isChain ?? false,
            input.thumbnail === undefined
                ? `https://cdn.grounds.ph/cafes/${id}/cover.webp`
                : input.thumbnail,
            input.isPublished ?? true,
            input.isActive ?? true,
            input.isTest ?? false,
            input.updatedAt ?? "2026-12-11T10:00:00.000Z",
            input.isHiddenGem ?? false,
            amenities.wifi ?? null,
            amenities.sockets ?? null,
            amenities.aircon ?? null,
            amenities.petFriendly ?? null,
            amenities.workFriendly ?? null,
            amenities.servesFood ?? null,
            amenities.outdoor ?? null,
            amenities.parking ?? null,
            amenities.halal ?? null,
            amenities.decaf ?? null,
            amenities.nonDairy ?? null,
            amenities.smoking ?? null,
        ],
    )
    if (input.rating !== null && input.rating !== undefined) {
        await client.query(
            `INSERT INTO cafe_rating_stats (cafe_id, average_rating, total_reviews)
             VALUES ($1, $2, $3)
             ON CONFLICT (cafe_id) DO UPDATE SET
                average_rating = EXCLUDED.average_rating,
                total_reviews = EXCLUDED.total_reviews`,
            [id, input.rating, input.reviewCount ?? 0],
        )
    } else if (input.reviewCount !== undefined) {
        await client.query(
            `INSERT INTO cafe_rating_stats (cafe_id, average_rating, total_reviews)
             VALUES ($1, NULL, $2)
             ON CONFLICT (cafe_id) DO UPDATE SET total_reviews = EXCLUDED.total_reviews`,
            [id, input.reviewCount],
        )
    }
    cleanupCafeIds.push(id)
    const row = await client.query<{ sync_id: string }>(
        `SELECT sync_id FROM cafes WHERE id = $1`,
        [id],
    )
    return { id, slug, syncId: Number(row.rows[0].sync_id) }
}

async function insertCollection(
    userId: string,
    items: Array<{ cafeId: string; note?: string }>,
    title = "Offline Favourites",
): Promise<string> {
    const id = randomUUID()
    const client = await dbClient()
    await client.query(
        `INSERT INTO collections (id, user_id, title, slug, items, item_count, is_public)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, true)`,
        [
            id,
            userId,
            title,
            `sync-collection-${id.slice(0, 8)}`,
            JSON.stringify(items),
            items.length,
        ],
    )
    return id
}

function createSyncApp(database = databaseUrl, userId?: string) {
    const app = createApp({
        databaseUrl: database ?? undefined,
        cdnBase: "https://cdn.grounds.ph",
        apiBase: "https://api.grounds.ph",
        minimumClientVersion: "2.0.0",
        identity: userId
            ? {
                  resolveSession: async (request: Request) => {
                      const cookie = request.headers.get("cookie") ?? ""
                      const match = cookie.match(
                          /(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=([^;]+)/,
                      )
                      if (!match) return null
                      if (match[1] !== `token-${userId}`) return null
                      return {
                          id: `session-${userId}`,
                          userId,
                          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                          user: {
                              id: userId,
                              email: `sync-${userId}@example.test`,
                              name: "Sync Test",
                              image: null,
                          },
                      }
                  },
                  loadProfile: async (id: string) =>
                      id === userId
                          ? {
                                id,
                                username: `sync-${id.slice(0, 8)}`,
                                role: "user" as const,
                                isPrivate: false,
                                profileCompleted: true,
                                moderatorRegions: [],
                            }
                          : null,
              }
            : undefined,
    })
    return app
}

function cookieFor(userId: string): string {
    return `better-auth.session_token=token-${userId}`
}

async function fetchSnapshot(app: ReturnType<typeof createSyncApp>) {
    return app.handle(new Request("http://localhost/v1/platform/sync/cafes"))
}

async function fetchManifest(app: ReturnType<typeof createSyncApp>) {
    return app.handle(
        new Request("http://localhost/v1/platform/sync/cafes/manifest"),
    )
}

describe.skipIf(databaseUrl === null)("offline catalogue snapshot and manifest", () => {
    test("the catalogue snapshot returns every published cafe and excludes Test cafes", async () => {
        const publishedA = await insertCafe({
            name: "Kapihan Published",
            rating: 4.6,
            reviewCount: 42,
            isChain: true,
        })
        const publishedB = await insertCafe({
            name: "Timpla Published",
            rating: 4.2,
            reviewCount: 7,
        })
        const testCafe = await insertCafe({
            name: "Test Cafe Fixture",
            isTest: true,
        })
        const draft = await insertCafe({
            name: "Draft Cafe Fixture",
            isPublished: false,
        })
        const deactivated = await insertCafe({
            name: "Deactivated Cafe Fixture",
            isActive: false,
        })

        const app = createSyncApp()
        const response = await fetchSnapshot(app)
        expect(response.status).toBe(200)
        expect(response.headers.get("etag")).toBeTruthy()
        expect(response.headers.get("cache-control")).toContain("public")
        const snapshot = (await response.json()) as CatalogueSnapshot

        expect(snapshot.schema_version).toBe(CATALOGUE_SCHEMA_VERSION)
        expect(snapshot.count).toBe(snapshot.cafes.length)
        const slugs = new Set(snapshot.cafes.map((cafe) => cafe.s))
        expect(slugs.has(publishedA.slug)).toBe(true)
        expect(slugs.has(publishedB.slug)).toBe(true)
        expect(slugs.has(testCafe.slug)).toBe(false)
        expect(slugs.has(draft.slug)).toBe(false)
        expect(slugs.has(deactivated.slug)).toBe(false)

        const row = snapshot.cafes.find((cafe) => cafe.s === publishedA.slug)!
        expect(row.i).toBe(publishedA.syncId)
        expect(row.n).toBe("Kapihan Published")
        expect(row.la).toBe(14.5547)
        expect(row.ln).toBe(121.0244)
        expect(snapshot.cities[row.c]).toBe("Makati")
        expect(snapshot.provinces[row.p]).toBe("Metro Manila")
        expect(row.pl).toBe(1)
        expect(row.ch).toBe(1)
        expect(row.r).toBe(4.6)
        expect(row.rc).toBe(42)
        expect(row.t).toMatch(/^[0-9a-f]{4}$/)
        expect(row.u).toBe(1796983200)
        // No 36-character UUIDs travel in the compact index.
        expect(JSON.stringify(snapshot)).not.toContain(publishedA.id)
        expect(JSON.stringify(snapshot)).not.toContain(testCafe.id)
    })

    test("a cafe's amenities, hidden-gem flag, and region round-trip through the pack", async () => {
        const cafe = await insertCafe({
            name: "Pack Fields Cafe",
            region: "Cordillera Administrative Region",
            isHiddenGem: true,
            amenities: {
                wifi: true,
                sockets: true,
                aircon: false,
                workFriendly: null,
                halal: true,
                smoking: false,
            },
        })
        const app = createSyncApp()
        const response = await fetchSnapshot(app)
        expect(response.status).toBe(200)
        const snapshot = (await response.json()) as CatalogueSnapshot

        const row = snapshot.cafes.find((item) => item.s === cafe.slug)!
        // Bit order: wifi(0), sockets(1), aircon(2), pet-friendly(3),
        // work-friendly(4), serves-food(5), outdoor(6), parking(7),
        // halal(8), decaf(9), non-dairy(10), smoking(11).
        expect(row.am).toBe(1 | 2 | (1 << 8))
        expect(row.hg).toBe(1)
        expect(row.rg).toBeDefined()
        expect(snapshot.regions![row.rg!]).toBe("Cordillera Administrative Region")

        const parsed = parseCataloguePack(snapshot)
        const parsedRow = parsed.cafes.find((item) => item.s === cafe.slug)!
        expect(parsedRow.am).toBe(1 | 2 | (1 << 8))
        expect(parsedRow.hg).toBe(1)
        expect(parsed.regions![parsedRow.rg!]).toBe("Cordillera Administrative Region")
    })

    test("a cafe removed from the catalogue is absent from the next snapshot", async () => {
        const keeping = await insertCafe({ name: "Keeping Cafe" })
        const leaving = await insertCafe({ name: "Leaving Cafe" })
        const app = createSyncApp()

        const first = await fetchSnapshot(app)
        const firstEtag = first.headers.get("etag")
        const firstBody = (await first.json()) as CatalogueSnapshot
        expect(firstBody.cafes.some((cafe) => cafe.s === leaving.slug)).toBe(true)
        expect(firstBody.cafes.some((cafe) => cafe.s === keeping.slug)).toBe(true)

        // Unpublish (the catalogue's own removal path) and delete a second
        // cafe outright: neither may reappear in the next snapshot.
        const client = await dbClient()
        await client.query("UPDATE cafes SET is_published = false WHERE id = $1", [
            leaving.id,
        ])
        const deleted = await insertCafe({ name: "Deleted Cafe" })
        await client.query("DELETE FROM cafes WHERE id = $1", [deleted.id])

        const second = await fetchSnapshot(app)
        const secondEtag = second.headers.get("etag")
        const secondBody = (await second.json()) as CatalogueSnapshot
        expect(secondBody.cafes.some((cafe) => cafe.s === leaving.slug)).toBe(false)
        expect(secondBody.cafes.some((cafe) => cafe.s === deleted.slug)).toBe(false)
        expect(secondBody.cafes.some((cafe) => cafe.s === keeping.slug)).toBe(true)
        expect(secondEtag).not.toBe(firstEtag)
    })

    test("the manifest separates schema version from pack version and refuses an unknown pack schema", async () => {
        const cafe = await insertCafe({ name: "Manifest Cafe", rating: 4.4, reviewCount: 9 })
        const app = createSyncApp()

        const snapshotResponse = await fetchSnapshot(app)
        const snapshotText = await snapshotResponse.text()
        const snapshot = JSON.parse(snapshotText) as CatalogueSnapshot

        const manifestResponse = await fetchManifest(app)
        expect(manifestResponse.status).toBe(200)
        const manifest = parseCatalogueManifest(await manifestResponse.json())
        expect(manifest.schema_version).toBe(snapshot.schema_version)
        expect(typeof manifest.pack_version).toBe("string")
        expect(manifest.pack_version).not.toBe(String(manifest.schema_version))
        expect(manifest.pack_version).not.toBe(manifest.schema_version as unknown)
        expect(manifest.count).toBe(snapshot.count)
        expect(manifest.bytes).toBe(Buffer.byteLength(snapshotText, "utf8"))
        expect(manifest.sha256).toBe(
            createHash("sha256").update(snapshotText).digest("hex"),
        )
        expect(manifest.min_app_version).toBe("2.0.0")
        expect(manifest.url).toBe(
            `https://cdn.grounds.ph/packs/cafes/${manifest.sha256}.json`,
        )
        expect(manifest.url).not.toContain("api.grounds.ph")

        // A client accepts the manifest and pack it understands, and refuses
        // a pack whose schema version changed even if the pack version is
        // syntactically valid.
        expect(acceptCatalogueManifest(manifest).schema_version).toBe(
            CATALOGUE_SCHEMA_VERSION,
        )
        expect(() =>
            acceptCatalogueManifest({
                ...manifest,
                schema_version: manifest.schema_version + 1,
            }),
        ).toThrow(CatalogueSchemaUnsupportedError)
        expect(() =>
            parseCataloguePack({
                ...snapshot,
                schema_version: manifest.schema_version + 1,
            }),
        ).toThrow(CatalogueSchemaUnsupportedError)
        expect(parseCataloguePack(snapshot).count).toBe(snapshot.count)

        // A content change moves pack_version while schema_version stays put.
        await insertCafe({ name: "Manifest Cafe Two" })
        const nextManifestResponse = await fetchManifest(app)
        const nextManifest = (await nextManifestResponse.json()) as CatalogueManifest
        expect(nextManifest.schema_version).toBe(manifest.schema_version)
        expect(nextManifest.pack_version).not.toBe(manifest.pack_version)
        expect(nextManifest.sha256).not.toBe(manifest.sha256)
        expect(nextManifest.url).not.toBe(manifest.url)
        expect(snapshot.cafes.some((row) => row.s === cafe.slug)).toBe(true)
    })

    test("an unchanged snapshot returns no body", async () => {
        await insertCafe({ name: "Conditional Cafe" })
        const app = createSyncApp()

        const first = await fetchSnapshot(app)
        expect(first.status).toBe(200)
        const etag = first.headers.get("etag")
        expect(etag).toMatch(/^"[0-9a-f]{64}"$/)
        const firstBody = await first.text()
        expect(firstBody.length).toBeGreaterThan(0)

        const unchanged = await app.handle(
            new Request("http://localhost/v1/platform/sync/cafes", {
                headers: { "if-none-match": etag! },
            }),
        )
        expect(unchanged.status).toBe(304)
        expect(unchanged.headers.get("etag")).toBe(etag)
        expect(await unchanged.text()).toBe("")

        const manifestFirst = await fetchManifest(app)
        const manifestEtag = manifestFirst.headers.get("etag")
        expect(manifestFirst.status).toBe(200)
        await manifestFirst.text()
        const manifestUnchanged = await app.handle(
            new Request("http://localhost/v1/platform/sync/cafes/manifest", {
                headers: { "if-none-match": manifestEtag! },
            }),
        )
        expect(manifestUnchanged.status).toBe(304)
        expect(await manifestUnchanged.text()).toBe("")
        expect(manifestUnchanged.headers.get("etag")).toBe(manifestEtag)
    })

    test("the compact index stays under the declared size for 116 cafes", () => {
        const cities = ["Makati", "Quezon City", "Cebu City", "Davao City", "Iloilo City"]
        const provinces = ["Metro Manila", "Cebu", "Davao del Sur", "Iloilo"]
        const rows: CatalogueCafeRow[] = Array.from({ length: 116 }, (_, index) => ({
            id: `uuid-${index}`,
            syncId: index + 1,
            slug: `cafe-number-${index + 1}-specialty-coffee`,
            name: `Specialty Coffee Roasters ${index + 1}`,
            lat: 14.5995 + (index % 10) * 0.01,
            lng: 120.9842 + (index % 10) * 0.01,
            city: cities[index % cities.length]!,
            province: provinces[index % provinces.length]!,
            priceLevel: ["budget", "mid", "premium", "luxury"][index % 4]!,
            isChain: index % 5 === 0,
            thumbnail: `https://cdn.grounds.ph/cafes/${index}/cover.webp`,
            rating: 3.5 + (index % 15) / 10,
            reviewCount: index % 50,
            updatedAt: new Date(Date.UTC(2026, 11, 11, 10, 0, 0)),
        }))

        const built = buildCatalogueSnapshot(rows)
        expect(built.snapshot.count).toBe(116)
        expect(CATALOGUE_SCHEMA_VERSION).toBe(1)
        expect(built.snapshot.schema_version).toBe(1)
        expect(built.bytes.byteLength).toBeLessThanOrEqual(
            CATALOGUE_SNAPSHOT_MAX_BYTES,
        )
        const manifest = buildCatalogueManifest({
            count: built.snapshot.count,
            bytes: built.bytes.byteLength,
            sha256: built.sha256,
            cdnBase: "https://cdn.grounds.ph",
            minAppVersion: "2.0.0",
        })
        expect(manifest.schema_version).toBe(1)
        expect(manifest.bytes).toBe(built.bytes.byteLength)
        expect(manifest.sha256).toBe(
            createHash("sha256").update(built.bytes).digest("hex"),
        )
        expect(Object.keys(manifest).sort()).toEqual(
            [
                "bytes",
                "count",
                "min_app_version",
                "pack_version",
                "schema_version",
                "sha256",
                "url",
            ].sort(),
        )
        const parsed = parseCataloguePack(built.snapshot)
        expect(parsed.cafes[0]!.i).toBe(1)
        expect(JSON.stringify(built.snapshot)).not.toContain("uuid-0")
    })

    test("the manifest's pack bytes are addressed on the CDN, not served by the API", async () => {
        await insertCafe({ name: "CDN Address Cafe" })
        const app = createSyncApp()
        const manifestResponse = await fetchManifest(app)
        const manifest = (await manifestResponse.json()) as CatalogueManifest
        const packUrl = new URL(manifest.url)
        expect(packUrl.origin).toBe("https://cdn.grounds.ph")
        expect(packUrl.pathname).toBe(`/packs/cafes/${manifest.sha256}.json`)
        expect(packUrl.origin).not.toBe("https://api.grounds.ph")

        // The API does not serve the pack bytes itself.
        const apiPath = await app.handle(
            new Request(`http://localhost${packUrl.pathname}`),
        )
        expect(apiPath.status).toBe(404)
    })

    test("the operator report endpoint records the applied pack version", async () => {
        const userId = await insertUser()
        const app = createSyncApp(databaseUrl, userId)
        const response = await app.handle(
            new Request("http://localhost/v1/platform/sync/report", {
                method: "POST",
                headers: {
                    "content-type": "application/json",
                    cookie: cookieFor(userId),
                },
                body: JSON.stringify({
                    pack_version: "cafes-0123456789abcdef",
                    schema_version: CATALOGUE_SCHEMA_VERSION,
                    device_id: "device-1",
                    app_version: "2.0.0",
                }),
            }),
        )
        expect(response.status).toBe(202)
        const body = (await response.json()) as {
            recorded: boolean
            pack_version: string
            schema_version: number
            reported_at: string
        }
        expect(body.recorded).toBe(true)
        expect(body.pack_version).toBe("cafes-0123456789abcdef")
        expect(body.schema_version).toBe(CATALOGUE_SCHEMA_VERSION)
        expect(Number.isNaN(Date.parse(body.reported_at))).toBe(false)

        const client = await dbClient()
        const rows = await client.query(
            `SELECT pack_version, schema_version, device_id, app_version
             FROM sync_reports WHERE user_id = $1`,
            [userId],
        )
        expect(rows.rows).toEqual([
            {
                pack_version: "cafes-0123456789abcdef",
                schema_version: CATALOGUE_SCHEMA_VERSION,
                device_id: "device-1",
                app_version: "2.0.0",
            },
        ])
    })
})

describe.skipIf(databaseUrl === null)("offline collection sync", () => {
    test("a person's collections carry a revision and a write reconciles against it", async () => {
        const userId = await insertUser()
        const otherUserId = await insertUser()
        const cafeA = await insertCafe({ name: "Collection Cafe A" })
        const cafeB = await insertCafe({ name: "Collection Cafe B" })
        const collectionId = await insertCollection(userId, [
            { cafeId: cafeA.id, note: "Order the pour over" },
        ])
        const otherCollectionId = await insertCollection(otherUserId, [
            { cafeId: cafeA.id },
        ])
        const app = createSyncApp(databaseUrl, userId)

        const anonymous = await app.handle(
            new Request("http://localhost/v1/platform/sync/collections"),
        )
        expect(anonymous.status).toBe(401)

        const list = await app.handle(
            new Request("http://localhost/v1/platform/sync/collections", {
                headers: { cookie: cookieFor(userId) },
            }),
        )
        expect(list.status).toBe(200)
        expect(list.headers.get("cache-control")).toBe("private, no-store")
        expect(list.headers.get("vary")).toContain("Authorization")
        const listed = (await list.json()) as {
            collections: Array<{
                id: string
                revision: number
                items: Array<{ cafe_id: string; i?: number; note?: string }>
                item_count: number
            }>
        }
        const mine = listed.collections.find((item) => item.id === collectionId)!
        expect(mine.revision).toBe(1)
        expect(mine.item_count).toBe(1)
        expect(mine.items).toEqual([
            { cafe_id: cafeA.id, i: cafeA.syncId, note: "Order the pour over" },
        ])
        expect(listed.collections.some((item) => item.id === otherCollectionId)).toBe(
            false,
        )

        const addWrite = await app.handle(
            new Request(
                `http://localhost/v1/platform/sync/collections/${collectionId}/ops`,
                {
                    method: "POST",
                    headers: {
                        "content-type": "application/json",
                        cookie: cookieFor(userId),
                    },
                    body: JSON.stringify({
                        base_revision: 1,
                        ops: [{ op: "add", cafe_id: cafeB.id, position: 0 }],
                    }),
                },
            ),
        )
        expect(addWrite.status).toBe(200)
        const added = (await addWrite.json()) as {
            revision: number
            collection: {
                revision: number
                item_count: number
                items: Array<{ cafe_id: string; i?: number }>
            }
        }
        expect(added.revision).toBe(2)
        expect(added.collection.revision).toBe(2)
        expect(added.collection.item_count).toBe(2)
        expect(added.collection.items.map((item) => item.cafe_id)).toEqual([
            cafeB.id,
            cafeA.id,
        ])
        expect(added.collection.items[0]!.i).toBe(cafeB.syncId)

        // A stale offline write is refused and handed the current revision so
        // the client can reconcile rather than overwrite.
        const staleWrite = await app.handle(
            new Request(
                `http://localhost/v1/platform/sync/collections/${collectionId}/ops`,
                {
                    method: "POST",
                    headers: {
                        "content-type": "application/json",
                        cookie: cookieFor(userId),
                    },
                    body: JSON.stringify({
                        base_revision: 1,
                        ops: [{ op: "remove", cafe_id: cafeA.id }],
                    }),
                },
            ),
        )
        expect(staleWrite.status).toBe(409)
        const staleBody = (await staleWrite.json()) as ErrorBody & {
            error: {
                details: {
                    current_revision: number
                    collection: { revision: number }
                }
            }
        }
        expect(staleBody.error.code).toBe("conflict")
        expect(staleBody.error.details.current_revision).toBe(2)
        expect(staleBody.error.details.collection.revision).toBe(2)

        const reconciledWrite = await app.handle(
            new Request(
                `http://localhost/v1/platform/sync/collections/${collectionId}/ops`,
                {
                    method: "POST",
                    headers: {
                        "content-type": "application/json",
                        cookie: cookieFor(userId),
                    },
                    body: JSON.stringify({
                        base_revision: 2,
                        ops: [{ op: "remove", cafe_id: cafeA.id }],
                    }),
                },
            ),
        )
        expect(reconciledWrite.status).toBe(200)
        const reconciled = (await reconciledWrite.json()) as {
            revision: number
            collection: {
                item_count: number
                items: Array<{ cafe_id: string }>
            }
        }
        expect(reconciled.revision).toBe(3)
        expect(reconciled.collection.item_count).toBe(1)
        expect(reconciled.collection.items.map((item) => item.cafe_id)).toEqual([
            cafeB.id,
        ])

        // Replaying an already-applied add is idempotent and does not bump
        // the revision again.
        const replay = await app.handle(
            new Request(
                `http://localhost/v1/platform/sync/collections/${collectionId}/ops`,
                {
                    method: "POST",
                    headers: {
                        "content-type": "application/json",
                        cookie: cookieFor(userId),
                    },
                    body: JSON.stringify({
                        base_revision: 3,
                        ops: [{ op: "add", cafe_id: cafeB.id, position: 0 }],
                    }),
                },
            ),
        )
        expect(replay.status).toBe(200)
        expect(((await replay.json()) as { revision: number }).revision).toBe(3)

        // Another person's collection is not visible or writable.
        const strangerWrite = await app.handle(
            new Request(
                `http://localhost/v1/platform/sync/collections/${otherCollectionId}/ops`,
                {
                    method: "POST",
                    headers: {
                        "content-type": "application/json",
                        cookie: cookieFor(userId),
                    },
                    body: JSON.stringify({
                        base_revision: 1,
                        ops: [{ op: "remove", cafe_id: cafeA.id }],
                    }),
                },
            ),
        )
        expect(strangerWrite.status).toBe(404)
    }, 30_000)
})

describe("offline catalogue validators", () => {
    test("a pack with an unknown schema version is refused before apply", () => {
        const snapshot: CatalogueSnapshot = {
            schema_version: CATALOGUE_SCHEMA_VERSION,
            count: 0,
            cities: [],
            provinces: [],
            regions: [],
            cafes: [],
        }
        expect(parseCataloguePack(snapshot)).toEqual(snapshot)
        expect(() =>
            parseCataloguePack({ ...snapshot, schema_version: 99 }),
        ).toThrow(CatalogueSchemaUnsupportedError)
        expect(() =>
            parseCataloguePack(snapshot, { supportedSchemaVersion: 2 }),
        ).toThrow(CatalogueSchemaUnsupportedError)
    })

    test("a pack in the old shape without the additive fields still validates", () => {
        const oldShape = {
            schema_version: 1,
            count: 1,
            cities: ["Makati"],
            provinces: ["Metro Manila"],
            cafes: [
                {
                    i: 1,
                    s: "old-shape-cafe",
                    n: "Old Shape Cafe",
                    c: 0,
                    p: 0,
                    pl: 1,
                    u: 1796983200,
                },
            ],
        }
        const parsed = parseCataloguePack(oldShape)
        expect(parsed.schema_version).toBe(1)
        expect(parsed.regions).toEqual([])
        expect(parsed.cafes[0]!.am).toBeUndefined()
        expect(parsed.cafes[0]!.hg).toBeUndefined()
        expect(parsed.cafes[0]!.rg).toBeUndefined()
    })

    test("missing amenities leave absent bits and missing hg/rg keys are omitted", () => {
        const base = {
            id: "uuid-base",
            name: "Missing Fields Cafe",
            lat: 14.5547,
            lng: 121.0244,
            city: "Makati",
            province: "Metro Manila",
            priceLevel: "mid",
            isChain: false,
            thumbnail: null,
            rating: null,
            reviewCount: 0,
            updatedAt: new Date(Date.UTC(2026, 11, 11, 10, 0, 0)),
        }
        const built = buildCatalogueSnapshot([
            {
                ...base,
                syncId: 1,
                slug: "partial-amenities",
                amenities: { wifi: true, sockets: null, aircon: false },
            },
            {
                ...base,
                syncId: 2,
                slug: "missing-fields",
            },
            {
                ...base,
                syncId: 3,
                slug: "unknown-gem-region",
                isHiddenGem: null,
                region: null,
            },
            {
                ...base,
                syncId: 4,
                slug: "known-false-gem",
                isHiddenGem: false,
                region: "NCR",
            },
        ])

        const partial = built.snapshot.cafes.find((cafe) => cafe.s === "partial-amenities")!
        expect(partial.am).toBe(1)
        expect(partial.am! & (1 << 1)).toBe(0)
        expect(partial.am! & (1 << 2)).toBe(0)

        const missing = built.snapshot.cafes.find((cafe) => cafe.s === "missing-fields")!
        expect("am" in missing).toBe(false)
        expect("hg" in missing).toBe(false)
        expect("rg" in missing).toBe(false)

        const unknown = built.snapshot.cafes.find((cafe) => cafe.s === "unknown-gem-region")!
        expect("am" in unknown).toBe(false)
        expect("hg" in unknown).toBe(false)
        expect("rg" in unknown).toBe(false)

        const knownFalse = built.snapshot.cafes.find((cafe) => cafe.s === "known-false-gem")!
        expect(knownFalse.hg).toBe(0)
        expect(knownFalse.rg).toBeDefined()
        expect(built.snapshot.regions[knownFalse.rg!]).toBe("NCR")
    })

    test("the regions dictionary covers every referenced index with no orphan indices", () => {
        const base = {
            id: "uuid-region",
            name: "Region Cafe",
            lat: null,
            lng: null,
            city: "Makati",
            province: "Metro Manila",
            priceLevel: "mid",
            isChain: false,
            thumbnail: null,
            rating: null,
            reviewCount: 0,
            updatedAt: new Date(Date.UTC(2026, 11, 11, 10, 0, 0)),
        }
        const built = buildCatalogueSnapshot([
            { ...base, syncId: 1, slug: "region-a", region: "NCR" },
            { ...base, syncId: 2, slug: "region-b", region: "CAR" },
            { ...base, syncId: 3, slug: "region-c", region: "NCR" },
            { ...base, syncId: 4, slug: "region-missing", region: null },
        ])
        expect(built.snapshot.regions).toEqual(["CAR", "NCR"])
        const referenced = new Set<number>()
        for (const cafe of built.snapshot.cafes) {
            if (cafe.s === "region-missing") {
                expect(cafe.rg).toBeUndefined()
                continue
            }
            expect(cafe.rg).toBeDefined()
            expect(cafe.rg!).toBeGreaterThanOrEqual(0)
            expect(cafe.rg!).toBeLessThan(built.snapshot.regions.length)
            expect(built.snapshot.regions[cafe.rg!]).toBeTruthy()
            referenced.add(cafe.rg!)
        }
        expect([...referenced].sort()).toEqual(
            built.snapshot.regions.map((_, index) => index),
        )

        expect(() =>
            parseCataloguePack({
                ...built.snapshot,
                regions: ["CAR"],
                cafes: [{ ...built.snapshot.cafes[0]!, rg: 1 }],
                count: 1,
            }),
        ).toThrow(CatalogueValidationError)
    })
})
