/**
 * The API's copy of the public cafe visibility gate (ADR 0002, ADR 0004).
 *
 * Test cafes are hidden unless the service runs as a development build — the
 * inverted gate so previews and production cannot leak a fixture. Drafts and
 * deactivated listings are hidden from every visitor surface.
 */

export function shouldShowTestCafes(): boolean {
    return process.env.NODE_ENV === "development"
}

export function testCafeSql(alias = "cafes"): string | null {
    return shouldShowTestCafes() ? null : `${alias}.is_test = false`
}

/** The visibility clauses every public cafe query appends. */
export function publicCafeWhere(alias = "cafes"): string {
    const clauses: string[] = []
    const test = testCafeSql(alias)
    if (test) clauses.push(test)
    clauses.push(`${alias}.is_published = true`)
    clauses.push(`${alias}.is_active = true`)
    return clauses.join(" AND ")
}

export function omitTestCafes(conditions: string[], alias = "cafes"): string[] {
    const test = testCafeSql(alias)
    if (test) conditions.push(test)
    return conditions
}
