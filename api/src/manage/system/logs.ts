import { and, eq, gte, ilike, lte, or, sql, type SQL } from "drizzle-orm"
import { db } from "@/db"
import { systemLogs, user as userTable } from "@/db/schema"
import {
    buildPage,
    defineList,
    defineSorts,
    failValidation,
    keysetAfter,
    keysetOrderBy,
    parseListQuery,
    type DecodedCursor,
} from "../../query"
import { subtractManilaDays } from "../../manila"

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

export interface SystemLogFilters {
    action?: string
    entityType?: string
    userId?: string
    startDate?: Date
    endDate?: Date
    search?: string
}

export const LOGS_LIST = defineList({
    sorts: defineSorts({
        newest: { direction: "desc" },
        oldest: { direction: "asc" },
    }),
    defaultSort: "newest",
    defaultLimit: 50,
    maxLimit: 100,
})

export interface SystemLogListParams {
    sort: string
    direction: "asc" | "desc"
    limit: number
    cursor: DecodedCursor | null
    filters: SystemLogFilters
}

function firstString(
    query: Record<string, unknown>,
    keys: readonly string[],
): string | undefined {
    for (const key of keys) {
        const value = query[key]
        if (typeof value === "string" && value.trim().length > 0) {
            return value
        }
    }
    return undefined
}

function parseDateFilter(
    value: unknown,
    field: string,
    endOfDay: boolean,
): Date | undefined {
    if (value === undefined || value === null || value === "") return undefined
    if (typeof value !== "string") {
        failValidation(field, `${field} must be an ISO-8601 date or date-time.`)
    }
    const raw = value.trim()
    const candidate = DATE_ONLY_PATTERN.test(raw)
        ? `${raw}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`
        : raw
    const parsed = new Date(candidate)
    if (Number.isNaN(parsed.getTime())) {
        failValidation(field, `${field} must be an ISO-8601 date or date-time.`)
    }
    return parsed
}

export function parseLogFilters(
    query: Record<string, unknown>,
): SystemLogFilters {
    const action = firstString(query, ["action"])
    const entityType = firstString(query, ["entityType", "entity_type"])
    const userId = firstString(query, ["userId", "user_id"])
    if (
        userId !== undefined &&
        !UUID_PATTERN.test(userId)
    ) {
        failValidation("user_id", "user_id must be a UUID.")
    }
    const startDate = parseDateFilter(
        query.startDate ?? query.start_date ?? query.start ?? query.from,
        "start_date",
        false,
    )
    const endDate = parseDateFilter(
        query.endDate ?? query.end_date ?? query.end ?? query.to,
        "end_date",
        true,
    )
    if (startDate && endDate && endDate.getTime() < startDate.getTime()) {
        failValidation("end_date", "end_date must be on or after start_date.")
    }
    return {
        action,
        entityType,
        userId,
        startDate,
        endDate,
        search: firstString(query, ["search"]),
    }
}

export function parseSystemLogListParams(
    query: Record<string, unknown>,
): SystemLogListParams {
    const parsed = parseListQuery(query, LOGS_LIST, { access: "admin" })
    return {
        sort: parsed.sort,
        direction: parsed.direction,
        limit: parsed.limit,
        cursor: parsed.cursor,
        filters: parseLogFilters(query),
    }
}

function buildConditions(filters: SystemLogFilters): SQL[] {
    const conditions: SQL[] = []
    if (filters.action) {
        conditions.push(eq(systemLogs.action, filters.action))
    }
    if (filters.entityType) {
        conditions.push(eq(systemLogs.entityType, filters.entityType))
    }
    if (filters.userId) {
        conditions.push(eq(systemLogs.userId, filters.userId))
    }
    if (filters.startDate) {
        conditions.push(gte(systemLogs.createdAt, filters.startDate))
    }
    if (filters.endDate) {
        conditions.push(lte(systemLogs.createdAt, filters.endDate))
    }
    if (filters.search) {
        const term = `%${filters.search}%`
        conditions.push(
            or(
                ilike(sql`${systemLogs.entityId}::text`, term),
                ilike(sql`${systemLogs.metadata}::text`, term),
            )!,
        )
    }
    return conditions
}

const idText = sql<string>`${systemLogs.id}::text`

interface SystemLogQueryRow {
    id: string
    userId: string
    action: string
    entityType: string
    entityId: string
    beforeValue: unknown
    afterValue: unknown
    userAgent: string | null
    metadata: unknown
    createdAt: Date | null
    user: {
        username: string | null
        displayName: string | null
        avatarUrl: string | null
    } | null
}

async function queryLogRows(
    filters: SystemLogFilters,
    options: {
        direction: "asc" | "desc"
        limit: number
        cursor?: DecodedCursor | null
    },
): Promise<SystemLogQueryRow[]> {
    const conditions = buildConditions(filters)
    if (options.cursor) {
        conditions.push(keysetAfter(systemLogs.createdAt, idText, options.cursor))
    }
    const whereClause =
        conditions.length === 0
            ? undefined
            : conditions.length === 1
              ? conditions[0]
              : and(...conditions)

    const base = db
        .select({
            id: systemLogs.id,
            userId: systemLogs.userId,
            action: systemLogs.action,
            entityType: systemLogs.entityType,
            entityId: systemLogs.entityId,
            beforeValue: systemLogs.beforeValue,
            afterValue: systemLogs.afterValue,
            userAgent: systemLogs.userAgent,
            metadata: systemLogs.metadata,
            createdAt: systemLogs.createdAt,
            user: {
                username: userTable.username,
                displayName: userTable.name,
                avatarUrl: userTable.image,
            },
        })
        .from(systemLogs)
        .leftJoin(userTable, eq(systemLogs.userId, userTable.id))

    const filtered = whereClause ? base.where(whereClause) : base
    return (await filtered
        .orderBy(...keysetOrderBy(systemLogs.createdAt, idText, options.direction))
        .limit(options.limit)) as SystemLogQueryRow[]
}

export interface SystemLogView {
    id: string
    user_id: string
    userId: string
    action: string
    entity_type: string
    entityType: string
    entity_id: string
    entityId: string
    before_value: Record<string, unknown> | null
    beforeValue: Record<string, unknown> | null
    after_value: Record<string, unknown> | null
    afterValue: Record<string, unknown> | null
    user_agent: string | null
    userAgent: string | null
    metadata: Record<string, unknown> | null
    created_at: string | null
    createdAt: string | null
    user: {
        username: string | null
        display_name: string | null
        displayName: string | null
        avatar_url: string | null
        avatarUrl: string | null
    } | null
}

function asRecord(value: unknown): Record<string, unknown> | null {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null
    return value as Record<string, unknown>
}

function mapLogRow(row: SystemLogQueryRow): SystemLogView {
    const createdAt = row.createdAt?.toISOString() ?? null
    const user = row.user
    const hasUser =
        user !== null &&
        user !== undefined &&
        (user.username !== null ||
            user.displayName !== null ||
            user.avatarUrl !== null)
    const before = asRecord(row.beforeValue)
    const after = asRecord(row.afterValue)
    const metadata = asRecord(row.metadata)
    return {
        id: row.id,
        user_id: row.userId,
        userId: row.userId,
        action: row.action,
        entity_type: row.entityType,
        entityType: row.entityType,
        entity_id: row.entityId,
        entityId: row.entityId,
        before_value: before,
        beforeValue: before,
        after_value: after,
        afterValue: after,
        user_agent: row.userAgent,
        userAgent: row.userAgent,
        metadata,
        created_at: createdAt,
        createdAt,
        user: hasUser
            ? {
                  username: user.username,
                  display_name: user.displayName,
                  displayName: user.displayName,
                  avatar_url: user.avatarUrl,
                  avatarUrl: user.avatarUrl,
              }
            : null,
    }
}

export interface SystemLogPage {
    data: SystemLogView[]
    logs: SystemLogView[]
    total: number
    page: {
        next_cursor: string | null
        has_more: boolean
        limit: number
    }
}

export async function listSystemLogs(
    params: SystemLogListParams,
): Promise<SystemLogPage> {
    const rows = await queryLogRows(params.filters, {
        direction: params.direction,
        limit: params.limit + 1,
        cursor: params.cursor,
    })
    const page = buildPage(rows, params.limit, (row) => ({
        sort: params.sort,
        direction: params.direction,
        value: row.createdAt?.toISOString() ?? new Date(0).toISOString(),
        id: row.id,
    }))

    const conditions = buildConditions(params.filters)
    const whereClause =
        conditions.length === 0
            ? undefined
            : conditions.length === 1
              ? conditions[0]
              : and(...conditions)
    const countBase = db
        .select({ count: sql<number>`count(*)::int` })
        .from(systemLogs)
    const countRows = await (whereClause ? countBase.where(whereClause) : countBase)
    const total = countRows[0]?.count ?? 0

    const data = page.data.map(mapLogRow)
    return {
        data,
        logs: data,
        total,
        page: page.page,
    }
}

export interface SystemLogStats {
    totalLogs: number
    total_logs: number
    logsByAction: Array<{ action: string; count: number }>
    logs_by_action: Array<{ action: string; count: number }>
    logsByEntityType: Array<{ entityType: string; count: number }>
    logs_by_entity_type: Array<{ entity_type: string; count: number }>
    logsByUser: Array<{ userId: string; username: string | null; count: number }>
    logs_by_user: Array<{ user_id: string; username: string | null; count: number }>
    dailyTrend: Array<{ date: string; count: number }>
    daily_trend: Array<{ date: string; count: number }>
}

export async function getSystemLogStats(
    days = 30,
    now: Date = new Date(),
): Promise<SystemLogStats> {
    if (!Number.isInteger(days) || days < 1 || days > 3650) {
        failValidation("days", "days must be an integer between 1 and 3650.")
    }

    const startDate = subtractManilaDays(now, days)
    const manilaDate = sql<string>`DATE(${systemLogs.createdAt} AT TIME ZONE 'Asia/Manila')`

    const [totalRows, byAction, byEntityType, byUser, daily] = await Promise.all([
        db
            .select({ count: sql<number>`count(*)::int` })
            .from(systemLogs)
            .where(gte(systemLogs.createdAt, startDate)),
        db
            .select({
                action: systemLogs.action,
                count: sql<number>`count(*)::int`,
            })
            .from(systemLogs)
            .where(gte(systemLogs.createdAt, startDate))
            .groupBy(systemLogs.action),
        db
            .select({
                entityType: systemLogs.entityType,
                count: sql<number>`count(*)::int`,
            })
            .from(systemLogs)
            .where(gte(systemLogs.createdAt, startDate))
            .groupBy(systemLogs.entityType),
        db
            .select({
                userId: systemLogs.userId,
                username: userTable.username,
                count: sql<number>`count(*)::int`,
            })
            .from(systemLogs)
            .leftJoin(userTable, eq(systemLogs.userId, userTable.id))
            .where(gte(systemLogs.createdAt, startDate))
            .groupBy(systemLogs.userId, userTable.username)
            .orderBy(sql`count(*)::int DESC`)
            .limit(10),
        db
            .select({
                date: manilaDate,
                count: sql<number>`count(*)::int`,
            })
            .from(systemLogs)
            .where(gte(systemLogs.createdAt, startDate))
            .groupBy(manilaDate)
            .orderBy(manilaDate),
    ])

    const totalLogs = totalRows[0]?.count ?? 0
    const logsByAction = byAction.map((row) => ({
        action: row.action,
        count: Number(row.count ?? 0),
    }))
    const logsByEntityType = byEntityType.map((row) => ({
        entityType: row.entityType,
        count: Number(row.count ?? 0),
    }))
    const logsByUser = byUser.map((row) => ({
        userId: row.userId,
        username: row.username,
        count: Number(row.count ?? 0),
    }))
    const dailyTrend = daily.map((row) => ({
        date: String(row.date),
        count: Number(row.count ?? 0),
    }))

    return {
        totalLogs,
        total_logs: totalLogs,
        logsByAction,
        logs_by_action: logsByAction,
        logsByEntityType,
        logs_by_entity_type: logsByEntityType.map((row) => ({
            entity_type: row.entityType,
            count: row.count,
        })),
        logsByUser,
        logs_by_user: logsByUser.map((row) => ({
            user_id: row.userId,
            username: row.username,
            count: row.count,
        })),
        dailyTrend,
        daily_trend: dailyTrend,
    }
}

function escapeCsvField(field: string): string {
    if (
        field.includes(",") ||
        field.includes("\"") ||
        field.includes("\n") ||
        field.includes("\r")
    ) {
        return `"${field.replace(/"/g, "\"\"")}"`
    }
    return field
}

export async function exportSystemLogsCsv(
    filters: SystemLogFilters = {},
): Promise<string> {
    const rows = await queryLogRows(filters, {
        direction: "desc",
        limit: 10000,
    })
    const logs = rows.map(mapLogRow)
    const headers = [
        "ID",
        "Timestamp",
        "User",
        "Action",
        "Entity Type",
        "Entity ID",
        "Before",
        "After",
        "User Agent",
    ]
    const lines = logs.map((log) =>
        [
            log.id,
            log.created_at ?? "",
            log.user?.username || "unknown",
            log.action,
            log.entity_type,
            log.entity_id,
            log.before_value ? JSON.stringify(log.before_value) : "",
            log.after_value ? JSON.stringify(log.after_value) : "",
            log.user_agent ?? "",
        ]
            .map((field) => escapeCsvField(String(field)))
            .join(","),
    )
    return [headers.join(","), ...lines].join("\n")
}
