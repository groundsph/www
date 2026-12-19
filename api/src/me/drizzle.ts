import { asc, desc, sql } from "@/node_modules/drizzle-orm"
import type { SQL, SQLWrapper } from "@/node_modules/drizzle-orm"
import type { DecodedCursor, SortDirection } from "../query"

// The API imports the shared schema and db instance from the repository root,
// and those modules resolve drizzle-orm from the root node_modules. In a local
// checkout that can be a different copy from api/node_modules, whose column
// and SQL types are nominally incompatible. Re-export the root copy's
// operators so the shared tables and the query builders share one type
// identity in both the workspace and the Docker image (where root
// node_modules is a symlink to api/node_modules).
export { and, count, desc, eq, inArray } from "@/node_modules/drizzle-orm"
export type { SQL, SQLWrapper } from "@/node_modules/drizzle-orm"

// Keyset pagination read from the same drizzle instance as the shared tables.
// The shape matches query/keyset.ts: order on (sort_key, id) with the same
// direction, and seek strictly after the cursor pair.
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
