import { describe, it, expect, mock, beforeEach } from "bun:test"
import { user as authUser, profiles, cafes, cafeRatingStats } from "@/db/schema"

type Row = Record<string, unknown>

let joinedTables: unknown[] = []
let rowsFor: (table: unknown) => Row[] = () => []

function makeSelectChain() {
    let table: unknown
    const chain: Record<string, unknown> = {}
    chain.from = (selected: unknown) => {
        table = selected
        return chain
    }
    chain.innerJoin = (joined: unknown) => {
        joinedTables.push(joined)
        return chain
    }
    chain.where = () => chain
    chain.orderBy = () => chain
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

const { getCafeReviews } = await import("@/utils/ai/tools/cafe-reviews")

beforeEach(() => {
    joinedTables = []
    rowsFor = () => []
})

describe("getCafeReviews", () => {
    it("exports a getCafeReviews function", async () => {
        const mod = await import("@/utils/ai/tools/cafe-reviews")
        expect(typeof mod.getCafeReviews).toBe("function")
    })

    it("joins the authentication table for review authors", async () => {
        rowsFor = (table) => {
            if (table === cafes) return [{ id: "cafe-1" }]
            if (table === cafeRatingStats) {
                return [{ averageRating: 4.5, totalReviews: 3 }]
            }
            if (table === authUser) return []
            // The review query reads from `reviews`; its selected aliases are
            // what the mapper consumes.
            if (table !== profiles) {
                return [
                    {
                        id: "review-1",
                        rating: 5,
                        comment: "Great",
                        images: null,
                        isVerifiedVisit: true,
                        likesCount: 2,
                        createdAt: new Date("2026-12-01T00:00:00.000Z"),
                        username: "ada",
                        displayName: "Ada",
                        avatarUrl: "https://cdn.test/avatars/ada.jpg",
                    },
                ]
            }
            return []
        }

        const result = await getCafeReviews("kape-lolo")

        expect("error" in result).toBe(false)
        if ("error" in result) throw new Error(result.error)
        expect(result.reviews[0].author).toEqual({
            username: "ada",
            displayName: "Ada",
            avatarUrl: "https://cdn.test/avatars/ada.jpg",
        })
        expect(result.totalReviews).toBe(3)
        expect(result.averageRating).toBe(4.5)
        expect(joinedTables.includes(authUser)).toBe(true)
        expect(joinedTables.some((table) => table === profiles)).toBe(false)
    })
})
