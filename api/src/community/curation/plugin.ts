import { t } from "elysia"
import { ApiError } from "../../contract/errors"
import { apiPath } from "../../platform"
import { listQuerySchema } from "../../query"
import {
    COLLECTION_PUBLIC_LIST,
    SAVED_COLLECTION_LIST,
    addCafeToCollection,
    createCollection,
    deleteCollection,
    getCollectionBySlug,
    getCollectionForEdit,
    listPublicCollections,
    listSavedCollections,
    listUserCollections,
    removeCafeFromCollection,
    toggleLikeCollection,
    toggleSaveCollection,
    updateCollection,
} from "./collections"
import {
    CRAWL_PUBLIC_LIST,
    SAVED_CRAWL_LIST,
    createCrawl,
    deleteCrawl,
    getCrawlById,
    getCrawlBySlug,
    listPublicCrawls,
    listSavedCrawls,
    listUserCrawls,
    reorderCrawl,
    reportCrawl,
    toggleLikeCrawl,
    toggleSaveCrawl,
    updateCrawl,
} from "./crawls"
import { resolveBetterAuthSession } from "../../identity/session"
import {
    collectionCafeMutationResponseSchema,
    collectionCafeRemovalResponseSchema,
    collectionCreateResponseSchema,
    collectionDeleteResponseSchema,
    collectionDetailSchema,
    collectionEditSchema,
    collectionLikeResponseSchema,
    collectionListResponseSchema,
    collectionSaveResponseSchema,
    collectionUpdateResponseSchema,
    crawlCreateResponseSchema,
    crawlDeleteResponseSchema,
    crawlDetailSchema,
    crawlLikeResponseSchema,
    crawlListResponseSchema,
    crawlReorderResponseSchema,
    crawlReportResponseSchema,
    crawlSaveResponseSchema,
    crawlUpdateResponseSchema,
    savedCollectionListResponseSchema,
    savedCrawlListResponseSchema,
} from "./schemas"
import { createOptionalViewerResolver } from "./shared"

type RouteContext = {
    request: Request
    params: Record<string, string | undefined>
    query: Record<string, unknown>
    body: unknown
    viewer?: { id: string } | null
    set: { status?: number | string; headers: Record<string, string | number | undefined> }
}

interface RouteHost {
    get(
        path: string,
        handler: (context: RouteContext) => unknown,
        options?: Record<string, unknown>,
    ): unknown
    post(
        path: string,
        handler: (context: RouteContext) => unknown,
        options?: Record<string, unknown>,
    ): unknown
    patch(
        path: string,
        handler: (context: RouteContext) => unknown,
        options?: Record<string, unknown>,
    ): unknown
    put(
        path: string,
        handler: (context: RouteContext) => unknown,
        options?: Record<string, unknown>,
    ): unknown
    delete(
        path: string,
        handler: (context: RouteContext) => unknown,
        options?: Record<string, unknown>,
    ): unknown
}

export interface CommunityCurationOptions {
    resolveSession?: (request: Request) => Promise<unknown> | unknown
}

const publicListQuerySchema = (list: typeof COLLECTION_PUBLIC_LIST) =>
    listQuerySchema({
        list,
        filters: {
            search: t.Optional(t.String()),
        },
    })

const savedListQuerySchema = (list: typeof SAVED_COLLECTION_LIST) =>
    listQuerySchema({
        list,
        filters: {
            search: t.Optional(t.String()),
        },
    })

const collectionListQuerySchema = publicListQuerySchema(COLLECTION_PUBLIC_LIST)
const collectionSavedQuerySchema = savedListQuerySchema(SAVED_COLLECTION_LIST)
const crawlListQuerySchema = publicListQuerySchema(CRAWL_PUBLIC_LIST)
const crawlSavedQuerySchema = savedListQuerySchema(SAVED_CRAWL_LIST)

const collectionBodySchema = t.Object({}, { additionalProperties: true })
const crawlBodySchema = t.Object({}, { additionalProperties: true })
const actionBodySchema = t.Optional(t.Object({}, { additionalProperties: true }))

function requireViewer(context: RouteContext): string {
    if (!context.viewer) throw new ApiError("unauthenticated")
    return context.viewer.id
}

function bodyRecord(context: RouteContext): Record<string, unknown> {
    const body = context.body
    if (!body || typeof body !== "object" || Array.isArray(body)) {
        return {}
    }
    return body as Record<string, unknown>
}

export function registerCommunityCuration(
    app: unknown,
    options: CommunityCurationOptions = {},
): void {
    const host = app as RouteHost
    const resolveSession =
        options.resolveSession ??
        ((request: Request) => resolveBetterAuthSession(request))
    const optionalViewerId = createOptionalViewerResolver(resolveSession)

    // ── Collections ────────────────────────────────────────────────────────
    host.get(
        apiPath("/community/collections"),
        async (context) => listPublicCollections(context.query),
        {
            query: collectionListQuerySchema,
            auth: "public",
            response: { 200: collectionListResponseSchema },
            detail: {
                tags: ["community"],
                summary: "Public collections with cursor pagination, sort and search",
            },
        },
    )

    host.post(
        apiPath("/community/collections"),
        async (context) => {
            const viewerId = requireViewer(context)
            context.set.status = 201
            return createCollection(bodyRecord(context), viewerId)
        },
        {
            body: collectionBodySchema,
            auth: "session",
            response: { 201: collectionCreateResponseSchema },
            detail: { tags: ["community"], summary: "Create a collection" },
        },
    )

    host.get(
        apiPath("/community/collections/:id"),
        async (context) => {
            const viewerId = await optionalViewerId(context.request)
            return getCollectionBySlug(
                context.params.id ?? "",
                viewerId,
                context.request.headers.get("host") ?? "",
            )
        },
        {
            params: t.Object({ id: t.String() }),
            auth: "public",
            response: { 200: collectionDetailSchema },
            detail: { tags: ["community"], summary: "A public collection by slug" },
        },
    )

    host.get(
        apiPath("/community/collections/:id/edit"),
        async (context) =>
            getCollectionForEdit(context.params.id ?? "", requireViewer(context)),
        {
            params: t.Object({ id: t.String() }),
            auth: "session",
            response: { 200: collectionEditSchema },
            detail: { tags: ["community"], summary: "The caller's collection for editing" },
        },
    )

    host.patch(
        apiPath("/community/collections/:id"),
        async (context) =>
            updateCollection(
                context.params.id ?? "",
                bodyRecord(context),
                requireViewer(context),
            ),
        {
            params: t.Object({ id: t.String() }),
            body: collectionBodySchema,
            auth: "session",
            response: { 200: collectionUpdateResponseSchema },
            detail: { tags: ["community"], summary: "Update the caller's collection" },
        },
    )

    host.delete(
        apiPath("/community/collections/:id"),
        async (context) =>
            deleteCollection(context.params.id ?? "", requireViewer(context)),
        {
            params: t.Object({ id: t.String() }),
            auth: "session",
            response: { 200: collectionDeleteResponseSchema },
            detail: { tags: ["community"], summary: "Delete the caller's collection" },
        },
    )

    host.post(
        apiPath("/community/collections/:id/cafes"),
        async (context) =>
            addCafeToCollection(
                context.params.id ?? "",
                bodyRecord(context),
                requireViewer(context),
            ),
        {
            params: t.Object({ id: t.String() }),
            body: collectionBodySchema,
            auth: "session",
            response: { 200: collectionCafeMutationResponseSchema },
            detail: { tags: ["community"], summary: "Add a cafe to the caller's collection" },
        },
    )

    host.delete(
        apiPath("/community/collections/:id/cafes/:cafeId"),
        async (context) =>
            removeCafeFromCollection(
                context.params.id ?? "",
                context.params.cafeId ?? "",
                requireViewer(context),
            ),
        {
            params: t.Object({ id: t.String(), cafeId: t.String() }),
            auth: "session",
            response: { 200: collectionCafeRemovalResponseSchema },
            detail: {
                tags: ["community"],
                summary: "Remove a cafe from the caller's collection",
            },
        },
    )

    host.post(
        apiPath("/community/collections/:id/like"),
        async (context) =>
            toggleLikeCollection(context.params.id ?? "", requireViewer(context)),
        {
            params: t.Object({ id: t.String() }),
            auth: "session",
            response: { 200: collectionLikeResponseSchema },
            detail: { tags: ["community"], summary: "Toggle a like on a collection" },
        },
    )

    host.post(
        apiPath("/community/collections/:id/save"),
        async (context) =>
            toggleSaveCollection(context.params.id ?? "", requireViewer(context)),
        {
            params: t.Object({ id: t.String() }),
            auth: "session",
            response: { 200: collectionSaveResponseSchema },
            detail: { tags: ["community"], summary: "Toggle saving a collection" },
        },
    )

    host.get(
        apiPath("/me/collections"),
        async (context) =>
            listUserCollections(requireViewer(context), context.query),
        {
            query: collectionListQuerySchema,
            auth: "session",
            response: { 200: collectionListResponseSchema },
            detail: { tags: ["community"], summary: "The caller's own collections" },
        },
    )

    host.get(
        apiPath("/me/collections/saved"),
        async (context) =>
            listSavedCollections(requireViewer(context), context.query),
        {
            query: collectionSavedQuerySchema,
            auth: "session",
            response: { 200: savedCollectionListResponseSchema },
            detail: { tags: ["community"], summary: "Collections the caller saved" },
        },
    )

    // ── Crawls ─────────────────────────────────────────────────────────────
    host.get(
        apiPath("/community/crawls"),
        async (context) => listPublicCrawls(context.query),
        {
            query: crawlListQuerySchema,
            auth: "public",
            response: { 200: crawlListResponseSchema },
            detail: {
                tags: ["community"],
                summary: "Public crawls with cursor pagination, sort and search",
            },
        },
    )

    host.post(
        apiPath("/community/crawls"),
        async (context) => {
            const viewerId = requireViewer(context)
            context.set.status = 201
            return createCrawl(bodyRecord(context), viewerId)
        },
        {
            body: crawlBodySchema,
            auth: "session",
            response: { 201: crawlCreateResponseSchema },
            detail: { tags: ["community"], summary: "Create a crawl" },
        },
    )

    host.get(
        apiPath("/community/crawls/slug/:slug"),
        async (context) => {
            const viewerId = await optionalViewerId(context.request)
            return getCrawlBySlug(
                context.params.slug ?? "",
                viewerId,
                context.request.headers.get("host") ?? "",
            )
        },
        {
            params: t.Object({ slug: t.String() }),
            auth: "public",
            response: { 200: crawlDetailSchema },
            detail: { tags: ["community"], summary: "A public crawl by slug" },
        },
    )

    host.get(
        apiPath("/community/crawls/:id"),
        async (context) => {
            const viewerId = await optionalViewerId(context.request)
            return getCrawlById(
                context.params.id ?? "",
                viewerId,
                context.request.headers.get("host") ?? "",
            )
        },
        {
            params: t.Object({ id: t.String() }),
            auth: "public",
            response: { 200: crawlDetailSchema },
            detail: { tags: ["community"], summary: "A public crawl by id" },
        },
    )

    host.patch(
        apiPath("/community/crawls/:id"),
        async (context) =>
            updateCrawl(
                context.params.id ?? "",
                bodyRecord(context),
                requireViewer(context),
            ),
        {
            params: t.Object({ id: t.String() }),
            body: crawlBodySchema,
            auth: "session",
            response: { 200: crawlUpdateResponseSchema },
            detail: { tags: ["community"], summary: "Update the caller's crawl" },
        },
    )

    host.put(
        apiPath("/community/crawls/:id/order"),
        async (context) =>
            reorderCrawl(
                context.params.id ?? "",
                bodyRecord(context),
                requireViewer(context),
            ),
        {
            params: t.Object({ id: t.String() }),
            body: actionBodySchema,
            auth: "session",
            response: { 200: crawlReorderResponseSchema },
            detail: { tags: ["community"], summary: "Reorder stops in the caller's crawl" },
        },
    )

    host.delete(
        apiPath("/community/crawls/:id"),
        async (context) =>
            deleteCrawl(context.params.id ?? "", requireViewer(context)),
        {
            params: t.Object({ id: t.String() }),
            auth: "session",
            response: { 200: crawlDeleteResponseSchema },
            detail: { tags: ["community"], summary: "Delete the caller's crawl" },
        },
    )

    host.post(
        apiPath("/community/crawls/:id/like"),
        async (context) =>
            toggleLikeCrawl(context.params.id ?? "", requireViewer(context)),
        {
            params: t.Object({ id: t.String() }),
            auth: "session",
            response: { 200: crawlLikeResponseSchema },
            detail: { tags: ["community"], summary: "Toggle a like on a crawl" },
        },
    )

    host.post(
        apiPath("/community/crawls/:id/save"),
        async (context) =>
            toggleSaveCrawl(context.params.id ?? "", requireViewer(context)),
        {
            params: t.Object({ id: t.String() }),
            auth: "session",
            response: { 200: crawlSaveResponseSchema },
            detail: { tags: ["community"], summary: "Toggle saving a crawl" },
        },
    )

    host.post(
        apiPath("/community/crawls/:id/report"),
        async (context) =>
            reportCrawl(
                context.params.id ?? "",
                bodyRecord(context),
                requireViewer(context),
            ),
        {
            params: t.Object({ id: t.String() }),
            body: actionBodySchema,
            auth: "session",
            response: { 200: crawlReportResponseSchema },
            detail: { tags: ["community"], summary: "Report a crawl once" },
        },
    )

    host.get(
        apiPath("/me/crawls"),
        async (context) => listUserCrawls(requireViewer(context), context.query),
        {
            query: crawlListQuerySchema,
            auth: "session",
            response: { 200: crawlListResponseSchema },
            detail: { tags: ["community"], summary: "The caller's own crawls" },
        },
    )

    host.get(
        apiPath("/me/crawls/saved"),
        async (context) => listSavedCrawls(requireViewer(context), context.query),
        {
            query: crawlSavedQuerySchema,
            auth: "session",
            response: { 200: savedCrawlListResponseSchema },
            detail: { tags: ["community"], summary: "Crawls the caller saved" },
        },
    )
}
