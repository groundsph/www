import { Elysia, t } from "elysia"
import { ApiError } from "../../contract/errors"
import type { Viewer } from "../../identity"
import { listQuerySchema } from "../../query"
import {
    approveCafe,
    bulkMarkAsChain,
    CAFE_MANAGE_LIST,
    deleteCafeAsAdmin,
    getCafeEditPermission,
    getCafeFilterOptions,
    getCafeRegion,
    listManageCafes,
    listPendingCafes,
    rejectCafe,
    setCafeTestFlag,
    unpublishCafe,
} from "./repository"

const nullableString = t.Union([t.String(), t.Null()])
const nullableNumber = t.Union([t.Number(), t.Null()])
const nullableBoolean = t.Union([t.Boolean(), t.Null()])
const nullableStringArray = t.Union([t.Array(t.String()), t.Null()])
const jsonValue = t.Any()

const idParamsSchema = t.Object({ id: t.String() })

const pageSchema = t.Object({
    next_cursor: nullableString,
    has_more: t.Boolean(),
    limit: t.Number(),
})

const contributorSchema = t.Object({
    id: t.String(),
    username: t.String(),
    display_name: t.String(),
    avatar_url: nullableString,
})

const managedCafeSchema = t.Object({
    id: t.String(),
    name: t.String(),
    slug: t.String(),
    description: nullableString,
    thumbnail: nullableString,
    gallery: nullableStringArray,
    address_display: t.String(),
    area: nullableString,
    city_municipality: t.String(),
    province: t.String(),
    region: t.String(),
    lat: nullableNumber,
    lng: nullableNumber,
    price_level: nullableString,
    coffee_style: nullableString,
    roaster: nullableString,
    brew_methods: nullableStringArray,
    specialty: nullableStringArray,
    milk_options: nullableStringArray,
    tags: nullableStringArray,
    operating_hours: jsonValue,
    socials: jsonValue,
    phone: nullableString,
    email: nullableString,
    website_url: nullableString,
    payment_methods: nullableString,
    has_wifi: nullableBoolean,
    has_smoking: nullableBoolean,
    has_sockets: nullableBoolean,
    has_aircon: nullableBoolean,
    has_parking: nullableBoolean,
    has_outdoor_seating: nullableBoolean,
    has_indoor_seating: nullableBoolean,
    has_restroom: nullableBoolean,
    has_bidet: nullableBoolean,
    has_non_dairy: nullableBoolean,
    has_decaf: nullableBoolean,
    is_pet_friendly: nullableBoolean,
    is_work_friendly: nullableBoolean,
    serves_food: nullableBoolean,
    is_active: nullableBoolean,
    is_published: nullableBoolean,
    is_verified: nullableBoolean,
    is_claimed: nullableBoolean,
    owner_ids: nullableStringArray,
    contributor_id: nullableString,
    featured_until: nullableString,
    created_at: nullableString,
    updated_at: nullableString,
    average_rating: nullableNumber,
    total_reviews: t.Number(),
    is_hidden_gem: t.Boolean(),
    finding_hint: nullableString,
    is_chain: t.Boolean(),
    is_halal_certified: t.Boolean(),
    straw_type: t.String(),
    straw_type_other: t.String(),
    badge_stamp_url: nullableString,
    is_test: t.Boolean(),
    contributor: t.Union([contributorSchema, t.Null()]),
})

const managedCafeListResponseSchema = t.Object({
    data: t.Array(managedCafeSchema),
    cafes: t.Array(managedCafeSchema),
    page: pageSchema,
})

const freshCafeFiltersSchema = {
    search: t.Optional(t.String({ maxLength: 200 })),
    province: t.Optional(t.String({ maxLength: 200 })),
    city: t.Optional(t.String({ maxLength: 200 })),
    city_municipality: t.Optional(t.String({ maxLength: 200 })),
    cityMunicipality: t.Optional(t.String({ maxLength: 200 })),
    region: t.Optional(t.String({ maxLength: 200 })),
    is_published: t.Optional(t.String()),
    isPublished: t.Optional(t.String()),
    status: t.Optional(t.String()),
    chain_filter: t.Optional(t.String()),
    chainFilter: t.Optional(t.String()),
    is_chain: t.Optional(t.String()),
    isChain: t.Optional(t.String()),
    sortBy: t.Optional(t.String()),
    sortOrder: t.Optional(t.String()),
    page: t.Optional(t.Numeric()),
    pageSize: t.Optional(t.Numeric()),
    page_size: t.Optional(t.Numeric()),
}

const manageCafeListQuerySchema = listQuerySchema({
    list: CAFE_MANAGE_LIST,
    access: "admin",
    filters: freshCafeFiltersSchema,
})

const pendingCafeListQuerySchema = listQuerySchema({
    list: CAFE_MANAGE_LIST,
    access: "admin",
    filters: freshCafeFiltersSchema,
})

const filtersResponseSchema = t.Object({
    provinces: t.Array(t.String()),
    cities: t.Array(
        t.Object({
            province: t.String(),
            cities: t.Array(t.String()),
        }),
    ),
    totalPublished: t.Number(),
    totalPending: t.Number(),
    total_published: t.Number(),
    total_pending: t.Number(),
    data: t.Object({
        provinces: t.Array(t.String()),
        cities: t.Array(
            t.Object({
                province: t.String(),
                cities: t.Array(t.String()),
            }),
        ),
        totalPublished: t.Number(),
        totalPending: t.Number(),
        total_published: t.Number(),
        total_pending: t.Number(),
    }),
})

const flexibleBodySchema = t.Optional(t.Any())

const bulkChainBodySchema = t.Optional(
    t.Object({
        cafe_ids: t.Optional(t.Array(t.String())),
        cafeIds: t.Optional(t.Array(t.String())),
        ids: t.Optional(t.Array(t.String())),
        is_chain: t.Optional(t.Boolean()),
        isChain: t.Optional(t.Boolean()),
    }),
)

const testFlagBodySchema = t.Optional(
    t.Object({
        is_test: t.Optional(t.Union([t.Boolean(), t.String()])),
        isTest: t.Optional(t.Union([t.Boolean(), t.String()])),
        test: t.Optional(t.Union([t.Boolean(), t.String()])),
    }),
)

const cafeDecisionResponseSchema = t.Object({
    success: t.Boolean(),
    id: t.String(),
    cafe_id: t.String(),
    status: t.String(),
    is_published: t.Optional(t.Boolean()),
    reason: t.Optional(nullableString),
})

const cafeDeleteResponseSchema = t.Object({
    success: t.Boolean(),
    id: t.String(),
    cafe_id: t.String(),
    deleted: t.Boolean(),
})

const bulkChainResponseSchema = t.Object({
    success: t.Boolean(),
    count: t.Number(),
    cafe_ids: t.Array(t.String()),
})

const testFlagResponseSchema = t.Object({
    success: t.Boolean(),
    id: t.String(),
    cafe_id: t.String(),
    is_test: t.Boolean(),
})

const editPermissionResponseSchema = t.Object({
    canEdit: t.Boolean(),
    can_edit: t.Boolean(),
    role: t.Union([t.String(), t.Null()]),
    data: t.Object({
        canEdit: t.Boolean(),
        can_edit: t.Boolean(),
        role: t.Union([t.String(), t.Null()]),
    }),
})

function requireViewer(context: unknown): Viewer {
    const viewer = (context as { viewer?: Viewer | null }).viewer ?? null
    if (!viewer) throw new ApiError("unauthenticated")
    return viewer
}

function userAgentOf(context: any): string | null {
    return context?.request?.headers?.get("user-agent") ?? null
}

function listResponse(result: {
    data: Awaited<ReturnType<typeof listManageCafes>>["data"]
    page: Awaited<ReturnType<typeof listManageCafes>>["page"]
}) {
    return { data: result.data, cafes: result.data, page: result.page }
}

export function manageCafesPlugin() {
    return new Elysia({ name: "grounds-manage-cafes" })
        .get(
            "/v1/manage/cafes/pending",
            async (context: any) => {
                const viewer = requireViewer(context)
                const result = await listPendingCafes(
                    viewer,
                    (context.query ?? {}) as Record<string, unknown>,
                )
                return listResponse(result)
            },
            {
                query: pendingCafeListQuerySchema,
                response: { 200: managedCafeListResponseSchema },
                auth: { staff: true },
                detail: {
                    tags: ["manage"],
                    summary:
                        "Pending cafe submissions, region-scoped for moderators, test cafes hidden",
                },
            } as any,
        )
        .get(
            "/v1/manage/cafes/filters",
            async (context: any) => {
                const viewer = requireViewer(context)
                const options = await getCafeFilterOptions(viewer)
                const payload = {
                    provinces: options.provinces,
                    cities: options.cities,
                    totalPublished: options.totalPublished,
                    totalPending: options.totalPending,
                    total_published: options.totalPublished,
                    total_pending: options.totalPending,
                }
                return { ...payload, data: payload }
            },
            {
                response: { 200: filtersResponseSchema },
                auth: { staff: true },
                detail: {
                    tags: ["manage"],
                    summary:
                        "Administrative cafe filter options and counts, region-scoped for moderators",
                },
            } as any,
        )
        .post(
            "/v1/manage/cafes/bulk-chain",
            async (context: any) => {
                const viewer = requireViewer(context)
                return bulkMarkAsChain(viewer, context.body, userAgentOf(context))
            },
            {
                body: bulkChainBodySchema,
                response: { 200: bulkChainResponseSchema },
                auth: { role: "admin" },
                detail: {
                    tags: ["manage"],
                    summary: "Bulk mark cafes as chain or non-chain (admin only)",
                },
            } as any,
        )
        .get(
            "/v1/manage/cafes",
            async (context: any) => {
                const viewer = requireViewer(context)
                const result = await listManageCafes(
                    viewer,
                    (context.query ?? {}) as Record<string, unknown>,
                )
                return listResponse(result)
            },
            {
                query: manageCafeListQuerySchema,
                response: { 200: managedCafeListResponseSchema },
                auth: { staff: true },
                detail: {
                    tags: ["manage"],
                    summary:
                        "Administrative cafe catalogue with cursor pagination, region-scoped for moderators",
                },
            } as any,
        )
        .post(
            "/v1/manage/cafes/:id/approve",
            async (context: any) => {
                const viewer = requireViewer(context)
                const id = String(context.params?.id ?? "")
                return approveCafe(viewer, id, context.body, userAgentOf(context))
                },
            {
                params: idParamsSchema,
                body: flexibleBodySchema,
                response: { 200: cafeDecisionResponseSchema },
                auth: {
                    staff: true,
                    region: ({ params }: { params: { id?: string } }) =>
                        getCafeRegion(String(params.id ?? "")),
                } as any,
                detail: {
                    tags: ["manage"],
                    summary:
                        "Approve a pending cafe submission, notifying the submitter (region-scoped)",
                },
            } as any,
        )
        .post(
            "/v1/manage/cafes/:id/reject",
            async (context: any) => {
                const viewer = requireViewer(context)
                const id = String(context.params?.id ?? "")
                return rejectCafe(viewer, id, context.body, userAgentOf(context))
            },
            {
                params: idParamsSchema,
                body: flexibleBodySchema,
                response: { 200: cafeDecisionResponseSchema },
                auth: {
                    staff: true,
                    region: ({ params }: { params: { id?: string } }) =>
                        getCafeRegion(String(params.id ?? "")),
                } as any,
                detail: {
                    tags: ["manage"],
                    summary:
                        "Reject a pending cafe submission with a reason, notifying the submitter (region-scoped)",
                },
            } as any,
        )
        .post(
            "/v1/manage/cafes/:id/unpublish",
            async (context: any) => {
                const viewer = requireViewer(context)
                const id = String(context.params?.id ?? "")
                return unpublishCafe(viewer, id, userAgentOf(context))
            },
            {
                params: idParamsSchema,
                response: { 200: cafeDecisionResponseSchema },
                auth: { role: "admin" },
                detail: {
                    tags: ["manage"],
                    summary: "Unpublish a cafe (admin only)",
                },
            } as any,
        )
        .delete(
            "/v1/manage/cafes/:id",
            async (context: any) => {
                const viewer = requireViewer(context)
                const id = String(context.params?.id ?? "")
                return deleteCafeAsAdmin(viewer, id, userAgentOf(context))
            },
            {
                params: idParamsSchema,
                response: { 200: cafeDeleteResponseSchema },
                auth: { role: "admin" },
                detail: {
                    tags: ["manage"],
                    summary: "Permanently delete a cafe (admin only)",
                },
            } as any,
        )
        .post(
            "/v1/manage/cafes/:id/test-flag",
            async (context: any) => {
                const viewer = requireViewer(context)
                const id = String(context.params?.id ?? "")
                return setCafeTestFlag(viewer, id, context.body, userAgentOf(context))
            },
            {
                params: idParamsSchema,
                body: testFlagBodySchema,
                response: { 200: testFlagResponseSchema },
                auth: { role: "admin" },
                detail: {
                    tags: ["manage"],
                    summary:
                        "Set the test-cafe flag (admin only); the explicit test-cafe surface",
                },
            } as any,
        )
        .get(
            "/v1/manage/cafes/:id/edit-permission",
            async (context: any) => {
                const viewer = requireViewer(context)
                const id = String(context.params?.id ?? "")
                const permission = await getCafeEditPermission(viewer, id)
                return { ...permission, data: permission }
            },
            {
                params: idParamsSchema,
                response: { 200: editPermissionResponseSchema },
                auth: { staff: true },
                detail: {
                    tags: ["manage"],
                    summary:
                        "Whether the calling staff member may edit this cafe, reflecting region scope",
                },
            } as any,
        )
}
