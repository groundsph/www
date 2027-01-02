import { describe, expect, test } from "bun:test"
import { isProductionDatabaseUrl } from "./support"

describe("database guard", () => {
    test("refuses the production database by name without connecting", () => {
        expect(
            isProductionDatabaseUrl(
                "postgres://groundsph@db.internal:5432/groundsph",
            ),
        ).toBe(true)
        expect(
            isProductionDatabaseUrl(
                "postgres://groundsph@db.internal:5432/groundsph?sslmode=require",
            ),
        ).toBe(true)
        expect(
            isProductionDatabaseUrl("postgres://groundsph@db.internal:5432/groundsph%2Dcopy"),
        ).toBe(false)
    })

    test("allows development databases and missing URLs", () => {
        expect(
            isProductionDatabaseUrl("postgres://groundsph@db.internal:5432/gph-dev"),
        ).toBe(false)
        expect(isProductionDatabaseUrl(null)).toBe(false)
        expect(isProductionDatabaseUrl("not a url")).toBe(false)
    })
})
