import { describe, expect, test } from "bun:test"
import type { Client } from "pg"
import { loadJourneySummaries } from "../queries"

describe("loadJourneySummaries", () => {
    test("caps days, badges and recent visits per user in SQL and keeps total badge counts", async () => {
        const userId = "11111111-1111-1111-1111-111111111111"
        const queries: Array<{ sql: string; params: unknown[] }> = []
        const client = {
            query: async (sql: string, params?: unknown[]) => {
                queries.push({ sql, params: params ?? [] })
                if (sql.includes("ranked_badges")) {
                    return {
                        rows: [
                            {
                                user_id: userId,
                                name: "First",
                                rarity: "rare",
                                awarded_at: null,
                                metadata: null,
                                total_count: 7,
                            },
                            {
                                user_id: userId,
                                name: "Second",
                                rarity: "common",
                                awarded_at: null,
                                metadata: null,
                                total_count: 7,
                            },
                        ],
                    }
                }
                return { rows: [] }
            },
        } as unknown as Client

        const summaries = await loadJourneySummaries(
            client,
            [userId],
            new Date("2099-12-11T04:00:00.000Z"),
        )

        const days = queries.find((query) => query.sql.includes("ranked_days"))
        expect(days).toBeDefined()
        expect(days!.sql).toContain(
            "row_number() OVER (PARTITION BY user_id ORDER BY day DESC)",
        )
        expect(days!.sql).toContain("WHERE rn <= 366")

        const badges = queries.find((query) => query.sql.includes("ranked_badges"))
        expect(badges).toBeDefined()
        expect(badges!.sql).toContain(
            "count(*) OVER (PARTITION BY ub.user_id)::int AS total_count",
        )
        expect(badges!.sql).toContain("WHERE rn <= $2")
        expect(badges!.params).toContain(5)

        const visits = queries.find((query) => query.sql.includes("ranked_visits"))
        expect(visits).toBeDefined()
        expect(visits!.sql).toContain(
            "ORDER BY max(cv.visited_at) DESC NULLS LAST, c.slug ASC",
        )
        expect(visits!.sql).toContain("WHERE rn <= $2")
        expect(visits!.params).toContain(3)

        expect(summaries.get(userId)?.badges).toBe(7)
        expect(summaries.get(userId)?.badge_list).toHaveLength(2)
    })
})
