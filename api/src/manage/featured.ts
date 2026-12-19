import { Elysia, t } from "elysia"
import { ApiError } from "../contract/errors"
import type { Viewer } from "../identity"
import { failValidation, listQuerySchema } from "../query"
import { UUID_RE } from "./badges-repository"
import {
    checkFeaturedConflict,
    createFeaturedSchedule,
    deleteFeaturedSchedule,
    FEATURED_LIST,
    listFeaturedSchedules,
    normalizeRegionContext,
    parseFeaturedDate,
    parseFeaturedListParams,
    parseSlotType,
    searchCafesForFeatured,
    updateFeaturedSchedule,
    type CreateFeaturedInput,
    type UpdateFeaturedInput,
} from "./featured-repository"

const slotTypeSchema = t.Union([
    t.Literal("hero"),
    t.Literal("sidebar"),
    t.Literal("collection"),
    t.Literal("regional_spotlight"),
])

const nullableString = t.Union([t.String(), t.Null()])

const createFeaturedBody = t.Object({
    cafe_id: t.String(),
    start_date: t.String(),
    end_date: t.String(),
    slot_type: t.Optional(slotTypeSchema),
    region_context: t.Optional(nullableString),
    priority: t.Optional(t.Integer()),
    is_active: t.Optional(t.Boolean()),
    custom_title: t.Optional(nullableString),
    custom_description: t.Optional(nullableString),
    custom_image: t.Optional(nullableString),
})

const updateFeaturedBody = t.Object({
    cafe_id: t.Optional(t.String()),
    start_date: t.Optional(t.String()),
    end_date: t.Optional(t.String()),
    slot_type: t.Optional(slotTypeSchema),
    region_context: t.Optional(nullableString),
    priority: t.Optional(t.Integer()),
    is_active: t.Optional(t.Boolean()),
    custom_title: t.Optional(nullableString),
    custom_description: t.Optional(nullableString),
    custom_image: t.Optional(nullableString),
})


const nullableNumber = t.Union([t.Number(), t.Null()])

const pageSchema = t.Object({
    next_cursor: nullableString,
    has_more: t.Boolean(),
    limit: t.Number(),
})

const featuredCafeSchema = t.Object({
    id: t.String(),
    name: t.String(),
    slug: t.String(),
    thumbnail: t.String(),
    city_municipality: t.String(),
    region: t.String(),
})

const featuredScheduleSchema = t.Object({
    id: t.String(),
    cafe_id: t.String(),
    start_date: t.String(),
    end_date: t.String(),
    slot_type: slotTypeSchema,
    region_context: nullableString,
    is_active: t.Union([t.Boolean(), t.Null()]),
    priority: nullableNumber,
    custom_title: nullableString,
    custom_description: nullableString,
    custom_image: nullableString,
    created_at: nullableString,
    cafe: t.Union([featuredCafeSchema, t.Null()]),
})

const featuredListResponseSchema = t.Object({
    data: t.Array(featuredScheduleSchema),
    page: pageSchema,
})

const featuredScheduleResponseSchema = t.Object({
    data: featuredScheduleSchema,
})

const featuredDeleteResponseSchema = t.Object({
    data: t.Object({
        id: t.String(),
        deleted: t.Boolean(),
    }),
})

const featuredConflictResponseSchema = t.Object({
    data: t.Object({
        has_conflict: t.Boolean(),
        conflicting_cafe: nullableString,
    }),
})

const featuredCafeSearchResponseSchema = t.Object({
    data: t.Array(featuredCafeSchema),
})

const conflictQuerySchema = t.Object({
    start_date: t.String(),
    end_date: t.String(),
    region_context: t.Optional(t.String()),
    slot_type: t.Optional(t.String()),
    exclude_id: t.Optional(t.String()),
})

const searchQuerySchema = t.Object({
    q: t.Optional(t.String()),
    query: t.Optional(t.String()),
    limit: t.Optional(t.Numeric({ minimum: 1, maximum: 50 })),
})

function requireId(id: string | undefined): string {
    if (!id || !UUID_RE.test(id)) throw new ApiError("not_found")
    return id
}

function requireViewer(context: unknown): Viewer {
    const viewer = (context as { viewer?: Viewer | null }).viewer ?? null
    if (!viewer) throw new ApiError("unauthenticated")
    return viewer
}

export function manageFeaturedPlugin() {
    return new Elysia({ name: "grounds-manage-featured" })
        .get(
            "/v1/manage/featured/conflicts",
            async ({ query }) => {
                const startDate = parseFeaturedDate(query.start_date, "start_date")
                const endDate = parseFeaturedDate(query.end_date, "end_date")
                if (endDate.getTime() < startDate.getTime()) {
                    failValidation("end_date", "end_date must be on or after start_date.")
                }
                const slotType =
                    query.slot_type === undefined
                        ? "hero"
                        : parseSlotType(query.slot_type)
                const regionContext = normalizeRegionContext(
                    query.region_context ?? null,
                )
                let excludeId: string | null = null
                if (query.exclude_id !== undefined && query.exclude_id !== "") {
                    if (!UUID_RE.test(query.exclude_id)) {
                        failValidation("exclude_id", "exclude_id must be a UUID.")
                    }
                    excludeId = query.exclude_id
                }
                const result = await checkFeaturedConflict({
                    startDate,
                    endDate,
                    regionContext,
                    slotType,
                    excludeId,
                })
                return { data: result }
            },
            {
                query: conflictQuerySchema,
                response: { 200: featuredConflictResponseSchema },
                auth: { role: "admin" },
                detail: {
                    tags: ["manage"],
                    summary: "Check a featured window for conflicts before scheduling",
                },
            },
        )
        .get(
            "/v1/manage/featured/search-cafes",
            async ({ query }) => {
                const raw = query.q ?? query.query ?? ""
                const limit = query.limit === undefined ? 10 : Number(query.limit)
                return { data: await searchCafesForFeatured(raw, limit) }
            },
            {
                query: searchQuerySchema,
                response: { 200: featuredCafeSearchResponseSchema },
                auth: { role: "admin" },
                detail: { tags: ["manage"], summary: "Search published cafes for featured slots" },
            },
        )
        .get(
            "/v1/manage/featured",
            ({ query }) => {
                const params = parseFeaturedListParams(query as Record<string, unknown>)
                return listFeaturedSchedules(params)
            },
            {
                query: listQuerySchema({ list: FEATURED_LIST, access: "admin" }),
                response: { 200: featuredListResponseSchema },
                auth: { role: "admin" },
                detail: { tags: ["manage"], summary: "List featured schedules" },
            },
        )
        .post(
            "/v1/manage/featured",
            async (context) => {
                const viewer = requireViewer(context)
                const schedule = await createFeaturedSchedule(
                    context.body as CreateFeaturedInput,
                    {
                        id: viewer.id,
                        userAgent: context.request.headers.get("user-agent"),
                    },
                )
                if (context.set) context.set.status = 201
                return { data: schedule }
            },
            {
                body: createFeaturedBody,
                response: { 201: featuredScheduleResponseSchema },
                auth: { role: "admin" },
                detail: { tags: ["manage"], summary: "Create a featured schedule" },
            },
        )
        .patch(
            "/v1/manage/featured/:id",
            async (context) => {
                const viewer = requireViewer(context)
                const id = requireId(context.params.id)
                const schedule = await updateFeaturedSchedule(
                    id,
                    context.body as UpdateFeaturedInput,
                    {
                        id: viewer.id,
                        userAgent: context.request.headers.get("user-agent"),
                    },
                )
                if (!schedule) throw new ApiError("not_found")
                return { data: schedule }
            },
            {
                params: t.Object({ id: t.String() }),
                body: updateFeaturedBody,
                response: { 200: featuredScheduleResponseSchema },
                auth: { role: "admin" },
                detail: { tags: ["manage"], summary: "Edit a featured schedule" },
            },
        )
        .delete(
            "/v1/manage/featured/:id",
            async (context) => {
                const viewer = requireViewer(context)
                const id = requireId(context.params.id)
                const deleted = await deleteFeaturedSchedule(id, {
                    id: viewer.id,
                    userAgent: context.request.headers.get("user-agent"),
                })
                if (!deleted) throw new ApiError("not_found")
                return { data: { id: deleted.id, deleted: true } }
            },
            {
                params: t.Object({ id: t.String() }),
                response: { 200: featuredDeleteResponseSchema },
                auth: { role: "admin" },
                detail: { tags: ["manage"], summary: "Delete a featured schedule" },
            },
        )
}
