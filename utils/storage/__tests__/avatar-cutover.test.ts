import { describe, it, expect, mock, beforeEach } from "bun:test"
import { user as authUser, profiles } from "@/db/schema"
import { STORAGE_BUCKETS } from "@/utils/storage/types"

type Row = Record<string, unknown>

let mockUser: { id: string; role?: string } | null = { id: "user-1" }
let rowsFor: (table: unknown) => Row[] = () => []
const queriedTables: unknown[] = []
const updateCalls: Array<{ table: unknown; values: Row }> = []
const uploads: Array<{ bucket: string; path: string }> = []
const deleteCalls: Array<{ bucket: string; paths: string[] }> = []

const storage = {
    extractPathFromUrl(url: string, bucket: string): string | null {
        const prefix = `https://cdn.test/${bucket}/`
        if (!url.startsWith(prefix)) return null
        return url.slice(prefix.length).split("?")[0]
    },
    async upload(bucket: string, path: string) {
        uploads.push({ bucket, path })
        return { success: true, url: `https://cdn.test/${bucket}/${path}` }
    },
    async delete(bucket: string, paths: string[]) {
        deleteCalls.push({ bucket, paths: [...paths] })
        return { success: true, deleted: paths.length }
    },
}

function makeSelectChain() {
    let table: unknown
    const chain: Record<string, unknown> = {}
    chain.from = (selected: unknown) => {
        table = selected
        queriedTables.push(selected)
        return chain
    }
    chain.leftJoin = () => chain
    chain.innerJoin = () => chain
    chain.where = () => chain
    chain.orderBy = () => chain
    chain.groupBy = () => chain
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
        update: (table: unknown) => ({
            set: (values: Row) => {
                updateCalls.push({ table, values })
                return { where: () => Promise.resolve() }
            },
        }),
        insert: () => ({ values: () => Promise.resolve() }),
        delete: () => ({ where: () => Promise.resolve() }),
    },
}))

mock.module("@/lib/auth", () => ({
    getCurrentUser: () => Promise.resolve(mockUser),
}))

mock.module("@/app/api/actions/owner", () => ({
    isOwnerOfCafe: () => Promise.resolve(true),
}))

mock.module("@/utils/storage/factory", () => ({
    getStorageProvider: async () => storage,
    getStorageProviderName: () => "test",
    isUsingR2: () => false,
}))

mock.module("@/utils/storage", () => ({
    getStorageProvider: async () => storage,
    STORAGE_BUCKETS,
    validateFile: async () => ({ valid: true }),
    generateFilePath: () => "",
    generateCafeFilePath: () => "",
    generateRootFilePath: () => "",
}))

const actions = await import("@/utils/storage/actions")

beforeEach(() => {
    mockUser = { id: "user-1" }
    rowsFor = () => []
    queriedTables.length = 0
    updateCalls.length = 0
    uploads.length = 0
    deleteCalls.length = 0
})

function avatarForm() {
    const form = new FormData()
    form.append("avatar", new File(["image"], "avatar.jpg", { type: "image/jpeg" }))
    return form
}

describe("avatar actions cutover", () => {
    it("stores an uploaded avatar in the authentication table's image column", async () => {
        const result = await actions.uploadAvatarAction(avatarForm())

        expect(result.success).toBe(true)
        expect(result.url).toStartWith("https://cdn.test/avatars/user-1/")
        expect(updateCalls).toHaveLength(1)
        expect(updateCalls[0].table === authUser).toBe(true)
        expect(updateCalls[0].values).toEqual(
            expect.objectContaining({ image: result.url })
        )
        expect(updateCalls.some((call) => call.table === profiles)).toBe(false)
    })

    it("removes the stored avatar resolved from the authentication table", async () => {
        rowsFor = (table) =>
            table === authUser
                ? [{ avatarUrl: "https://cdn.test/avatars/user-1/old.jpg?t=1" }]
                : table === profiles
                  ? [{ avatarUrl: "https://cdn.test/avatars/user-1/wrong.jpg" }]
                  : []

        const result = await actions.removeAvatarAction()

        expect(result.success).toBe(true)
        expect(deleteCalls).toEqual([
            { bucket: STORAGE_BUCKETS.AVATARS, paths: ["user-1/old.jpg"] },
        ])
        expect(updateCalls).toHaveLength(1)
        expect(updateCalls[0].table === authUser).toBe(true)
        expect(updateCalls[0].values).toEqual(expect.objectContaining({ image: null }))
        expect(queriedTables.includes(authUser)).toBe(true)
        expect(queriedTables.some((table) => table === profiles)).toBe(false)
    })

    it("checks the admin role on the authentication table", async () => {
        rowsFor = (table) => {
            if (table === authUser) return [{ role: "user" }]
            if (table === profiles) return [{ role: "admin" }]
            return []
        }

        const result = await actions.uploadBadgeImageAction(new FormData())

        expect(result).toEqual({ success: false, error: "Admin access required" })
        expect(queriedTables.includes(authUser)).toBe(true)
        expect(queriedTables.some((table) => table === profiles)).toBe(false)
    })
})
