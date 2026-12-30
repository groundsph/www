import {
    and,
    asc,
    eq,
    gte,
    ilike,
    inArray,
    lt,
    lte,
    or,
    sql,
    type SQL,
} from "@/db"
import { db } from "@/db"
import { cafes, events, user } from "@/db/schema"
import { ApiError } from "../contract/errors"
import { isActiveSupporterRow } from "../supporters"
import {
    buildPage,
    defineList,
    defineSorts,
    failValidation,
    keysetAfter,
    keysetOrderBy,
    listQuerySchema,
    parseListQuery,
    type CursorValue,
} from "../query"
import { getManilaMonthWindow, parseManilaYearMonth } from "../manila"
import { t } from "elysia"
import type { Viewer } from "../identity"

export type EventStatus = "pending" | "draft" | "published" | "cancelled"

export interface CommunityEvent {
    id: string
    title: string
    description: string | null
    start_date: string
    end_date: string | null
    location_name: string | null
    address: string | null
    city: string | null
    province: string | null
    region: string | null
    cafe_id: string | null
    image_url: string | null
    ticket_link: string | null
    is_national: boolean
    status: EventStatus
    created_by: string | null
    created_at: string
    updated_at: string
    cafe: {
        id: string
        name: string
        slug: string
        thumbnail: string
    } | null
    creator: {
        id: string
        display_name: string
        avatar_url: string | null
        is_supporter: boolean
    } | null
}

export interface CommunityEventSubmissionInput {
    title: string
    description: string
    start_date: string
    end_date?: string | null
    location_name: string
    address: string
    city?: string | null
    province?: string | null
    region: string
    image_url?: string | null
    ticket_link: string
}

export const EVENT_SORTS = defineSorts({
    start: { direction: "asc" },
    newest: { direction: "desc" },
    title: { direction: "asc" },
})

export const EVENT_LIST = defineList({
    sorts: EVENT_SORTS,
    defaultSort: "start",
    defaultLimit: 20,
    maxLimit: 100,
})

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const SORT_COLUMNS = {
    start: events.startDate,
    newest: events.createdAt,
    title: events.title,
} as const

type EventSort = keyof typeof SORT_COLUMNS

const EVENT_COLUMNS = {
    id: events.id,
    title: events.title,
    description: events.description,
    startDate: events.startDate,
    endDate: events.endDate,
    locationName: events.locationName,
    address: events.address,
    city: events.city,
    province: events.province,
    region: events.region,
    cafeId: events.cafeId,
    imageUrl: events.imageUrl,
    ticketLink: events.ticketLink,
    isNational: events.isNational,
    status: events.status,
    createdBy: events.createdBy,
    createdAt: events.createdAt,
    updatedAt: events.updatedAt,
} as const

type EventRow = {
    id: string
    title: string
    description: string | null
    startDate: Date
    endDate: Date | null
    locationName: string | null
    address: string | null
    city: string | null
    province: string | null
    region: string | null
    cafeId: string | null
    imageUrl: string | null
    ticketLink: string | null
    isNational: boolean | null
    status: EventStatus | null
    createdBy: string | null
    createdAt: Date | null
    updatedAt: Date | null
}

function showsTestCafes(): boolean {
    return process.env.NODE_ENV === "development"
}

/**
 * Hide events attached to a test cafe (ADR 0002). Rows with no cafe are
 * unaffected; the association itself is excluded rather than stripped, so a
 * fixture event never renders as a card with a missing venue.
 */
function excludeTestCafeEvents(): SQL | undefined {
    if (showsTestCafes()) return undefined
    return sql`(${events.cafeId} is null or not exists (select 1 from ${cafes} where ${cafes.id} = ${events.cafeId} and ${cafes.isTest} = true))`
}

function isEventStatus(value: unknown): value is EventStatus {
    return (
        value === "pending" ||
        value === "draft" ||
        value === "published" ||
        value === "cancelled"
    )
}

function mapEventRow(
    row: EventRow,
    cafe?: { id: string; name: string; slug: string; thumbnail: string | null } | null,
    creator?: {
        id: string
        name: string
        image: string | null
        is_supporter: boolean
    } | null,
): CommunityEvent {
    return {
        id: row.id,
        title: row.title,
        description: row.description,
        start_date: row.startDate.toISOString(),
        end_date: row.endDate?.toISOString() ?? null,
        location_name: row.locationName,
        address: row.address,
        city: row.city,
        province: row.province,
        region: row.region,
        cafe_id: row.cafeId,
        image_url: row.imageUrl,
        ticket_link: row.ticketLink,
        is_national: row.isNational ?? false,
        status: isEventStatus(row.status) ? row.status : "draft",
        created_by: row.createdBy,
        created_at: row.createdAt?.toISOString() ?? "",
        updated_at: row.updatedAt?.toISOString() ?? "",
        cafe: cafe
            ? {
                  id: cafe.id,
                  name: cafe.name,
                  slug: cafe.slug,
                  thumbnail: cafe.thumbnail ?? "placeholder",
              }
            : null,
        creator: creator
            ? {
                  id: creator.id,
                  display_name: creator.name,
                  avatar_url: creator.image,
                  is_supporter: creator.is_supporter,
              }
            : null,
    }
}

async function attachEventRelations(rows: EventRow[]): Promise<CommunityEvent[]> {
    if (rows.length === 0) return []

    const cafeIds = [...new Set(rows.map((row) => row.cafeId).filter(Boolean))] as string[]
    const creatorIds = [...new Set(rows.map((row) => row.createdBy).filter(Boolean))] as string[]

    const [cafeRows, creatorRows] = await Promise.all([
        cafeIds.length > 0
            ? db
                  .select({
                      id: cafes.id,
                      name: cafes.name,
                      slug: cafes.slug,
                      thumbnail: cafes.thumbnail,
                  })
                  .from(cafes)
                  .where(inArray(cafes.id, cafeIds))
            : Promise.resolve([]),
        creatorIds.length > 0
            ? db
                  .select({
                      id: user.id,
                      name: user.name,
                      image: user.image,
                      isSupporter: user.isSupporter,
                      supporterExpiresAt: user.supporterExpiresAt,
                  })
                  .from(user)
                  .where(inArray(user.id, creatorIds))
            : Promise.resolve([]),
    ])

    const cafeMap = new Map(cafeRows.map((cafe) => [cafe.id, cafe]))
    const now = new Date()
    const creatorMap = new Map(
        creatorRows.map((creator) => [
            creator.id,
            {
                id: creator.id,
                name: creator.name,
                image: creator.image,
                is_supporter: isActiveSupporterRow(creator, now),
            },
        ]),
    )

    return rows.map((row) =>
        mapEventRow(
            row,
            row.cafeId ? cafeMap.get(row.cafeId) : null,
            row.createdBy ? creatorMap.get(row.createdBy) : null,
        ),
    )
}

function parseBoolean(value: unknown, field: string): boolean | undefined {
    if (value === undefined || value === null || value === "") return undefined
    if (typeof value === "boolean") return value
    if (typeof value !== "string") {
        failValidation(field, `${field} must be true or false.`)
    }
    const normalized = value.trim().toLowerCase()
    if (normalized === "true" || normalized === "1") return true
    if (normalized === "false" || normalized === "0") return false
    failValidation(field, `${field} must be true or false.`)
}

function parseDate(value: unknown, field: string): Date | undefined {
    if (value === undefined || value === null || value === "") return undefined
    if (typeof value !== "string") {
        failValidation(field, `${field} must be an ISO-8601 date-time.`)
    }
    const parsed = new Date(value)
    if (Number.isNaN(parsed.getTime())) {
        failValidation(field, `${field} must be an ISO-8601 date-time.`)
    }
    return parsed
}

function parseMonthFilter(value: unknown, field: string) {
    if (typeof value !== "string") {
        failValidation(field, "Month must be in YYYY-MM format.")
    }
    const window = getManilaMonthWindow(value)
    if (!window) {
        failValidation(field, "Month must be in YYYY-MM format.")
    }
    return window
}

function applyCafeFilter(conditions: SQL[], value: unknown, field: string): void {
    if (value === undefined || value === null || value === "") return
    if (typeof value !== "string") {
        failValidation(field, `${field} must be a cafe id or slug.`)
    }
    const trimmed = value.trim()
    if (!trimmed) return
    if (UUID_PATTERN.test(trimmed)) {
        conditions.push(eq(events.cafeId, trimmed))
    } else {
        conditions.push(
            sql`${events.cafeId} in (select ${cafes.id} from ${cafes} where ${cafes.slug} = ${trimmed})`,
        )
    }
}

function applySharedFilters(
    conditions: SQL[],
    query: Record<string, unknown>,
): void {
    if (typeof query.region === "string" && query.region.trim()) {
        conditions.push(eq(events.region, query.region.trim()))
    }
    if (typeof query.city === "string" && query.city.trim()) {
        conditions.push(eq(events.city, query.city.trim()))
    }
    if (typeof query.search === "string" && query.search.trim()) {
        const pattern = `%${query.search.trim()}%`
        const search = or(
            ilike(events.title, pattern),
            ilike(events.description, pattern),
        )
        if (search) conditions.push(search)
    }

    applyCafeFilter(conditions, query.cafe, "cafe")
    if (query.cafe === undefined) {
        applyCafeFilter(conditions, query.cafe_id, "cafe_id")
    }

    const national = parseBoolean(
        query.is_national ?? query.national,
        query.is_national !== undefined ? "is_national" : "national",
    )
    if (national !== undefined) conditions.push(eq(events.isNational, national))

    const startAfter = parseDate(query.start_after, "start_after")
    if (startAfter) conditions.push(gte(events.startDate, startAfter))
    const startBefore = parseDate(query.start_before, "start_before")
    if (startBefore) conditions.push(lte(events.startDate, startBefore))
}

function publicEventConditions(): SQL[] {
    const conditions: SQL[] = [eq(events.status, "published")]
    const testCafeFilter = excludeTestCafeEvents()
    if (testCafeFilter) conditions.push(testCafeFilter)
    return conditions
}

function sortValueFor(sort: EventSort, row: EventRow): CursorValue {
    switch (sort) {
        case "start":
            return row.startDate.toISOString()
        case "newest":
            return (row.createdAt ?? new Date(0)).toISOString()
        case "title":
            return row.title
    }
}

export interface EventListResult {
    data: CommunityEvent[]
    page: {
        next_cursor: string | null
        has_more: boolean
        limit: number
    }
}

export async function listPublicEvents(
    query: Record<string, unknown>,
): Promise<EventListResult> {
    const parsed = parseListQuery(query, EVENT_LIST)
    const sort = parsed.sort as EventSort
    const sortColumn = SORT_COLUMNS[sort]
    const conditions = publicEventConditions()
    applySharedFilters(conditions, query)

    if (typeof query.month === "string" && query.month.trim()) {
        const window = parseMonthFilter(query.month.trim(), "month")
        conditions.push(gte(events.startDate, window.startUtc))
        conditions.push(lt(events.startDate, window.endUtc))
    } else if (query.month !== undefined && query.month !== "") {
        parseMonthFilter(query.month, "month")
    }

    if (parsed.cursor) {
        conditions.push(
            keysetAfter(
                sortColumn as never,
                events.id as never,
                parsed.cursor,
                parsed.direction,
            ) as unknown as SQL,
        )
    }

    const orderBy = keysetOrderBy(
        sortColumn as never,
        events.id as never,
        parsed.direction,
    ) as unknown as SQL[]
    const rows = (await db
        .select(EVENT_COLUMNS)
        .from(events)
        .where(and(...conditions))
        .orderBy(...orderBy)
        .limit(parsed.limit + 1)) as EventRow[]

    const page = buildPage(rows, parsed.limit, (row) => ({
        sort,
        direction: parsed.direction,
        value: sortValueFor(sort, row),
        id: row.id,
    }))

    return {
        data: await attachEventRelations(page.data),
        page: page.page,
    }
}

export async function getPublicEventById(id: string): Promise<CommunityEvent> {
    if (!UUID_PATTERN.test(id)) throw new ApiError("not_found")
    const conditions = publicEventConditions()
    conditions.push(eq(events.id, id))
    const rows = (await db
        .select(EVENT_COLUMNS)
        .from(events)
        .where(and(...conditions))
        .limit(1)) as EventRow[]
    const row = rows[0]
    if (!row) throw new ApiError("not_found")
    const [event] = await attachEventRelations([row])
    return event!
}

export async function listUpcomingEvents(limit: number = 10): Promise<CommunityEvent[]> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
        failValidation("limit", "Limit must be an integer between 1 and 100.")
    }
    const conditions = publicEventConditions()
    conditions.push(gte(events.startDate, new Date()))
    const rows = (await db
        .select(EVENT_COLUMNS)
        .from(events)
        .where(and(...conditions))
        .orderBy(asc(events.startDate), asc(events.id))
        .limit(limit)) as EventRow[]
    return attachEventRelations(rows)
}

function resolveMonthQuery(query: Record<string, unknown>): string {
    if (typeof query.year_month === "string" && query.year_month.trim()) {
        return query.year_month.trim()
    }
    if (typeof query.month === "string" && /^\d{4}-\d{2}$/.test(query.month.trim())) {
        return query.month.trim()
    }

    const rawYear = query.year
    const rawMonth = query.month
    if (rawYear === undefined || rawMonth === undefined) {
        failValidation("month", "Provide month=YYYY-MM or both year and month (1-12).")
    }
    const year = typeof rawYear === "string" || typeof rawYear === "number" ? Number(rawYear) : Number.NaN
    const month = typeof rawMonth === "string" || typeof rawMonth === "number" ? Number(rawMonth) : Number.NaN
    if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
        failValidation("month", "Month must be 1-12 and year must be a four-digit year.")
    }
    const candidate = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`
    if (!parseManilaYearMonth(candidate)) {
        failValidation("month", "Month must be in YYYY-MM format.")
    }
    return candidate
}

export async function listEventsForMonth(
    query: Record<string, unknown>,
): Promise<CommunityEvent[]> {
    const yearMonth = resolveMonthQuery(query)
    const window = getManilaMonthWindow(yearMonth)
    if (!window) failValidation("month", "Month must be in YYYY-MM format.")

    const conditions = publicEventConditions()
    applySharedFilters(conditions, query)
    conditions.push(gte(events.startDate, window.startUtc))
    conditions.push(lt(events.startDate, window.endUtc))

    let limit: number | undefined
    if (query.limit !== undefined && query.limit !== "") {
        const parsed = Number(query.limit)
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 500) {
            failValidation("limit", "Limit must be an integer between 1 and 500.")
        }
        limit = parsed
    }

    const builder = db
        .select(EVENT_COLUMNS)
        .from(events)
        .where(and(...conditions))
        .orderBy(asc(events.startDate), asc(events.id))
    const rows = (limit === undefined ? await builder : await builder.limit(limit)) as EventRow[]
    return attachEventRelations(rows)
}

function requireTrimmed(value: string, field: string): string {
    const trimmed = value.trim()
    if (!trimmed) failValidation(field, `${field} is required.`)
    return trimmed
}

function optionalTrimmed(value: string | null | undefined): string | null {
    if (value === undefined || value === null) return null
    const trimmed = value.trim()
    return trimmed ? trimmed : null
}

export async function submitCommunityEvent(
    input: CommunityEventSubmissionInput,
    viewer: Viewer,
): Promise<CommunityEvent> {
    const title = requireTrimmed(input.title, "title")
    const description = requireTrimmed(input.description, "description")
    const locationName = requireTrimmed(input.location_name, "location_name")
    const address = requireTrimmed(input.address, "address")
    const region = requireTrimmed(input.region, "region")
    const ticketLink = requireTrimmed(input.ticket_link, "ticket_link")

    const startDate = new Date(input.start_date)
    if (Number.isNaN(startDate.getTime())) {
        failValidation("start_date", "start_date must be a valid date-time.")
    }
    let endDate: Date | null = null
    if (input.end_date !== undefined && input.end_date !== null && input.end_date !== "") {
        endDate = new Date(input.end_date)
        if (Number.isNaN(endDate.getTime())) {
            failValidation("end_date", "end_date must be a valid date-time.")
        }
    }

    // Staff submissions publish immediately; everyone else is queued for
    // moderation. Never read a status from the body (owner-admin constraints).
    const status: EventStatus =
        viewer.role === "moderator" || viewer.role === "admin" ? "published" : "pending"

    const [inserted] = await db
        .insert(events)
        .values({
            title,
            description,
            startDate,
            endDate,
            locationName,
            address,
            city: optionalTrimmed(input.city),
            province: optionalTrimmed(input.province),
            region,
            imageUrl: optionalTrimmed(input.image_url),
            ticketLink,
            isNational: false,
            status,
            createdBy: viewer.id,
        })
        .returning(EVENT_COLUMNS)

    if (!inserted) throw new ApiError("internal_error")
    const [created] = await attachEventRelations([inserted as EventRow])
    return created!
}

export const eventListQuerySchema = listQuerySchema({
    list: EVENT_LIST,
    filters: {
        month: t.Optional(t.String()),
        region: t.Optional(t.String()),
        city: t.Optional(t.String()),
        cafe: t.Optional(t.String()),
        cafe_id: t.Optional(t.String()),
        is_national: t.Optional(t.String()),
        national: t.Optional(t.String()),
        search: t.Optional(t.String()),
        start_after: t.Optional(t.String()),
        start_before: t.Optional(t.String()),
    },
})

export const eventMonthQuerySchema = t.Object({
    month: t.Optional(t.String()),
    year_month: t.Optional(t.String()),
    year: t.Optional(t.String()),
    region: t.Optional(t.String()),
    city: t.Optional(t.String()),
    cafe: t.Optional(t.String()),
    cafe_id: t.Optional(t.String()),
    is_national: t.Optional(t.String()),
    national: t.Optional(t.String()),
    search: t.Optional(t.String()),
    start_after: t.Optional(t.String()),
    start_before: t.Optional(t.String()),
    limit: t.Optional(t.String()),
})

export const eventUpcomingQuerySchema = t.Object({
    limit: t.Optional(t.String()),
})

export const eventSubmissionBodySchema = t.Object({
    title: t.String({ minLength: 1, maxLength: 300 }),
    description: t.String({ minLength: 1, maxLength: 10_000 }),
    start_date: t.String({ minLength: 1 }),
    end_date: t.Optional(t.Union([t.String(), t.Null()])),
    location_name: t.String({ minLength: 1, maxLength: 300 }),
    address: t.String({ minLength: 1, maxLength: 500 }),
    city: t.Optional(t.Union([t.String(), t.Null()])),
    province: t.Optional(t.Union([t.String(), t.Null()])),
    region: t.String({ minLength: 1, maxLength: 200 }),
    image_url: t.Optional(t.Union([t.String(), t.Null()])),
    ticket_link: t.String({ minLength: 1, maxLength: 2000 }),
})

export const eventResponseSchema = t.Object({
    id: t.String(),
    title: t.String(),
    description: t.Union([t.String(), t.Null()]),
    start_date: t.String(),
    end_date: t.Union([t.String(), t.Null()]),
    location_name: t.Union([t.String(), t.Null()]),
    address: t.Union([t.String(), t.Null()]),
    city: t.Union([t.String(), t.Null()]),
    province: t.Union([t.String(), t.Null()]),
    region: t.Union([t.String(), t.Null()]),
    cafe_id: t.Union([t.String(), t.Null()]),
    image_url: t.Union([t.String(), t.Null()]),
    ticket_link: t.Union([t.String(), t.Null()]),
    is_national: t.Boolean(),
    status: t.Union([
        t.Literal("pending"),
        t.Literal("draft"),
        t.Literal("published"),
        t.Literal("cancelled"),
    ]),
    created_by: t.Union([t.String(), t.Null()]),
    created_at: t.String(),
    updated_at: t.String(),
    cafe: t.Union([
        t.Object({
            id: t.String(),
            name: t.String(),
            slug: t.String(),
            thumbnail: t.String(),
        }),
        t.Null(),
    ]),
    creator: t.Union([
        t.Object({
            id: t.String(),
            display_name: t.String(),
            avatar_url: t.Union([t.String(), t.Null()]),
            is_supporter: t.Optional(t.Boolean()),
        }),
        t.Null(),
    ]),
})

export const eventListResponseSchema = t.Object({
    data: t.Array(eventResponseSchema),
    page: t.Object({
        next_cursor: t.Union([t.String(), t.Null()]),
        has_more: t.Boolean(),
        limit: t.Number(),
    }),
})
