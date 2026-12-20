import { describe, it, expect, mock, beforeEach } from "bun:test"
import { getTableName } from "drizzle-orm"
import { user as authUser, cafes, blogPosts, cafeCrawls } from "@/db/schema"

type Row = Record<string, unknown>

let rowsFor: (table: unknown) => Row[] = () => []
const queriedTables: unknown[] = []

function makeSelectChain() {
    let table: unknown
    const chain: Record<string, unknown> = {}
    chain.from = (selected: unknown) => {
        table = selected
        queriedTables.push(selected)
        return chain
    }
    chain.where = () => chain
    chain.limit = () => Promise.resolve(rowsFor(table))
    chain.then = (
        resolve: (value: Row[]) => unknown,
        reject: (reason: unknown) => unknown
    ) => Promise.resolve(rowsFor(table)).then(resolve, reject)
    return chain
}

mock.module("@/db", () => ({
    db: { select: () => makeSelectChain() },
}))

const { getGroundsInfo } = await import("@/utils/ai/grounds-info")

beforeEach(() => {
    queriedTables.length = 0
    rowsFor = (table) => {
        if (table === cafes) return [{ count: 11 }]
        if (table === blogPosts) return [{ count: 7 }]
        if (table === cafeCrawls) return [{ count: 3 }]
        if (table === authUser) return [{ count: 21 }]
        return []
    }
})

describe("getGroundsInfo", () => {
    it("counts registered users from the authentication table", async () => {
        const info = await getGroundsInfo()

        expect(info.stats).toEqual({
            totalCafes: 11,
            totalBlogPosts: 7,
            totalCrawls: 3,
            totalUsers: 21,
        })
        expect(queriedTables.includes(authUser)).toBe(true)
        expect(queriedTables.map((table) => getTableName(table as never))).not.toContain("profiles")
    })
})
