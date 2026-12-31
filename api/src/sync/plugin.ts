import { createHash } from "node:crypto"
import { Elysia, t } from "elysia"
import type { HeaderBag } from "../contract"
import { ApiError } from "../contract/errors"
import {
    loadPlatformConfig,
    type PlatformConfig,
} from "../platform/config"
import { resolveBetterAuthSession } from "../identity/session"
import type { IdentitySessionResolver } from "../identity/types"
import {
    buildCatalogueManifest,
    buildCatalogueSnapshot,
} from "./catalogue"
import {
    loadCatalogueRows,
    loadCollectionsForUser,
    reconcileCollectionOps,
    recordSyncReport,
} from "./repository"
import type { CollectionOp } from "./collections"

const compactCafeSchema = t.Object({
    i: t.Number(),
    s: t.String(),
    n: t.String(),
    la: t.Optional(t.Number()),
    ln: t.Optional(t.Number()),
    c: t.Number(),
    p: t.Number(),
    pl: t.Number(),
    ch: t.Optional(t.Number()),
    t: t.Optional(t.String()),
    r: t.Optional(t.Number()),
    rc: t.Optional(t.Number()),
    am: t.Optional(t.Number()),
    hg: t.Optional(t.Number()),
    rg: t.Optional(t.Number()),
    u: t.Number(),
})

const snapshotSchema = t.Object({
    schema_version: t.Number(),
    count: t.Number(),
    cities: t.Array(t.String()),
    provinces: t.Array(t.String()),
    regions: t.Array(t.String()),
    cafes: t.Array(compactCafeSchema),
})

const manifestSchema = t.Object({
    pack_version: t.String(),
    schema_version: t.Number(),
    count: t.Number(),
    bytes: t.Number(),
    sha256: t.String(),
    url: t.String(),
    min_app_version: t.String(),
})

const collectionItemSchema = t.Object({
    cafe_id: t.String(),
    i: t.Optional(t.Number()),
    note: t.Optional(t.String()),
})

const collectionSchema = t.Object({
    id: t.String(),
    title: t.String(),
    slug: t.String(),
    description: t.Union([t.String(), t.Null()]),
    cover_image: t.Union([t.String(), t.Null()]),
    items: t.Array(collectionItemSchema),
    item_count: t.Number(),
    is_public: t.Boolean(),
    revision: t.Number(),
    created_at: t.String(),
    updated_at: t.String(),
})

const collectionListSchema = t.Object({
    collections: t.Array(collectionSchema),
})

const addOpSchema = t.Object({
    op: t.Literal("add"),
    cafe_id: t.String(),
    position: t.Optional(t.Number()),
    note: t.Optional(t.String()),
})

const removeOpSchema = t.Object({
    op: t.Literal("remove"),
    cafe_id: t.String(),
})

const moveOpSchema = t.Object({
    op: t.Literal("move"),
    cafe_id: t.String(),
    position: t.Number(),
})

const opsBodySchema = t.Object({
    base_revision: t.Number(),
    ops: t.Array(t.Union([addOpSchema, removeOpSchema, moveOpSchema])),
})

const reconcileResponseSchema = t.Object({
    revision: t.Number(),
    collection: collectionSchema,
})

const reportBodySchema = t.Object({
    pack_version: t.String({ minLength: 1, maxLength: 128 }),
    schema_version: t.Integer({ minimum: 1 }),
    device_id: t.Optional(t.String({ maxLength: 128 })),
    app_version: t.Optional(t.String({ maxLength: 64 })),
})

const reportResponseSchema = t.Object({
    recorded: t.Boolean(),
    pack_version: t.String(),
    schema_version: t.Number(),
    reported_at: t.String(),
})

function matchesIfNoneMatch(header: string | null, etag: string): boolean {
    if (!header) return false
    return header.split(",").some((part) => {
        const candidate = part.trim()
        if (candidate === "*") return true
        return candidate.replace(/^W\//, "") === etag
    })
}

function etagFor(value: string): string {
    return `"${createHash("sha256").update(value).digest("hex")}"`
}

export interface SyncPluginOptions {
    databaseUrl?: string
    platform?: PlatformConfig
    resolveSession?: IdentitySessionResolver
}

function noBodyResponse(
    status: number,
    headers: HeaderBag,
): Response {
    const output = new Headers()
    for (const [key, value] of Object.entries(headers)) {
        if (value !== undefined) output.set(key, String(value))
    }
    return new Response(null, { status, headers: output })
}

export function syncPlugin(options: SyncPluginOptions = {}) {
    const databaseUrl = options.databaseUrl
    const platform = options.platform ?? loadPlatformConfig(process.env)
    const resolveSession = options.resolveSession ?? resolveBetterAuthSession

    async function requireUserId(request: Request): Promise<string> {
        const session = await resolveSession(request)
        if (!session) throw new ApiError("unauthenticated")
        const record = session as {
            userId?: string
            id?: string
            user?: { id?: string }
        }
        const userId = record.userId ?? record.user?.id ?? record.id
        if (!userId) throw new ApiError("unauthenticated")
        return userId
    }

    return new Elysia({ name: "grounds-sync" })
        .get(
            "/v1/platform/sync/cafes",
            async ({ request, set }) => {
                const built = buildCatalogueSnapshot(
                    await loadCatalogueRows(databaseUrl),
                )
                const etag = `"${built.sha256}"`
                set.headers["etag"] = etag
                set.headers["cache-control"] =
                    "public, max-age=60, stale-while-revalidate=300"
                if (matchesIfNoneMatch(request.headers.get("if-none-match"), etag)) {
                    set.status = 304
                    return noBodyResponse(304, set.headers) as unknown as typeof built.snapshot
                }
                return built.snapshot
            },
            {
                response: { 200: snapshotSchema },
                auth: "public",
                detail: {
                    tags: ["platform"],
                    summary: "Compact offline catalogue snapshot",
                },
            },
        )
        .get(
            "/v1/platform/sync/cafes/manifest",
            async ({ request, set }) => {
                const built = buildCatalogueSnapshot(
                    await loadCatalogueRows(databaseUrl),
                )
                const manifest = buildCatalogueManifest({
                    count: built.snapshot.count,
                    bytes: built.bytes.byteLength,
                    sha256: built.sha256,
                    cdnBase: platform.cdnBase,
                    minAppVersion: platform.minAppVersion,
                })
                const etag = etagFor(JSON.stringify(manifest))
                set.headers["etag"] = etag
                set.headers["cache-control"] =
                    "public, max-age=60, stale-while-revalidate=300"
                if (matchesIfNoneMatch(request.headers.get("if-none-match"), etag)) {
                    set.status = 304
                    return noBodyResponse(304, set.headers) as unknown as typeof manifest
                }
                return manifest
            },
            {
                response: { 200: manifestSchema },
                auth: "public",
                detail: {
                    tags: ["platform"],
                    summary: "Offline catalogue manifest",
                },
            },
        )
        .get(
            "/v1/platform/sync/collections",
            async ({ request, set }) => {
                const userId = await requireUserId(request)
                set.headers["cache-control"] = "private, no-store"
                set.headers["vary"] = "Authorization"
                const collections = await loadCollectionsForUser(
                    databaseUrl,
                    userId,
                )
                return { collections }
            },
            {
                response: { 200: collectionListSchema },
                auth: "session",
                detail: {
                    tags: ["platform"],
                    summary: "Caller's collections with per-collection revisions",
                },
            },
        )
        .post(
            "/v1/platform/sync/collections/:id/ops",
            async ({ params, body, request, set }) => {
                const userId = await requireUserId(request)
                set.headers["cache-control"] = "private, no-store"
                set.headers["vary"] = "Authorization"
                const collection = await reconcileCollectionOps(
                    databaseUrl,
                    userId,
                    params.id,
                    body.base_revision,
                    body.ops as CollectionOp[],
                )
                return { revision: collection.revision, collection }
            },
            {
                params: t.Object({ id: t.String() }),
                body: opsBodySchema,
                response: { 200: reconcileResponseSchema },
                auth: "session",
                detail: {
                    tags: ["platform"],
                    summary: "Reconcile an offline collection write against its revision",
                },
            },
        )
        .post(
            "/v1/platform/sync/report",
            async ({ body, request, set }) => {
                const userId = await requireUserId(request)
                set.headers["cache-control"] = "private, no-store"
                set.headers["vary"] = "Authorization"
                const recorded = await recordSyncReport(databaseUrl, userId, {
                    packVersion: body.pack_version,
                    schemaVersion: body.schema_version,
                    deviceId: body.device_id ?? null,
                    appVersion: body.app_version ?? null,
                })
                set.status = 202
                return {
                    recorded: true,
                    pack_version: body.pack_version,
                    schema_version: body.schema_version,
                    reported_at: recorded.reported_at,
                }
            },
            {
                body: reportBodySchema,
                response: { 202: reportResponseSchema },
                auth: "session",
                detail: {
                    tags: ["platform"],
                    summary: "Report the catalogue pack version a client applied",
                },
            },
        )
}
