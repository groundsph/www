import { describe, it, expect, mock, beforeEach } from "bun:test"
import { getTableName } from "drizzle-orm"
import { user as authUser } from "@/db/schema"

type Row = Record<string, unknown>

let joinedTables: unknown[] = []
let returnedRows: Row[] = []

function makeSelectChain() {
    const chain: Record<string, unknown> = {}
    chain.from = () => chain
    chain.innerJoin = (table: unknown) => {
        joinedTables.push(table)
        return chain
    }
    chain.where = () => chain
    chain.orderBy = () => chain
    chain.limit = () => Promise.resolve(returnedRows)
    return chain
}

mock.module("@/db", () => ({
    db: { select: () => makeSelectChain() },
}))

const { searchBlogPosts } = await import("@/utils/ai/tools/blog-search")

beforeEach(() => {
    joinedTables = []
    returnedRows = []
})

describe("searchBlogPosts", () => {
    it("exports a searchBlogPosts function", async () => {
        const mod = await import("@/utils/ai/tools/blog-search")
        expect(typeof mod.searchBlogPosts).toBe("function")
    })

    it("joins the authentication table for the author name", async () => {
        returnedRows = [
            {
                id: "post-1",
                title: "Kape Kape",
                slug: "kape-kape",
                excerpt: "A story",
                category: "news",
                coverImage: null,
                tags: null,
                viewsCount: 4,
                publishedAt: new Date("2026-12-01T00:00:00.000Z"),
                authorName: "Ada",
            },
        ]

        const result = await searchBlogPosts("kape")

        expect("error" in result).toBe(false)
        if ("error" in result) throw new Error(result.error)
        expect(result.posts[0].author).toEqual({ displayName: "Ada" })
        expect(joinedTables.includes(authUser)).toBe(true)
        expect(joinedTables.map((table) => getTableName(table as never))).not.toContain("profiles")
    })
})
