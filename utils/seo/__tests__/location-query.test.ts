import { describe, it, expect } from "bun:test"
import { db } from "@/db"
import { cafes } from "@/db/schema"
import { cityLandingConditions } from "@/utils/seo/location-query"

/**
 * Renders the WHERE clause Drizzle would send for a city landing page. The old
 * query OR-ed city and province, so every city inside Metro Manila matched the
 * whole province; this pins the AND behaviour.
 */
function renderCityWhere(city: string, province: string) {
    return db
        .select({ id: cafes.id })
        .from(cafes)
        .where(cityLandingConditions(city, province))
        .toSQL()
}

describe("cityLandingConditions", () => {
    it("requires both the city and its province to match", () => {
        const { sql, params } = renderCityWhere("Makati", "Metro Manila")

        expect(sql).toContain("city_municipality")
        expect(sql).toContain("province")
        expect(sql).not.toMatch(/\bor\b/i)
        expect(params).toContain("%Makati%")
        expect(params).toContain("%Metro Manila%")
    })

    it("still applies the public visibility rules", () => {
        const { sql } = renderCityWhere("Cebu City", "Cebu")

        expect(sql).toContain("is_published")
        expect(sql).toContain("is_active")
        expect(sql).toContain("is_test")
    })

    it("no longer hides hidden-gem cafes from the city page", () => {
        const { sql } = renderCityWhere("Cebu City", "Cebu")

        expect(sql).not.toContain("hidden_gem")
    })
})
