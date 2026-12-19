import { describe, it, expect, mock, beforeEach } from "bun:test"
import { user as authUser, profiles, badgeDefinitions, userBadges } from "@/db/schema"

type Row = Record<string, unknown>

let rowsFor: (table: unknown) => Row[] = () => []
const queriedTables: unknown[] = []
const insertedRows: Array<{ table: unknown; values: Row }> = []

function makeSelectChain() {
    let table: unknown
    const chain: Record<string, unknown> = {}
    chain.from = (selected: unknown) => {
        table = selected
        queriedTables.push(selected)
        return chain
    }
    chain.innerJoin = () => chain
    chain.leftJoin = () => chain
    chain.where = () => chain
    chain.groupBy = () => chain
    chain.orderBy = () => chain
    chain.limit = () => Promise.resolve(rowsFor(table))
    chain.then = (
        resolve: (value: Row[]) => unknown,
        reject: (reason: unknown) => unknown
    ) => Promise.resolve(rowsFor(table)).then(resolve, reject)
    return chain
}

mock.module("@/db", () => ({
    db: {
        select: () => makeSelectChain(),
        selectDistinct: () => makeSelectChain(),
        insert: (table: unknown) => ({
            values: (values: Row) => {
                insertedRows.push({ table, values })
                return {
                    onConflictDoNothing: () => ({
                        returning: async () => [{ id: "award-1" }],
                    }),
                }
            },
        }),
    },
}))

const {
    BADGE_NAMES,
    checkSupporterBadge,
    getVisitedRegions,
    backfillBadgesForAllUsersInternal,
} = await import("@/utils/badges/badge-logic")

beforeEach(() => {
    rowsFor = () => []
    queriedTables.length = 0
    insertedRows.length = 0
})

describe("badge logic cutover", () => {
    it("awards the supporter badge from the authentication table's flag", async () => {
        rowsFor = (table) => {
            if (table === authUser) return [{ isSupporter: true }]
            if (table === badgeDefinitions) return [{ id: "badge-supporter" }]
            if (table === userBadges) return []
            if (table === profiles) return [{ isSupporter: false }]
            return []
        }

        const awarded = await checkSupporterBadge("user-1")

        expect(awarded).toEqual([BADGE_NAMES.GROUNDS_SUPPORTER])
        expect(queriedTables.includes(authUser)).toBe(true)
        expect(queriedTables.some((table) => table === profiles)).toBe(false)
        expect(insertedRows).toEqual([
            {
                table: userBadges,
                values: expect.objectContaining({
                    userId: "user-1",
                    badgeId: "badge-supporter",
                }),
            },
        ])
    })

    it("does not award the supporter badge from an old-table flag", async () => {
        rowsFor = (table) => {
            if (table === authUser) return [{ isSupporter: false }]
            if (table === profiles) return [{ isSupporter: true }]
            if (table === badgeDefinitions) return [{ id: "badge-supporter" }]
            return []
        }

        expect(await checkSupporterBadge("user-1")).toEqual([])
        expect(insertedRows).toEqual([])
    })

    it("reads legacy passport visits from the authentication table", async () => {
        // The cafe lookup happens against `cafes`, not a string table name.
        const cafesModule = await import("@/db/schema")
        rowsFor = (table) => {
            if (table === authUser) {
                return [{ passport: { visited_ids: ["cafe-legacy"] } }]
            }
            if (table === profiles) {
                return [{ passport: { visited_ids: [] } }]
            }
            if (table === cafesModule.cafes) return [{ region: "Region I" }]
            return []
        }

        expect(await getVisitedRegions("user-1")).toEqual(["Region I"])
        expect(queriedTables.includes(authUser)).toBe(true)
        expect(queriedTables.some((table) => table === profiles)).toBe(false)
    })

    it("enumerates users for the backfill from the authentication table", async () => {
        const result = await backfillBadgesForAllUsersInternal()

        expect(result.success).toBe(false)
        expect(queriedTables.includes(authUser)).toBe(true)
        expect(queriedTables.some((table) => table === profiles)).toBe(false)
    })
})
