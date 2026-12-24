import type { Client, PoolClient } from "pg"
import { ApiError } from "../contract/errors"
import { withPgConnection } from "../pg"
import { shouldShowTestCafes } from "@/utils/filters"
import {
    applyCollectionOps,
    normalizeCollectionItems,
    type CollectionItem,
    type CollectionOp,
} from "./collections"
import type { CatalogueCafeRow } from "./catalogue"

export const SYNC_DATABASE_TIMEOUT_MS = 5000

function connectionString(databaseUrl?: string): string {
    const value = databaseUrl ?? process.env.DATABASE_URL
    if (!value) {
        throw new Error("DATABASE_URL is not configured")
    }
    return value
}

async function withClient<T>(
    databaseUrl: string | undefined,
    fn: (client: Client) => Promise<T>,
): Promise<T> {
    return withPgConnection(
        {
            connectionString: connectionString(databaseUrl),
            connectionTimeoutMillis: SYNC_DATABASE_TIMEOUT_MS,
            query_timeout: SYNC_DATABASE_TIMEOUT_MS,
        },
        fn,
    )
}

interface CatalogueQueryRow {
    id: string
    sync_id: string | number
    slug: string
    name: string
    lat: number | null
    lng: number | null
    city_municipality: string
    province: string
    region: string | null
    price_level: string
    is_chain: boolean | null
    thumbnail: string | null
    updated_at: Date | string
    average_rating: number | null
    total_reviews: number | null
    is_hidden_gem: boolean | null
    has_wifi: boolean | null
    has_sockets: boolean | null
    has_aircon: boolean | null
    is_pet_friendly: boolean | null
    is_work_friendly: boolean | null
    serves_food: boolean | null
    has_outdoor_seating: boolean | null
    has_parking: boolean | null
    is_halal_certified: boolean | null
    has_decaf: boolean | null
    has_non_dairy: boolean | null
    has_smoking: boolean | null
}

function asNumber(value: string | number): number {
    return typeof value === "number" ? value : Number(value)
}

export async function loadCatalogueRows(
    databaseUrl?: string,
): Promise<CatalogueCafeRow[]> {
    const includeTest = shouldShowTestCafes()
    return withClient(databaseUrl, async (client) => {
        const result = await client.query<CatalogueQueryRow>(
            `SELECT
                c.id,
                c.sync_id,
                c.slug,
                c.name,
                c.lat,
                c.lng,
                c.city_municipality,
                c.province,
                c.region,
                c.price_level,
                c.is_chain,
                c.thumbnail,
                c.updated_at,
                s.average_rating,
                s.total_reviews,
                c.is_hidden_gem,
                c.has_wifi,
                c.has_sockets,
                c.has_aircon,
                c.is_pet_friendly,
                c.is_work_friendly,
                c.serves_food,
                c.has_outdoor_seating,
                c.has_parking,
                c.is_halal_certified,
                c.has_decaf,
                c.has_non_dairy,
                c.has_smoking
            FROM cafes c
            LEFT JOIN cafe_rating_stats s ON s.cafe_id = c.id
            WHERE c.is_published = true
              AND c.is_active = true
              ${includeTest ? "" : "AND c.is_test = false"}
            ORDER BY c.sync_id ASC`,
        )
        return result.rows.map((row) => ({
            id: row.id,
            syncId: asNumber(row.sync_id),
            slug: row.slug,
            name: row.name,
            lat: row.lat === null ? null : Number(row.lat),
            lng: row.lng === null ? null : Number(row.lng),
            city: row.city_municipality,
            province: row.province,
            region: row.region,
            priceLevel: row.price_level,
            isChain: Boolean(row.is_chain),
            thumbnail: row.thumbnail,
            rating:
                row.average_rating === null ? null : Number(row.average_rating),
            reviewCount: Number(row.total_reviews ?? 0),
            updatedAt:
                row.updated_at instanceof Date
                    ? row.updated_at
                    : new Date(row.updated_at),
            isHiddenGem: row.is_hidden_gem,
            amenities: {
                wifi: row.has_wifi,
                sockets: row.has_sockets,
                aircon: row.has_aircon,
                petFriendly: row.is_pet_friendly,
                workFriendly: row.is_work_friendly,
                servesFood: row.serves_food,
                outdoor: row.has_outdoor_seating,
                parking: row.has_parking,
                halal: row.is_halal_certified,
                decaf: row.has_decaf,
                nonDairy: row.has_non_dairy,
                smoking: row.has_smoking,
            },
        }))
    })
}

interface CollectionRow {
    id: string
    title: string
    slug: string
    description: string | null
    cover_image: string | null
    items: unknown
    item_count: number | null
    is_public: boolean | null
    created_at: Date | string
    updated_at: Date | string
    revision: string | number
}

export interface SyncCollectionItem {
    cafe_id: string
    /** Surrogate id in the compact catalogue index, when the cafe exists. */
    i?: number
    note?: string
}

export interface SyncCollection {
    id: string
    title: string
    slug: string
    description: string | null
    cover_image: string | null
    items: SyncCollectionItem[]
    item_count: number
    is_public: boolean
    revision: number
    created_at: string
    updated_at: string
}

function iso(value: Date | string): string {
    const date = value instanceof Date ? value : new Date(value)
    return date.toISOString()
}

async function loadSyncIdMap(
    client: Client | PoolClient,
    items: CollectionItem[],
): Promise<Map<string, number>> {
    const map = new Map<string, number>()
    const ids = [
        ...new Set(
            items
                .map((item) => item.cafeId)
                .filter((id) =>
                    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
                        id,
                    ),
                ),
        ),
    ]
    if (ids.length === 0) return map
    const result = await client.query<{ id: string; sync_id: string | number }>(
        `SELECT id, sync_id FROM cafes WHERE id = ANY($1::uuid[])`,
        [ids],
    )
    for (const row of result.rows) {
        map.set(row.id, asNumber(row.sync_id))
    }
    return map
}

async function mapCollection(
    client: Client | PoolClient,
    row: CollectionRow,
): Promise<SyncCollection> {
    const normalized = normalizeCollectionItems(row.items)
    const syncIds = await loadSyncIdMap(client, normalized)
    const items: SyncCollectionItem[] = normalized.map((item) => {
        const mapped: SyncCollectionItem = { cafe_id: item.cafeId }
        const syncId = syncIds.get(item.cafeId)
        if (syncId !== undefined) mapped.i = syncId
        if (item.note !== undefined) mapped.note = item.note
        return mapped
    })
    return {
        id: row.id,
        title: row.title,
        slug: row.slug,
        description: row.description,
        cover_image: row.cover_image,
        items,
        item_count: Number(row.item_count ?? items.length),
        is_public: Boolean(row.is_public),
        revision: asNumber(row.revision),
        created_at: iso(row.created_at),
        updated_at: iso(row.updated_at),
    }
}

const COLLECTION_COLUMNS = `id, title, slug, description, cover_image, items,
    item_count, is_public, created_at, updated_at, revision`

export async function loadCollectionsForUser(
    databaseUrl: string | undefined,
    userId: string,
): Promise<SyncCollection[]> {
    return withClient(databaseUrl, async (client) => {
        const result = await client.query<CollectionRow>(
            `SELECT ${COLLECTION_COLUMNS}
             FROM collections
             WHERE user_id = $1
             ORDER BY updated_at DESC, id ASC`,
            [userId],
        )
        const collections: SyncCollection[] = []
        for (const row of result.rows) {
            collections.push(await mapCollection(client, row))
        }
        return collections
    })
}

export interface ReconcileCollectionsResult {
    collection: SyncCollection
}

const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function reconcileCollectionOps(
    databaseUrl: string | undefined,
    userId: string,
    collectionId: string,
    baseRevision: number,
    ops: CollectionOp[],
): Promise<SyncCollection> {
    if (!UUID_RE.test(collectionId)) throw new ApiError("not_found")
    return withClient(databaseUrl, async (client) => {
        await client.query("BEGIN")
        try {
            const selected = await client.query<CollectionRow>(
                `SELECT ${COLLECTION_COLUMNS}
                 FROM collections
                 WHERE id = $1 AND user_id = $2
                 FOR UPDATE`,
                [collectionId, userId],
            )
            const row = selected.rows[0]
            if (!row) {
                await client.query("ROLLBACK")
                throw new ApiError("not_found")
            }
            const current = await mapCollection(client, row)
            if (current.revision !== baseRevision) {
                await client.query("ROLLBACK")
                throw new ApiError("conflict", {
                    details: {
                        collection_id: collectionId,
                        current_revision: current.revision,
                        collection: current,
                    },
                })
            }

            const addedCafeIds = [
                ...new Set(
                    ops
                        .filter(
                            (op): op is Extract<CollectionOp, { op: "add" }> =>
                                op.op === "add",
                        )
                        .map((op) => op.cafe_id),
                ),
            ]
            for (const cafeId of addedCafeIds) {
                if (!UUID_RE.test(cafeId)) {
                    throw new ApiError("validation_failed", {
                        details: {
                            issues: [
                                {
                                    path: "ops.cafe_id",
                                    message: "Invalid cafe id.",
                                },
                            ],
                        },
                    })
                }
                const exists = await client.query(
                    `SELECT 1 FROM cafes WHERE id = $1`,
                    [cafeId],
                )
                if (exists.rowCount === 0) {
                    throw new ApiError("not_found", {
                        details: { cafe_id: cafeId },
                    })
                }
            }

            const before = normalizeCollectionItems(row.items)
            const after = applyCollectionOps(before, ops)
            if (JSON.stringify(before) === JSON.stringify(after)) {
                await client.query("COMMIT")
                return current
            }

            const updated = await client.query<CollectionRow>(
                `UPDATE collections
                 SET items = $1::jsonb,
                     item_count = $2
                 WHERE id = $3 AND user_id = $4
                 RETURNING ${COLLECTION_COLUMNS}`,
                [JSON.stringify(after), after.length, collectionId, userId],
            )
            await client.query("COMMIT")
            return await mapCollection(client, updated.rows[0])
        } catch (error) {
            await client.query("ROLLBACK").catch(() => {})
            throw error
        }
    })
}

export interface SyncReportInput {
    packVersion: string
    schemaVersion: number
    deviceId?: string | null
    appVersion?: string | null
}

export interface RecordedSyncReport {
    reported_at: string
}

export async function recordSyncReport(
    databaseUrl: string | undefined,
    userId: string,
    input: SyncReportInput,
): Promise<RecordedSyncReport> {
    return withClient(databaseUrl, async (client) => {
        const result = await client.query<{ reported_at: Date | string }>(
            `INSERT INTO sync_reports
                (user_id, device_id, pack_version, schema_version, app_version)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING reported_at`,
            [
                userId,
                input.deviceId ?? null,
                input.packVersion,
                input.schemaVersion,
                input.appVersion ?? null,
            ],
        )
        return { reported_at: iso(result.rows[0].reported_at) }
    })
}
