import { sql, type SQL } from "drizzle-orm"

/**
 * The API's copy of the public cafe visibility gate (ADR-0002).
 *
 * The System's `utils/filters.ts` is not shipped in the API image, so the rule
 * is duplicated here with the same semantics: hidden unless NODE_ENV is
 * development, plus published and active for visitor-facing reads.
 */
export function shouldShowTestCafes(): boolean {
    return process.env.NODE_ENV === "development"
}

export interface PublicCafeScope {
    includeDrafts?: boolean
    includeTest?: boolean
}

export function publicCafeConditions(
    scope: PublicCafeScope = {},
): SQL[] {
    const conditions: SQL[] = []

    if (!scope.includeTest && !shouldShowTestCafes()) {
        conditions.push(sql`cafes.is_test = false`)
    }

    if (!scope.includeDrafts) {
        conditions.push(sql`cafes.is_published = true`)
        conditions.push(sql`cafes.is_active = true`)
    }

    return conditions
}

export function excludeTestCafeReferences(cafeIdColumn: string): SQL {
    if (shouldShowTestCafes()) return sql`true`
    const column = sql.raw(cafeIdColumn)
    return sql`(${column} is null or ${column} not in (select id from cafes where is_test = true))`
}

/** Escape wildcard characters so a query is matched as literal text. */
export function escapeLikePattern(value: string): string {
    return value.replace(/[\\%_]/g, "\\$&")
}
