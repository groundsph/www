import { describe, it, expect, mock, beforeEach } from "bun:test"
import { user as authUser, profiles } from "@/db/schema"

type Row = Record<string, unknown>

let mockUser: { id: string; role?: string | null } | null = { id: "user-1", role: "user" }
let isOwner = false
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
    return chain
}

mock.module("@/db", () => ({
    db: { select: () => makeSelectChain() },
}))

mock.module("@/lib/auth", () => ({
    getCurrentUser: () => Promise.resolve(mockUser),
}))

mock.module("@/utils/owner/cafe-ownership", () => ({
    isCafeOwner: () => Promise.resolve(isOwner),
}))

const { canWriteMenuDirectly } = await import("@/utils/menu/trusted-menu-write")

beforeEach(() => {
    mockUser = { id: "user-1", role: "user" }
    isOwner = false
    rowsFor = () => []
    queriedTables.length = 0
})

describe("canWriteMenuDirectly", () => {
    it("allows an admin from the authentication role", async () => {
        mockUser = { id: "admin-1", role: "admin" }

        expect(await canWriteMenuDirectly("cafe-1")).toBe(true)
    })

    it("resolves a non-staff session role from the authentication table's role column", async () => {
        rowsFor = (table) => {
            if (table === authUser) return [{ role: "admin" }]
            if (table === profiles) return [{ role: "user" }]
            return []
        }

        expect(await canWriteMenuDirectly("cafe-1")).toBe(true)
        expect(queriedTables.includes(authUser)).toBe(true)
        expect(queriedTables.some((table) => table === profiles)).toBe(false)
    })

    it("does not grant admin from an old-table role", async () => {
        rowsFor = (table) => {
            if (table === authUser) return [{ role: "user" }]
            if (table === profiles) return [{ role: "admin" }]
            return []
        }

        expect(await canWriteMenuDirectly("cafe-1")).toBe(false)
    })

    it("does not treat a moderator as an admin", async () => {
        mockUser = { id: "mod-1", role: "moderator" }

        expect(await canWriteMenuDirectly("cafe-1")).toBe(false)
    })

    it("allows the cafe owner", async () => {
        isOwner = true

        expect(await canWriteMenuDirectly("cafe-1")).toBe(true)
    })

    it("refuses a signed-in non-owner with no staff role", async () => {
        expect(await canWriteMenuDirectly("cafe-1")).toBe(false)
    })

    it("refuses a caller without a session", async () => {
        mockUser = null
        isOwner = true

        expect(await canWriteMenuDirectly("cafe-1")).toBe(false)
    })
})
