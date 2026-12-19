import { describe, it, expect, mock, beforeEach } from "bun:test"
import { user as authUser, profiles } from "@/db/schema"

type Row = Record<string, unknown>

let currentUser: { id: string } | null = { id: "user-1" }
let rowsFor: (table: unknown) => Row[] = () => []
const queriedTables: unknown[] = []

function resultRows(table: unknown): Row[] {
    return rowsFor(table)
}

function makeSelectChain() {
    let table: unknown
    const chain: Record<string, unknown> = {}
    chain.from = (selected: unknown) => {
        table = selected
        queriedTables.push(selected)
        return chain
    }
    chain.where = () => chain
    chain.limit = () => Promise.resolve(resultRows(table))
    chain.then = (
        resolve: (value: Row[]) => unknown,
        reject: (reason: unknown) => unknown
    ) => Promise.resolve(resultRows(table)).then(resolve, reject)
    return chain
}

mock.module("@/db", () => ({
    db: {
        select: () => makeSelectChain(),
    },
}))

mock.module("@/lib/auth", () => ({
    getCurrentUser: () => Promise.resolve(currentUser),
}))

const {
    normalizeRegions,
    canAccessRegion,
    getModeratorRegionsForCurrentUser,
} = await import("@/utils/moderation/region-access")

beforeEach(() => {
    currentUser = { id: "user-1" }
    rowsFor = () => []
    queriedTables.length = 0
})

describe("region access helpers", () => {
    it("normalizes and dedupes region list", () => {
        expect(normalizeRegions([" Region I ", "Region I", ""]) ).toEqual(["Region I"])
    })

    it("allows all when no regions set", () => {
        expect(canAccessRegion([], "Region II")).toBe(true)
        expect(canAccessRegion(null, "Region II")).toBe(true)
    })

    it("restricts when regions set", () => {
        expect(canAccessRegion(["Region I"], "Region I")).toBe(true)
        expect(canAccessRegion(["Region I"], "Region II")).toBe(false)
    })
})

describe("getModeratorRegionsForCurrentUser", () => {
    it("reads a moderator's assigned regions from the authentication table", async () => {
        currentUser = { id: "mod-1" }
        rowsFor = (table) => {
            if (table === authUser) {
                return [{ role: "moderator", regions: [" Region I ", "Region I", "Region II"] }]
            }
            if (table === profiles) {
                return [{ role: "user", regions: ["Old Table Region"] }]
            }
            return []
        }

        expect(await getModeratorRegionsForCurrentUser()).toEqual(["Region I", "Region II"])
        expect(queriedTables.includes(authUser)).toBe(true)
        expect(queriedTables.includes(profiles)).toBe(false)
    })

    it("grants unrestricted access to admins and plain users", async () => {
        for (const role of ["admin", "user"]) {
            queriedTables.length = 0
            rowsFor = (table) =>
                table === authUser ? [{ role, regions: ["Region I"] }] : []

            expect(await getModeratorRegionsForCurrentUser()).toEqual([])
            expect(queriedTables.some((table) => table === profiles)).toBe(false)
        }
    })

    it("ignores an admin role recorded only on the old table", async () => {
        rowsFor = (table) => {
            if (table === authUser) return [{ role: "user", regions: ["Region I"] }]
            if (table === profiles) return [{ role: "admin", regions: null }]
            return []
        }

        expect(await getModeratorRegionsForCurrentUser()).toEqual([])
    })

    it("returns an empty list without a session", async () => {
        currentUser = null

        expect(await getModeratorRegionsForCurrentUser()).toEqual([])
        expect(queriedTables).toEqual([])
    })
})
