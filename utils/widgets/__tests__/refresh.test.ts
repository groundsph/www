import { beforeEach, describe, expect, it, mock } from "bun:test"
import { PgDialect } from "drizzle-orm/pg-core"

const whereConditions: unknown[] = []

mock.module("@/db", () => ({
    db: {
        update: () => ({
            set: () => ({
                where: (condition: unknown) => {
                    whereConditions.push(condition)
                    return Promise.resolve({ rowsAffected: 1 })
                },
            }),
        }),
    },
}))

const { refreshWidgetSnapshotsForUsers } = await import(
    "@/utils/widgets/refresh"
)

beforeEach(() => {
    whereConditions.length = 0
})

describe("widget snapshot expiry", () => {
    it("chunks large user lists below the Postgres parameter limit", async () => {
        const userIds = Array.from({ length: 2505 }, (_, index) => `user-${index}`)

        await refreshWidgetSnapshotsForUsers(userIds, { kinds: ["journey"] })

        expect(whereConditions).toHaveLength(3)
        const dialect = new PgDialect()
        const compiled = whereConditions.map((condition) =>
            dialect.sqlToQuery(condition as never)
        )
        expect(compiled.map((query) => query.params.length)).toEqual([
            1001, 1001, 506,
        ])
        for (const query of compiled) {
            expect(query.params).toContain("journey")
        }
    })
})
