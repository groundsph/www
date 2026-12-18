import { describe, it, expect, beforeEach, mock } from "bun:test"
import { STORAGE_BUCKETS } from "@/utils/storage/types"

type Row = Record<string, unknown>

let mockUser: { id: string } | null = { id: "owner-1" }
let selectQueue: Row[][] = []
const deleteCalls: { bucket: string; paths: string[] }[] = []
const signedUrlCalls: { bucket: string; path: string }[] = []

const storage = {
    extractPathFromUrl(url: string, bucket: string): string | null {
        // Mirrors the provider, including the bare-path branch that ownership
        // proof reads rely on being left untouched.
        if (!url.includes("://")) {
            return url.split("?")[0] || null
        }
        const prefix = `https://cdn.test/${bucket}/`
        if (!url.startsWith(prefix)) return null
        return url.slice(prefix.length).split("?")[0]
    },
    async delete(bucket: string, paths: string[]) {
        deleteCalls.push({ bucket, paths: [...paths] })
        return { success: true, deleted: paths.length }
    },
    async createSignedUrl(bucket: string, path: string) {
        signedUrlCalls.push({ bucket, path })
        return {
            success: true,
            signedUrl: `https://signed.test/${bucket}/${path}`,
            expiresAt: new Date(),
        }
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

mock.module("@/db", () => ({
    db: {
        select: () => makeSelectChain(),
        update: () => ({ set: () => ({ where: () => Promise.resolve() }) }),
        insert: () => ({ values: () => Promise.resolve() }),
        delete: () => ({ where: () => Promise.resolve() }),
    },
}))

const actions = await import("@/utils/storage/actions")

beforeEach(() => {
    mockUser = { id: "owner-1" }
    selectQueue = []
    deleteCalls.length = 0
    signedUrlCalls.length = 0
})

describe("storage deletion boundary", () => {
    it("removes the three delete exports that had no callers", () => {
        const exports = actions as Record<string, unknown>
        expect(exports.deleteBlogImageAction).toBeUndefined()
        expect(exports.deleteEventImageAction).toBeUndefined()
        expect(exports.deleteMenuPhotoAction).toBeUndefined()
    })

    it("deletes a cafe image resolved from the cafe row", async () => {
        selectQueue = [[{
            ownerIds: ["owner-1"],
            thumbnail: "https://cdn.test/cafes/cafe-a/cover.webp",
            gallery: ["https://cdn.test/cafes/cafe-a/one.webp"],
        }]]

        const result = await actions.deleteSingleCafeImageAction(
            "cafe-a",
            "https://cdn.test/cafes/cafe-a/one.webp"
        )

        expect(result.success).toBe(true)
        expect(deleteCalls).toEqual([
            { bucket: STORAGE_BUCKETS.CAFES, paths: ["cafe-a/one.webp"] },
        ])
    })

    it("refuses another cafe's image identifier even when the caller owns their own cafe", async () => {
        selectQueue = [[{
            ownerIds: ["owner-1"],
            thumbnail: null,
            gallery: ["https://cdn.test/cafes/cafe-a/one.webp"],
        }]]

        const result = await actions.deleteSingleCafeImageAction(
            "cafe-a",
            "https://cdn.test/cafes/cafe-b/other.webp"
        )

        expect(result.success).toBe(false)
        expect(deleteCalls).toEqual([])
    })

    it("refuses a bare path with no scheme passed to a deletion", async () => {
        selectQueue = [[{
            ownerIds: ["owner-1"],
            thumbnail: null,
            gallery: ["https://cdn.test/cafes/cafe-a/one.webp"],
        }]]

        const result = await actions.deleteSingleCafeImageAction(
            "cafe-a",
            "cafes/cafe-a/one.webp"
        )

        expect(result.success).toBe(false)
        expect(deleteCalls).toEqual([])
    })

    it("refuses a URL passed in place of a row identifier", async () => {
        selectQueue = []

        const result = await actions.deleteCafeImagesAction(
            "https://cdn.test/cafes/cafe-a/cover.webp"
        )

        expect(result.success).toBe(false)
        expect(deleteCalls).toEqual([])
    })

    it("deletes all cafe images from the cafe row by cafe id", async () => {
        selectQueue = [[{
            ownerIds: ["owner-1"],
            thumbnail: "https://cdn.test/cafes/cafe-a/cover.webp",
            gallery: ["https://cdn.test/cafes/cafe-a/one.webp"],
        }]]

        const result = await actions.deleteCafeImagesAction("cafe-a")

        expect(result.success).toBe(true)
        expect(deleteCalls).toEqual([
            {
                bucket: STORAGE_BUCKETS.CAFES,
                paths: ["cafe-a/cover.webp", "cafe-a/one.webp"],
            },
        ])
    })

    it("derives badge-stamp ownership from the cafe row, not the path prefix", async () => {
        selectQueue = [[{
            ownerIds: ["owner-1"],
            badgeStampUrl: "https://cdn.test/badges/someone-elses-id/stamp.png",
        }]]

        const result = await actions.deleteCafeBadgeStampAction("cafe-a")

        expect(result.success).toBe(true)
        expect(deleteCalls).toEqual([
            {
                bucket: STORAGE_BUCKETS.BADGES,
                paths: ["someone-elses-id/stamp.png"],
            },
        ])
    })

    it("refuses a badge-stamp deletion by a non-owner even if the path names their cafe", async () => {
        mockUser = { id: "owner-1" }
        selectQueue = [[{
            ownerIds: ["owner-2"],
            badgeStampUrl: "https://cdn.test/badges/cafe-a/stamp.png",
        }]]

        const result = await actions.deleteCafeBadgeStampAction("cafe-a")

        expect(result.success).toBe(false)
        expect(deleteCalls).toEqual([])
    })

    it("resolves review images from the review row", async () => {
        mockUser = { id: "reviewer-1" }
        selectQueue = [[{
            userId: "reviewer-1",
            images: ["https://cdn.test/reviews/reviewer-1/photo.webp"],
        }]]

        const result = await actions.deleteReviewImagesAction("review-1")

        expect(result.success).toBe(true)
        expect(deleteCalls).toEqual([
            {
                bucket: STORAGE_BUCKETS.REVIEWS,
                paths: ["reviewer-1/photo.webp"],
            },
        ])
    })

    it("refuses another user's review image deletion", async () => {
        mockUser = { id: "user-1" }
        selectQueue = [
            [{ userId: "user-2", images: ["https://cdn.test/reviews/user-2/photo.webp"] }],
            [{ role: "user" }],
        ]

        const result = await actions.deleteReviewImagesAction("review-1")

        expect(result.success).toBe(false)
        expect(deleteCalls).toEqual([])
    })

    it("resolves badge images from the badge row for staff", async () => {
        mockUser = { id: "admin-1" }
        selectQueue = [
            [{ role: "admin" }],
            [{ imageUrl: "https://cdn.test/badges/definition.png" }],
        ]

        const result = await actions.deleteBadgeImageAction("badge-1")

        expect(result.success).toBe(true)
        expect(deleteCalls).toEqual([
            { bucket: STORAGE_BUCKETS.BADGES, paths: ["definition.png"] },
        ])
    })

    it("still reads an ownership proof from its stored bare path", async () => {
        mockUser = { id: "admin-1" }
        selectQueue = [[{ role: "admin" }]]

        const result = await actions.getOwnershipProofSignedUrlAction("user-1/proof.pdf")

        expect(result.success).toBe(true)
        expect(signedUrlCalls).toEqual([
            { bucket: STORAGE_BUCKETS.OWNERSHIP_PROOFS, path: "user-1/proof.pdf" },
        ])
    })
})
