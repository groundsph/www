import { and, asc, count, db, desc, eq, ilike, type SQL } from "@/db"
import { cafes, events } from "@/db/schema"
import { ApiError } from "../../contract/errors"
import {
    asRecord,
    assertAssignableCafe,
    createNotification,
    failValidation,
    parseOptionalBoolean,
    parseOptionalString,
    parseDateField,
    parseNullableDateField,
    requireUuidField,
    requireUuidParam,
    writeSystemLog,
} from "../events-blog/shared"

export const EVENT_STATUSES = ["pending", "draft", "published", "cancelled"] as const
export type EventStatus = (typeof EVENT_STATUSES)[number]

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

interface EventRow {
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
    status: string | null
    createdBy: string | null
    createdAt: Date | null
    updatedAt: Date | null
}

export interface ManagedEvent {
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
}

function mapEvent(row: EventRow): ManagedEvent {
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
    }
}

function isEventStatus(value: unknown): value is EventStatus {
    return typeof value === "string" && (EVENT_STATUSES as readonly string[]).includes(value)
}

function parseStatus(value: unknown, field = "status"): EventStatus {
    if (!isEventStatus(value)) {
        failValidation(field, `status must be one of: ${EVENT_STATUSES.join(", ")}.`)
    }
    return value
}

async function getEventRow(id: string): Promise<EventRow> {
    const eventId = requireUuidParam(id)
    const [row] = await db
        .select(EVENT_COLUMNS)
        .from(events)
        .where(eq(events.id, eventId))
        .limit(1)
    if (!row) throw new ApiError("not_found")
    return row
}

function eventSnapshot(row: EventRow): Record<string, unknown> {
    return {
        id: row.id,
        title: row.title,
        status: row.status,
        created_by: row.createdBy,
        start_date: row.startDate.toISOString(),
    }
}

export async function listAdminEvents(input: {
    page: number
    pageSize: number
    offset: number
    status?: string
    search?: string
}): Promise<{
    data: ManagedEvent[]
    events: ManagedEvent[]
    total: number
    page: number
    page_size: number
    has_more: boolean
}> {
    const conditions: SQL[] = []
    if (input.status !== undefined && input.status !== "") {
        conditions.push(eq(events.status, parseStatus(input.status)))
    }
    if (input.search !== undefined && input.search.trim() !== "") {
        conditions.push(ilike(events.title, `%${input.search.trim()}%`))
    }
    const where = conditions.length > 0 ? and(...conditions) : undefined

    const [rows, totalRows] = await Promise.all([
        db
            .select(EVENT_COLUMNS)
            .from(events)
            .where(where)
            .orderBy(desc(events.createdAt))
            .limit(input.pageSize)
            .offset(input.offset),
        db.select({ count: count() }).from(events).where(where),
    ])

    const total = totalRows[0]?.count ?? 0
    const mapped = (rows as EventRow[]).map(mapEvent)
    return {
        data: mapped,
        events: mapped,
        total,
        page: input.page,
        page_size: input.pageSize,
        has_more: input.offset + mapped.length < total,
    }
}

export async function listPendingEvents(): Promise<{
    data: ManagedEvent[]
    events: ManagedEvent[]
    total: number
}> {
    const rows = await db
        .select(EVENT_COLUMNS)
        .from(events)
        .where(eq(events.status, "pending"))
        .orderBy(asc(events.createdAt))
    const mapped = (rows as EventRow[]).map(mapEvent)
    return { data: mapped, events: mapped, total: mapped.length }
}

export async function listCafeEvents(slug: string): Promise<{
    data: ManagedEvent[]
    events: ManagedEvent[]
    total: number
}> {
    const [cafe] = await db
        .select({ id: cafes.id })
        .from(cafes)
        .where(eq(cafes.slug, slug))
        .limit(1)
    if (!cafe) throw new ApiError("not_found")

    const rows = await db
        .select(EVENT_COLUMNS)
        .from(events)
        .where(eq(events.cafeId, cafe.id))
        .orderBy(desc(events.startDate))
    const mapped = (rows as EventRow[]).map(mapEvent)
    return { data: mapped, events: mapped, total: mapped.length }
}

function buildEventValues(record: Record<string, unknown>, isCreate: boolean) {
    const values: Partial<typeof events.$inferInsert> = {}

    if (record.title !== undefined || isCreate) {
        if (typeof record.title !== "string" || record.title.trim() === "") {
            failValidation("title", "title is required.")
        }
        values.title = record.title.trim()
    }
    if (record.description !== undefined) {
        const description = parseOptionalString(record.description, "description")
        values.description = description === null || description === undefined ? null : description
    }
    if (record.start_date !== undefined || isCreate) {
        values.startDate = parseDateField(record.start_date, "start_date")
    }
    if (record.end_date !== undefined) {
        values.endDate = parseNullableDateField(record.end_date, "end_date")
    }
    if (record.location_name !== undefined) {
        values.locationName = parseOptionalString(record.location_name, "location_name") ?? null
    }
    if (record.address !== undefined) {
        values.address = parseOptionalString(record.address, "address") ?? null
    }
    if (record.city !== undefined) {
        values.city = parseOptionalString(record.city, "city") ?? null
    }
    if (record.province !== undefined) {
        values.province = parseOptionalString(record.province, "province") ?? null
    }
    if (record.region !== undefined) {
        values.region = parseOptionalString(record.region, "region") ?? null
    }
    if (record.cafe_id !== undefined) {
        if (record.cafe_id === null || record.cafe_id === "") {
            values.cafeId = null
        } else {
            values.cafeId = requireUuidField(record.cafe_id, "cafe_id")
        }
    }
    if (record.image_url !== undefined) {
        values.imageUrl = parseOptionalString(record.image_url, "image_url") ?? null
    }
    if (record.ticket_link !== undefined) {
        values.ticketLink = parseOptionalString(record.ticket_link, "ticket_link") ?? null
    }
    if (record.is_national !== undefined) {
        values.isNational = parseOptionalBoolean(record.is_national, "is_national") ?? false
    }
    return values
}

export async function createEvent(
    body: unknown,
    actorId: string,
): Promise<ManagedEvent> {
    const record = asRecord(body)
    const values = buildEventValues(record, true)
    if (record.status !== undefined) {
        values.status = parseStatus(record.status)
    } else {
        values.status = "draft"
    }
    await assertAssignableCafe(values.cafeId ?? null)
    values.createdBy = actorId
    values.updatedAt = new Date()

    const [inserted] = await db
        .insert(events)
        .values(values as typeof events.$inferInsert)
        .returning({ id: events.id })
    if (!inserted) throw new ApiError("internal_error")

    const row = await getEventRow(inserted.id)
    const mapped = mapEvent(row)
    await writeSystemLog({
        userId: actorId,
        action: "create",
        entityType: "event",
        entityId: row.id,
        afterValue: eventSnapshot(row),
        metadata: { title: row.title },
    })
    return mapped
}

export async function updateEvent(
    id: string,
    body: unknown,
    actorId: string,
): Promise<ManagedEvent> {
    const existing = await getEventRow(id)
    const record = asRecord(body)
    // Editing is separate from publishing: status changes go through the
    // publish/cancel (or approve/reject) endpoints only.
    const values = buildEventValues(record, false)
    if (values.cafeId !== undefined) {
        await assertAssignableCafe(values.cafeId)
    }
    values.updatedAt = new Date()

    await db.update(events).set(values).where(eq(events.id, existing.id))
    const updated = await getEventRow(existing.id)
    await writeSystemLog({
        userId: actorId,
        action: "update",
        entityType: "event",
        entityId: existing.id,
        beforeValue: eventSnapshot(existing),
        afterValue: eventSnapshot(updated),
        metadata: { title: updated.title },
    })
    return mapEvent(updated)
}

export async function deleteEvent(id: string, actorId: string): Promise<{ success: true; id: string }> {
    const existing = await getEventRow(id)
    await db.delete(events).where(eq(events.id, existing.id))
    await writeSystemLog({
        userId: actorId,
        action: "delete",
        entityType: "event",
        entityId: existing.id,
        beforeValue: eventSnapshot(existing),
        metadata: { title: existing.title },
    })
    return { success: true, id: existing.id }
}

async function setEventStatus(
    id: string,
    status: EventStatus,
    actorId: string,
): Promise<ManagedEvent> {
    const existing = await getEventRow(id)
    await db
        .update(events)
        .set({ status, updatedAt: new Date() })
        .where(eq(events.id, existing.id))
    const updated = await getEventRow(existing.id)
    await writeSystemLog({
        userId: actorId,
        action: "update",
        entityType: "event",
        entityId: existing.id,
        beforeValue: { status: existing.status },
        afterValue: { status },
        metadata: { title: existing.title, transition: `status:${status}` },
    })
    return mapEvent(updated)
}

export async function publishEvent(id: string, actorId: string): Promise<ManagedEvent> {
    return setEventStatus(id, "published", actorId)
}

export async function cancelEvent(id: string, actorId: string): Promise<ManagedEvent> {
    return setEventStatus(id, "cancelled", actorId)
}

export async function approveCommunityEvent(
    id: string,
    actorId: string,
): Promise<ManagedEvent> {
    const existing = await getEventRow(id)
    if (existing.status !== "pending") {
        failValidation("status", "Only pending events can be approved.")
    }

    await db
        .update(events)
        .set({ status: "published", updatedAt: new Date() })
        .where(eq(events.id, existing.id))

    if (existing.createdBy) {
        await createNotification({
            userId: existing.createdBy,
            type: "event_approved",
            title: "Event approved",
            message: `Your event "${existing.title}" has been approved and published.`,
            data: {
                event_id: existing.id,
                eventId: existing.id,
                title: existing.title,
                status: "published",
            },
        })
    }

    await writeSystemLog({
        userId: actorId,
        action: "approve",
        entityType: "event",
        entityId: existing.id,
        beforeValue: { status: "pending", title: existing.title },
        afterValue: { status: "published", title: existing.title },
        metadata: { title: existing.title, reason: "Community event approved" },
    })

    const updated = await getEventRow(existing.id)
    return mapEvent(updated)
}

export async function rejectCommunityEvent(
    id: string,
    body: unknown,
    actorId: string,
): Promise<{
    success: true
    event_id: string
    rejected: true
    title: string
    reason: string
}> {
    const existing = await getEventRow(id)
    if (existing.status !== "pending") {
        failValidation("status", "Only pending events can be rejected.")
    }
    const record = asRecord(body)
    const rawReason = record.reason
    if (rawReason !== undefined && rawReason !== null && typeof rawReason !== "string") {
        failValidation("reason", "reason must be a string.")
    }
    const reason =
        typeof rawReason === "string" && rawReason.trim() !== ""
            ? rawReason.trim()
            : "Community event rejected"

    if (existing.createdBy) {
        await createNotification({
            userId: existing.createdBy,
            type: "event_rejected",
            title: "Event rejected",
            message: `Your event "${existing.title}" has been rejected. Reason: ${reason}`,
            data: {
                event_id: existing.id,
                eventId: existing.id,
                title: existing.title,
                status: "rejected",
                reason,
            },
        })
    }

    await writeSystemLog({
        userId: actorId,
        action: "reject",
        entityType: "event",
        entityId: existing.id,
        beforeValue: eventSnapshot(existing),
        afterValue: { status: "rejected", title: existing.title },
        metadata: { title: existing.title, reason },
    })

    await db.delete(events).where(eq(events.id, existing.id))

    return {
        success: true,
        event_id: existing.id,
        rejected: true,
        title: existing.title,
        reason,
    }
}
