import { describe, it, expect, beforeEach, mock } from "bun:test"
import { STORAGE_BUCKETS } from "@/utils/storage/types"

type Row = Record<string, unknown>

let mockUser: { id: string } | null = { id: "owner-1" }
let selectQueue: Row[][] = []
const deleteCalls: { bucket: string; paths: string[] }[] = []

const storage = {
    extractPathFromUrl(url: string, bucket: string): string | null {
        if (!url.includes("://")) return url.split("?")[0] || null
        const prefix = `https://cdn.test/${bucket}/`
        if (!url.startsWith(prefix)) return null
        return url.slice(prefix.length).split("?")[0]
    },
    async delete(bucket: string, paths: string[]) {
        deleteCalls.push({ bucket, paths: [...paths] })
        return { success: true, deleted: paths.length }
    },
}

const makeSelectChain = () => {
    const chain: Record<string, unknown> = {};
    chain.from = () => chain
    chain.leftJoin = () => chain
    chain.innerJoin = () => chain
    chain.where = () => chain
    chain.orderBy = () => chain
    chain.groupBy = () => chain
    chain.limit = () => Promise.resolve(selectQueue.shift() ?? [])
    chain.then = (
        resolve: (value: Row[]) => unknown,
        reject: (reason: unknown) => unknown
    ) => Promise.resolve(selectQueue.shift() ?? []).then(resolve, reject)
    return chain
}

mock.module("next/headers", () => ({
    headers: () => Promise.resolve({ get: () => null }),
}))

mock.module("next/cache", () => ({
    revalidatePath: () => {},
    revalidateTag: () => {},
}))

mock.module("@/lib/auth", () => ({
    getCurrentUser: () => Promise.resolve(mockUser),
}))

mock.module("@/app/api/actions/system-logs", () => ({
    logSystemAction: () => Promise.resolve(),
}))

mock.module("@/utils/contribution-logging", () => ({
    logContribution: () => Promise.resolve(),
    getChangedFields: () => [],
    generateChangeSummary: () => "",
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

mock.module("@/db", () => ({
    db: {
        select: () => makeSelectChain(),
        update: () => ({ set: () => ({ where: () => Promise.resolve() }) }),
        insert: () => ({ values: () => Promise.resolve() }),
        delete: () => ({ where: () => Promise.resolve() }),
    },
}))

const { deleteCafeImageAsOwner, updateCafeImagesAsOwner } = await import("@/app/api/actions/owner")

beforeEach(() => {
    mockUser = { id: "owner-1" }
    selectQueue = []
    deleteCalls.length = 0
})

describe("deleteCafeImageAsOwner", () => {
    it("refuses an owner's own cafe id paired with another cafe's image identifier", async () => {
        selectQueue = [
            [{ ownerIds: ["owner-1"] }],
            [{
                ownerIds: ["owner-1"],
                thumbnail: null,
                gallery: ["https://cdn.test/cafes/cafe-a/one.webp"],
            }],
        ]

        const result = await deleteCafeImageAsOwner(
            "cafe-a",
            "https://cdn.test/cafes/cafe-b/other.webp"
        )

        expect(result.success).toBe(false)
        expect(deleteCalls).toEqual([])
    })

    it("refuses a bare path with no scheme", async () => {
        selectQueue = [
            [{ ownerIds: ["owner-1"] }],
            [{
                ownerIds: ["owner-1"],
                thumbnail: null,
                gallery: ["https://cdn.test/cafes/cafe-a/one.webp"],
            }],
        ]

        const result = await deleteCafeImageAsOwner("cafe-a", "cafes/cafe-a/one.webp")

        expect(result.success).toBe(false)
        expect(deleteCalls).toEqual([])
    })

    it("deletes an image that is in the owner's cafe row", async () => {
        selectQueue = [
            [{ ownerIds: ["owner-1"] }],
            [{
                ownerIds: ["owner-1"],
                thumbnail: null,
                gallery: ["https://cdn.test/cafes/cafe-a/one.webp"],
            }],
        ]

        const result = await deleteCafeImageAsOwner(
            "cafe-a",
            "https://cdn.test/cafes/cafe-a/one.webp"
        )

        expect(result.success).toBe(true)
        expect(deleteCalls).toEqual([
            { bucket: STORAGE_BUCKETS.CAFES, paths: ["cafe-a/one.webp"] },
        ])
    })
})

describe("updateCafeImagesAsOwner", () => {
    it("deletes an image removed by the patch, resolving its key from the stored row", async () => {
        const cafeId = "11111111-1111-1111-1111-111111111111"
        selectQueue = [
            [{ ownerIds: ["owner-1"] }],
            [{
                thumbnail: `https://cdn.test/cafes/${cafeId}/cover.webp`,
                gallery: [`https://cdn.test/cafes/${cafeId}/keep.webp`],
            }],
        ]

        const result = await updateCafeImagesAsOwner(cafeId, {
            thumbnail: `https://cdn.test/cafes/${cafeId}/new.webp`,
        })

        expect(result.success).toBe(true)
        expect(deleteCalls).toEqual([
            { bucket: STORAGE_BUCKETS.CAFES, paths: [`${cafeId}/cover.webp`] },
        ])
    })
})
