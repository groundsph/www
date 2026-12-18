import { asc, desc, sql, type SQL, type SQLWrapper } from "drizzle-orm"
import { encodeCursor, type DecodedCursor, type SortDirection } from "./cursor"

export function keysetOrderBy(
    sort: SQLWrapper,
    id: SQLWrapper,
    direction: SortDirection,
): SQL[] {
    return direction === "asc" ? [asc(sort), asc(id)] : [desc(sort), desc(id)]
}

export function keysetAfter(
    sort: SQLWrapper,
    id: SQLWrapper,
    cursor: DecodedCursor,
    direction: SortDirection = cursor.direction,
): SQL {
    const operator = sql.raw(direction === "asc" ? ">" : "<")
    return sql`(${sort}, ${id}) ${operator} (${cursor.value}, ${cursor.id})`
}

export interface PageInfo {
    readonly next_cursor: string | null
    readonly has_more: boolean
    readonly limit: number
}

export interface PageResult<T> {
    readonly data: T[]
    readonly page: PageInfo
}

export function buildPage<T>(
    rows: readonly T[],
    limit: number,
    cursorFor: (row: T) => DecodedCursor,
): PageResult<T> {
    const hasMore = rows.length > limit
    const data = (hasMore ? rows.slice(0, limit) : rows.slice())
    const last = data[data.length - 1]
    const nextCursor = hasMore && last !== undefined ? encodeCursor(cursorFor(last)) : null
    return {
        data,
        page: {
            next_cursor: nextCursor,
            has_more: hasMore,
            limit,
        },
    }
}
