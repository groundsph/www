import {
    and,
    asc,
    desc,
    eq,
    gte,
    ilike,
    isNull,
    lte,
    ne,
    sql,
    type SQL,
    type SQLWrapper,
} from "drizzle-orm"
import { db } from "@/db"
import { cafes, featuredSchedules, systemLogs } from "@/db/schema"
import { ApiError } from "../contract/errors"
import {
    buildPage,
    defineList,
    defineSorts,
    failValidation,
    keysetAfter,
    keysetOrderBy,
    parseListQuery,
    type CursorValue,
    type DecodedCursor,
    type PageResult,
} from "../query"
import { auditValues } from "./audit-log"
import { UUID_RE } from "./badges-repository"

export const featuredScheduleColumns = {
    id: featuredSchedules.id,
    cafeId: featuredSchedules.cafeId,
    startDate: featuredSchedules.startDate,
    endDate: featuredSchedules.endDate,
    priority: featuredSchedules.priority,
    slotType: featuredSchedules.slotType,
    regionContext: featuredSchedules.regionContext,
    customTitle: featuredSchedules.customTitle,
    customDescription: featuredSchedules.customDescription,
    customImage: featuredSchedules.customImage,
    isActive: featuredSchedules.isActive,
    createdAt: featuredSchedules.createdAt,
} as const

const SLOT_TYPES = [
    "hero",
    "sidebar",
    "collection",
    "regional_spotlight",
] as const
export type SlotType = (typeof SLOT_TYPES)[number]

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0]

function asDb(tx: Transaction): typeof db {
    return tx as unknown as typeof db
}

function writeAudit(
    tx: Transaction,
    entry: Parameters<typeof auditValues>[0],
): Promise<unknown> {
    return tx.insert(systemLogs).values(auditValues(entry))
}

export function parseSlotType(value: unknown, field = "slot_type"): SlotType {
    if (typeof value === "string" && (SLOT_TYPES as readonly string[]).includes(value)) {
        return value as SlotType
    }
    failValidation(field, `slot_type must be one of: ${SLOT_TYPES.join(", ")}.`)
}

export function parseFeaturedDate(value: unknown, field: string): Date {
    if (typeof value !== "string" || value.trim() === "") {
        failValidation(field, `${field} must be an ISO-8601 date or date-time.`)
    }
    const parsed = new Date(value)
    if (Number.isNaN(parsed.getTime())) {
        failValidation(field, `${field} must be an ISO-8601 date or date-time.`)
    }
    return parsed
}

export function normalizeRegionContext(
    value: unknown,
    field = "region_context",
): string | null {
    if (value === null || value === undefined) return null
    if (typeof value !== "string") {
        failValidation(field, `${field} must be a string or null.`)
    }
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : null
}

function dateOnly(date: Date): string {
    return date.toISOString().slice(0, 10)
}

function optionalString(
    value: unknown,
    field: string,
): string | null {
    if (value === null || value === undefined) return null
    if (typeof value !== "string") {
        failValidation(field, `${field} must be a string or null.`)
    }
    return value
}

export interface FeaturedScheduleRow {
    id: string
    cafe_id: string
    start_date: string
    end_date: string
    slot_type: SlotType
    region_context: string | null
    is_active: boolean | null
    priority: number | null
    custom_title: string | null
    custom_description: string | null
    custom_image: string | null
    created_at: string | null
    cafe: {
        id: string
        name: string
        slug: string
        thumbnail: string
        city_municipality: string
        region: string
    } | null
}

interface FeaturedJoinRow {
    id: string
    cafeId: string
    startDate: Date
    endDate: Date
    slotType: string
    regionContext: string | null
    priority: number | null
    customTitle: string | null
    customDescription: string | null
    customImage: string | null
    isActive: boolean | null
    createdAt: Date | null
    cafeName: string | null
    cafeSlug: string | null
    cafeThumbnail: string | null
    cafeCity: string | null
    cafeRegion: string | null
}

function toFeaturedSchedule(row: FeaturedJoinRow): FeaturedScheduleRow {
    return {
        id: row.id,
        cafe_id: row.cafeId,
        start_date: dateOnly(row.startDate),
        end_date: dateOnly(row.endDate),
        slot_type: row.slotType as SlotType,
        region_context: row.regionContext,
        is_active: row.isActive,
        priority: row.priority,
        custom_title: row.customTitle,
        custom_description: row.customDescription,
        custom_image: row.customImage,
        created_at: row.createdAt?.toISOString() ?? null,
        cafe: row.cafeName
            ? {
                  id: row.cafeId,
                  name: row.cafeName,
                  slug: row.cafeSlug ?? "",
                  thumbnail: row.cafeThumbnail ?? "",
                  city_municipality: row.cafeCity ?? "",
                  region: row.cafeRegion ?? "",
              }
            : null,
    }
}

function selectFeatured() {
    return db
        .select({
            id: featuredSchedules.id,
            cafeId: featuredSchedules.cafeId,
            startDate: featuredSchedules.startDate,
            endDate: featuredSchedules.endDate,
            slotType: featuredSchedules.slotType,
            regionContext: featuredSchedules.regionContext,
            priority: featuredSchedules.priority,
            customTitle: featuredSchedules.customTitle,
            customDescription: featuredSchedules.customDescription,
            customImage: featuredSchedules.customImage,
            isActive: featuredSchedules.isActive,
            createdAt: featuredSchedules.createdAt,
            cafeName: cafes.name,
            cafeSlug: cafes.slug,
            cafeThumbnail: cafes.thumbnail,
            cafeCity: cafes.cityMunicipality,
            cafeRegion: cafes.region,
        })
        .from(featuredSchedules)
        .leftJoin(cafes, eq(featuredSchedules.cafeId, cafes.id))
}

// ============================================
// List
// ============================================

const FEATURED_SORTS = defineSorts({
    start: { direction: "desc" },
    priority: { direction: "desc" },
    created: { direction: "desc" },
})

export const FEATURED_LIST = defineList({
    sorts: FEATURED_SORTS,
    defaultSort: "start",
    defaultLimit: 20,
    maxLimit: 100,
})

export interface FeaturedListParams {
    sort: string
    direction: "asc" | "desc"
    limit: number
    cursor: DecodedCursor | null
}

export function parseFeaturedListParams(
    query: Record<string, unknown>,
): FeaturedListParams {
    const parsed = parseListQuery(query, FEATURED_LIST, { access: "admin" })
    return {
        sort: parsed.sort,
        direction: parsed.direction,
        limit: parsed.limit,
        cursor: parsed.cursor as DecodedCursor | null,
    }
}

function featuredSortExpression(sort: string): SQLWrapper {
    switch (sort) {
        case "start":
            return featuredSchedules.startDate
        case "priority":
            return sql<number>`coalesce(${featuredSchedules.priority}, 0)`
        case "created":
            return sql<Date>`coalesce(${featuredSchedules.createdAt}, to_timestamp(0))`
        default:
            throw new Error(`Unsupported featured sort: ${sort}`)
    }
}

function featuredCursorValue(sort: string, row: FeaturedJoinRow): CursorValue {
    switch (sort) {
        case "start":
            return row.startDate.toISOString()
        case "priority":
            return Number(row.priority ?? 0)
        case "created":
            return (row.createdAt ?? new Date(0)).toISOString()
        default:
            throw new Error(`Unsupported featured sort: ${sort}`)
    }
}

export async function listFeaturedSchedules(
    params: FeaturedListParams,
): Promise<PageResult<FeaturedScheduleRow>> {
    const sortColumn = featuredSortExpression(params.sort)
    const idText = sql<string>`${featuredSchedules.id}::text`
    const base = selectFeatured()
    const filtered = params.cursor
        ? base.where(keysetAfter(sortColumn, idText, params.cursor))
        : base
    const rows = await filtered
        .orderBy(...keysetOrderBy(sortColumn, idText, params.direction))
        .limit(params.limit + 1)

    const page = buildPage(rows, params.limit, (row) => ({
        sort: params.sort,
        direction: params.direction,
        value: featuredCursorValue(params.sort, row),
        id: row.id,
    }))

    return {
        data: page.data.map(toFeaturedSchedule),
        page: page.page,
    }
}

// ============================================
// Conflict detection
// ============================================

export interface ConflictInput {
    startDate: Date
    endDate: Date
    regionContext: string | null
    slotType: SlotType
    excludeId?: string | null
}

export interface FeaturedConflict {
    id: string
    conflictingCafe: string
}

export async function findFeaturedConflict(
    executor: typeof db,
    input: ConflictInput,
): Promise<FeaturedConflict | null> {
    const conditions: SQL[] = [
        eq(featuredSchedules.slotType, input.slotType),
        eq(featuredSchedules.isActive, true),
        lte(featuredSchedules.startDate, input.endDate),
        gte(featuredSchedules.endDate, input.startDate),
    ]
    if (input.regionContext !== null) {
        conditions.push(eq(featuredSchedules.regionContext, input.regionContext))
    } else {
        conditions.push(isNull(featuredSchedules.regionContext))
    }
    if (input.excludeId) {
        conditions.push(ne(featuredSchedules.id, input.excludeId))
    }

    const [row] = await executor
        .select({
            id: featuredSchedules.id,
            cafeName: cafes.name,
        })
        .from(featuredSchedules)
        .leftJoin(cafes, eq(featuredSchedules.cafeId, cafes.id))
        .where(and(...conditions))
        .orderBy(desc(sql`coalesce(${featuredSchedules.priority}, 0)`))
        .limit(1)
    if (!row) return null
    return { id: row.id, conflictingCafe: row.cafeName ?? "Another cafe" }
}

export function assertNoFeaturedConflict(conflict: FeaturedConflict | null): void {
    if (!conflict) return
    throw new ApiError("validation_failed", {
        details: {
            issues: [
                {
                    path: "start_date",
                    message: `Conflict: ${conflict.conflictingCafe} is already featured`,
                },
            ],
            has_conflict: true,
            conflicting_cafe: conflict.conflictingCafe,
        },
    })
}

export async function checkFeaturedConflict(
    input: ConflictInput,
): Promise<{ has_conflict: boolean; conflicting_cafe: string | null }> {
    if (input.endDate.getTime() < input.startDate.getTime()) {
        failValidation("end_date", "end_date must be on or after start_date.")
    }
    const conflict = await findFeaturedConflict(db, input)
    return {
        has_conflict: conflict !== null,
        conflicting_cafe: conflict?.conflictingCafe ?? null,
    }
}

// ============================================
// Cafe helpers
// ============================================

interface CafeRecord {
    id: string
    name: string
    slug: string
    thumbnail: string | null
    cityMunicipality: string
    region: string
    isTest: boolean | null
}

async function requireAssignableCafe(
    executor: typeof db,
    cafeId: string,
): Promise<CafeRecord> {
    if (!UUID_RE.test(cafeId)) {
        failValidation("cafe_id", "That cafe is not available.")
    }
    const [cafe] = await executor
        .select({
            id: cafes.id,
            name: cafes.name,
            slug: cafes.slug,
            thumbnail: cafes.thumbnail,
            cityMunicipality: cafes.cityMunicipality,
            region: cafes.region,
            isTest: cafes.isTest,
        })
        .from(cafes)
        .where(eq(cafes.id, cafeId))
        .limit(1)
    if (!cafe || (cafe.isTest && process.env.NODE_ENV !== "development")) {
        failValidation("cafe_id", "That cafe is not available.")
    }
    return cafe
}

function toCafeSummary(cafe: CafeRecord) {
    return {
        id: cafe.id,
        name: cafe.name,
        slug: cafe.slug,
        thumbnail: cafe.thumbnail ?? "",
        city_municipality: cafe.cityMunicipality ?? "",
        region: cafe.region ?? "",
    }
}

function scheduleWithCafe(
    schedule: typeof featuredSchedules.$inferSelect,
    cafe: CafeRecord,
): FeaturedScheduleRow {
    return {
        id: schedule.id,
        cafe_id: schedule.cafeId,
        start_date: dateOnly(schedule.startDate),
        end_date: dateOnly(schedule.endDate),
        slot_type: schedule.slotType as SlotType,
        region_context: schedule.regionContext,
        is_active: schedule.isActive,
        priority: schedule.priority,
        custom_title: schedule.customTitle,
        custom_description: schedule.customDescription,
        custom_image: schedule.customImage,
        created_at: schedule.createdAt?.toISOString() ?? null,
        cafe: toCafeSummary(cafe),
    }
}

// ============================================
// Create, update, delete
// ============================================

export interface CreateFeaturedInput {
    cafe_id: string
    start_date: string
    end_date: string
    slot_type?: string
    region_context?: string | null
    priority?: number
    is_active?: boolean
    custom_title?: string | null
    custom_description?: string | null
    custom_image?: string | null
}

export async function createFeaturedSchedule(
    input: CreateFeaturedInput,
    actor: { id: string; userAgent: string | null },
): Promise<FeaturedScheduleRow> {
    const startDate = parseFeaturedDate(input.start_date, "start_date")
    const endDate = parseFeaturedDate(input.end_date, "end_date")
    if (endDate.getTime() < startDate.getTime()) {
        failValidation("end_date", "end_date must be on or after start_date.")
    }
    const slotType =
        input.slot_type === undefined ? "hero" : parseSlotType(input.slot_type)
    const regionContext = normalizeRegionContext(input.region_context)
    if (
        input.priority !== undefined &&
        !Number.isInteger(input.priority)
    ) {
        failValidation("priority", "priority must be an integer.")
    }
    if (input.is_active !== undefined && typeof input.is_active !== "boolean") {
        failValidation("is_active", "is_active must be true or false.")
    }

    return db.transaction(async (tx) => {
        const executor = asDb(tx)
        const cafe = await requireAssignableCafe(executor, input.cafe_id)
        const conflict = await findFeaturedConflict(executor, {
            startDate,
            endDate,
            regionContext,
            slotType,
        })
        assertNoFeaturedConflict(conflict)

        const [inserted] = await tx
            .insert(featuredSchedules)
            .values({
                cafeId: input.cafe_id,
                startDate,
                endDate,
                slotType,
                regionContext,
                priority: input.priority ?? 1,
                isActive: input.is_active ?? true,
                customTitle: optionalString(input.custom_title, "custom_title"),
                customDescription: optionalString(
                    input.custom_description,
                    "custom_description",
                ),
                customImage: optionalString(input.custom_image, "custom_image"),
            })
            .returning(featuredScheduleColumns)
        if (!inserted) throw new Error("Featured schedule insert returned no row")

        await writeAudit(tx, {
            actorId: actor.id,
            action: "create",
            entityType: "featured",
            entityId: inserted.id,
            beforeValue: null,
            afterValue: {
                cafe_id: inserted.cafeId,
                start_date: dateOnly(inserted.startDate),
                end_date: dateOnly(inserted.endDate),
                slot_type: inserted.slotType,
                region_context: inserted.regionContext,
                priority: inserted.priority,
                is_active: inserted.isActive,
                custom_title: inserted.customTitle,
                custom_description: inserted.customDescription,
                custom_image: inserted.customImage,
            },
            metadata: {
                reason: "Featured schedule created by admin",
                cafeName: cafe.name,
            },
            userAgent: actor.userAgent,
        })

        return scheduleWithCafe(inserted, cafe)
    })
}

export interface UpdateFeaturedInput {
    cafe_id?: string
    start_date?: string
    end_date?: string
    slot_type?: string
    region_context?: string | null
    priority?: number
    is_active?: boolean
    custom_title?: string | null
    custom_description?: string | null
    custom_image?: string | null
}

export async function updateFeaturedSchedule(
    scheduleId: string,
    input: UpdateFeaturedInput,
    actor: { id: string; userAgent: string | null },
): Promise<FeaturedScheduleRow | null> {
    return db.transaction(async (tx) => {
        const executor = asDb(tx)
        const [existing] = await tx
            .select(featuredScheduleColumns)
            .from(featuredSchedules)
            .where(eq(featuredSchedules.id, scheduleId))
            .limit(1)
        if (!existing) return null

        const updates: Partial<typeof featuredSchedules.$inferInsert> = {}
        let nextCafe: CafeRecord | undefined
        if (input.cafe_id !== undefined) {
            nextCafe = await requireAssignableCafe(executor, input.cafe_id)
            updates.cafeId = input.cafe_id
        }
        if (input.start_date !== undefined) {
            updates.startDate = parseFeaturedDate(input.start_date, "start_date")
        }
        if (input.end_date !== undefined) {
            updates.endDate = parseFeaturedDate(input.end_date, "end_date")
        }
        if (input.slot_type !== undefined) {
            updates.slotType = parseSlotType(input.slot_type)
        }
        if (input.region_context !== undefined) {
            updates.regionContext = normalizeRegionContext(input.region_context)
        }
        if (input.priority !== undefined) {
            if (!Number.isInteger(input.priority)) {
                failValidation("priority", "priority must be an integer.")
            }
            updates.priority = input.priority
        }
        if (input.is_active !== undefined) {
            if (typeof input.is_active !== "boolean") {
                failValidation("is_active", "is_active must be true or false.")
            }
            updates.isActive = input.is_active
        }
        if (input.custom_title !== undefined) {
            updates.customTitle = optionalString(input.custom_title, "custom_title")
        }
        if (input.custom_description !== undefined) {
            updates.customDescription = optionalString(
                input.custom_description,
                "custom_description",
            )
        }
        if (input.custom_image !== undefined) {
            updates.customImage = optionalString(input.custom_image, "custom_image")
        }

        if (Object.keys(updates).length === 0) {
            failValidation("body", "At least one featured schedule field is required.")
        }

        const nextStart = updates.startDate ?? existing.startDate
        const nextEnd = updates.endDate ?? existing.endDate
        if (nextEnd.getTime() < nextStart.getTime()) {
            failValidation("end_date", "end_date must be on or after start_date.")
        }
        const hasRegionUpdate = input.region_context !== undefined
        const nextRegion = hasRegionUpdate
            ? (updates.regionContext ?? null)
            : existing.regionContext
        const nextSlot = (updates.slotType ?? existing.slotType) as SlotType
        const nextActive =
            updates.isActive !== undefined
                ? updates.isActive
                : existing.isActive

        const scheduleShapeChanged =
            input.start_date !== undefined ||
            input.end_date !== undefined ||
            input.region_context !== undefined ||
            input.slot_type !== undefined ||
            input.is_active !== undefined
        if (scheduleShapeChanged && nextActive !== false) {
            const conflict = await findFeaturedConflict(executor, {
                startDate: nextStart,
                endDate: nextEnd,
                regionContext: nextRegion,
                slotType: nextSlot,
                excludeId: scheduleId,
            })
            assertNoFeaturedConflict(conflict)
        }

        const [updated] = await tx
            .update(featuredSchedules)
            .set(updates)
            .where(eq(featuredSchedules.id, scheduleId))
            .returning(featuredScheduleColumns)
        if (!updated) return null

        const cafe =
            nextCafe ??
            (await requireAssignableCafe(executor, updated.cafeId))

        await writeAudit(tx, {
            actorId: actor.id,
            action: "update",
            entityType: "featured",
            entityId: scheduleId,
            beforeValue: {
                cafe_id: existing.cafeId,
                start_date: dateOnly(existing.startDate),
                end_date: dateOnly(existing.endDate),
                slot_type: existing.slotType,
                region_context: existing.regionContext,
                priority: existing.priority,
                is_active: existing.isActive,
                custom_title: existing.customTitle,
                custom_description: existing.customDescription,
                custom_image: existing.customImage,
            },
            afterValue: {
                cafe_id: updated.cafeId,
                start_date: dateOnly(updated.startDate),
                end_date: dateOnly(updated.endDate),
                slot_type: updated.slotType,
                region_context: updated.regionContext,
                priority: updated.priority,
                is_active: updated.isActive,
                custom_title: updated.customTitle,
                custom_description: updated.customDescription,
                custom_image: updated.customImage,
            },
            metadata: {
                reason: "Featured schedule updated by admin",
                cafeName: cafe.name,
            },
            userAgent: actor.userAgent,
        })

        return scheduleWithCafe(updated, cafe)
    })
}

export async function deleteFeaturedSchedule(
    scheduleId: string,
    actor: { id: string; userAgent: string | null },
): Promise<{ id: string } | null> {
    return db.transaction(async (tx) => {
        const [existing] = await tx
            .select(featuredScheduleColumns)
            .from(featuredSchedules)
            .where(eq(featuredSchedules.id, scheduleId))
            .limit(1)
        if (!existing) return null

        await tx
            .delete(featuredSchedules)
            .where(eq(featuredSchedules.id, scheduleId))

        await writeAudit(tx, {
            actorId: actor.id,
            action: "delete",
            entityType: "featured",
            entityId: scheduleId,
            beforeValue: {
                cafe_id: existing.cafeId,
                start_date: dateOnly(existing.startDate),
                end_date: dateOnly(existing.endDate),
                slot_type: existing.slotType,
                region_context: existing.regionContext,
                priority: existing.priority,
                is_active: existing.isActive,
                custom_title: existing.customTitle,
                custom_description: existing.customDescription,
                custom_image: existing.customImage,
            },
            afterValue: null,
            metadata: { reason: "Featured schedule deleted by admin" },
            userAgent: actor.userAgent,
        })

        return { id: scheduleId }
    })
}

// ============================================
// Cafe search
// ============================================

export interface FeaturedCafeSearchRow {
    id: string
    name: string
    slug: string
    thumbnail: string
    city_municipality: string
    region: string
}

export async function searchCafesForFeatured(
    query: string,
    limit: number,
): Promise<FeaturedCafeSearchRow[]> {
    const trimmed = query.trim()
    if (trimmed.length < 2) return []
    const conditions: SQL[] = [
        eq(cafes.isPublished, true),
        sql`${cafes.thumbnail} != 'placeholder'`,
        ilike(cafes.name, `%${trimmed}%`),
    ]
    if (process.env.NODE_ENV !== "development") {
        conditions.push(eq(cafes.isTest, false))
    }
    const rows = await db
        .select({
            id: cafes.id,
            name: cafes.name,
            slug: cafes.slug,
            thumbnail: cafes.thumbnail,
            cityMunicipality: cafes.cityMunicipality,
            region: cafes.region,
        })
        .from(cafes)
        .where(and(...conditions))
        .orderBy(asc(cafes.name))
        .limit(limit)

    return rows.map((row) => ({
        id: row.id,
        name: row.name,
        slug: row.slug,
        thumbnail: row.thumbnail ?? "",
        city_municipality: row.cityMunicipality ?? "",
        region: row.region ?? "",
    }))
}
