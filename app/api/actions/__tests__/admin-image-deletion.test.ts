import { describe, it, expect, beforeEach, mock } from "bun:test"
import { cafes, profiles, user } from "@/db/schema"
import { STORAGE_BUCKETS } from "@/utils/storage/types"

type Row = Record<string, unknown>

interface LogCall {
    action: string
    entityType: string
    entityId: string
    beforeValue: unknown
    afterValue: unknown
    metadata: unknown
}

let mockCaller: { id: string } | null = { id: "moderator-1" }
let mockProfile: { role: string | null; regions: string[] | null } = {
    role: "moderator",
    regions: ["Cebu"],
}
let mockCafe: Row | null = null
const deleteCalls: { bucket: string; paths: string[] }[] = []
const logCalls: LogCall[] = []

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

const makeSelectChain = (table: unknown) => {
    const rows = () => {
        if (table === user || table === profiles) return Promise.resolve([mockProfile])
        if (table === cafes) return Promise.resolve(mockCafe ? [mockCafe] : [])
        return Promise.resolve([])
    }
    const chain: Record<string, unknown> = {}
    chain.from = () => chain
    chain.where = () => chain
    chain.orderBy = () => chain
    chain.groupBy = () => chain
    chain.leftJoin = () => chain
    chain.innerJoin = () => chain
    chain.limit = () => rows()
    chain.then = (
        resolve: (value: Row[]) => unknown,
        reject: (reason: unknown) => unknown
    ) => rows().then(resolve, reject)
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
    getCurrentUser: () => Promise.resolve(mockCaller),
    auth: {},
}))

mock.module("@/app/api/actions/system-logs", () => ({
    logSystemAction: async (
        action: string,
        entityType: string,
        entityId: string,
        beforeValue: unknown,
        afterValue: unknown,
        metadata: unknown
    ) => {
        logCalls.push({ action, entityType, entityId, beforeValue, afterValue, metadata })
    },
}))

mock.module("@/utils/contribution-logging", () => ({
    logContribution: () => Promise.resolve(),
    getChangedFields: () => [],
    generateChangeSummary: () => "",
}))

mock.module("@/utils/email", () => ({
    sendCafeApprovedEmail: () => Promise.resolve(),
    sendCafeRejectedEmail: () => Promise.resolve(),
    sendVerificationApprovedEmail: () => Promise.resolve(),
}))

mock.module("@/utils/storage/factory", () => ({
    getStorageProvider: async () => storage,
    getStorageProviderName: () => "test",
    isUsingR2: () => false,
}))

mock.module("@/db", () => ({
    db: {
        select: () => ({
            from: (table: unknown) => makeSelectChain(table),
        }),
        update: () => ({ set: () => ({ where: () => Promise.resolve() }) }),
        insert: () => ({ values: () => Promise.resolve() }),
        delete: () => ({ where: () => Promise.resolve() }),
    },
}))

const { adminDeleteCafeImage } = await import("@/app/api/actions/admin")

const CAFE_ID = "22222222-2222-4222-8222-222222222222"
const UPLOADER_ID = "11111111-1111-4111-8111-111111111111"
const STORED_URL = `https://cdn.test/cafes/${UPLOADER_ID}/photo.webp`

const cafeRow = (overrides: Row = {}): Row => ({
    ownerIds: [],
    thumbnail: null,
    gallery: [STORED_URL],
    region: "Cebu",
    ...overrides,
})

beforeEach(() => {
    mockCaller = { id: "moderator-1" }
    mockProfile = { role: "moderator", regions: ["Cebu"] }
    mockCafe = cafeRow()
    deleteCalls.length = 0
    logCalls.length = 0
})

describe("adminDeleteCafeImage — moderator region scope", () => {
    it("refuses a cafe in another region with the same response a missing cafe produces", async () => {
        mockCafe = null
        const missing = await adminDeleteCafeImage(CAFE_ID, STORED_URL)

        mockCafe = cafeRow({ region: "Metro Manila" })
        const crossRegion = await adminDeleteCafeImage(CAFE_ID, STORED_URL)

        expect(crossRegion).toEqual(missing)
        expect(crossRegion.success).toBe(false)
        expect(crossRegion.error).toBe("Cafe not found")
        expect(deleteCalls).toEqual([])
        expect(logCalls).toEqual([])
    })

    it("lets a moderator delete an image on a cafe inside their assigned region", async () => {
        const result = await adminDeleteCafeImage(CAFE_ID, STORED_URL)

        expect(result).toEqual({ success: true })
        expect(deleteCalls).toEqual([
            { bucket: STORAGE_BUCKETS.CAFES, paths: [`${UPLOADER_ID}/photo.webp`] },
        ])
    })
})

describe("adminDeleteCafeImage — admin scope", () => {
    it("does not region-scope an admin and the deletion succeeds", async () => {
        mockCaller = { id: "admin-1" }
        mockProfile = { role: "admin", regions: ["Cebu"] }
        mockCafe = cafeRow({ region: "Metro Manila" })

        const result = await adminDeleteCafeImage(CAFE_ID, STORED_URL)

        expect(result).toEqual({ success: true })
        expect(deleteCalls).toEqual([
            { bucket: STORAGE_BUCKETS.CAFES, paths: [`${UPLOADER_ID}/photo.webp`] },
        ])
    })
})

describe("adminDeleteCafeImage — audit entry", () => {
    it("records the cafe and the object actually deleted, derived from the row", async () => {
        mockCaller = { id: "admin-1" }
        mockProfile = { role: "admin", regions: null }

        await adminDeleteCafeImage(CAFE_ID, STORED_URL)

        expect(logCalls).toEqual([
            {
                action: "delete",
                entityType: "cafe",
                entityId: CAFE_ID,
                beforeValue: { imageUrl: STORED_URL },
                afterValue: null,
                metadata: {
                    reason: "Cafe image deleted by admin",
                    image_url: STORED_URL,
                },
            },
        ])
    })

    it("writes no audit entry for a caller-supplied URL that is not on the cafe row", async () => {
        mockCaller = { id: "admin-1" }
        mockProfile = { role: "admin", regions: null }

        const result = await adminDeleteCafeImage(
            CAFE_ID,
            `https://cdn.test/cafes/${UPLOADER_ID}/caller-supplied.webp`
        )

        expect(result.success).toBe(false)
        expect(deleteCalls).toEqual([])
        expect(logCalls).toEqual([])
    })
})
