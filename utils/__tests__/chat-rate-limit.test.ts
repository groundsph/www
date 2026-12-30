import { describe, it, expect, mock, beforeEach } from "bun:test"

// In-memory store for rate limit data
interface RateLimitRecord {
    sessionId: string
    usedCount: number
    windowStartedAt: Date
    updatedAt: Date
}

let mockRateLimitStore: Map<string, RateLimitRecord> = new Map()

// Mock drizzle-orm eq function
mock.module("drizzle-orm", () => ({
    eq: (left: unknown, right: string) => ({
        left,
        right,
        _: { value: right },
        toString: () => right,
    }),
    and: (...conditions: unknown[]) => ({ conditions }),
    or: (...conditions: unknown[]) => ({ conditions }),
    desc: (column: unknown) => ({ column, direction: "desc" }),
    asc: (column: unknown) => ({ column, direction: "asc" }),
}))

// Mock the database
mock.module("@/db", () => ({
    db: {
        query: {
            chatRateLimits: {
                findFirst: ({ where }: { where: { right?: string; _?: { value?: string } } }) => {
                    const sessionId = where?._?.value || where?.right
                    if (!sessionId) return Promise.resolve(null)
                    const record = mockRateLimitStore.get(sessionId)
                    return Promise.resolve(record || null)
                },
            },
        },
        insert: () => ({
            values: (data: RateLimitRecord) => {
                mockRateLimitStore.set(data.sessionId, { ...data })
                return {
                    returning: () => Promise.resolve([data]),
                }
            },
        }),
        update: () => ({
            set: (data: Partial<RateLimitRecord>) => ({
                where: (whereClause: { right?: string; _?: { value?: string } }) => {
                    const sessionId = whereClause?._?.value || whereClause?.right
                    if (!sessionId) return Promise.resolve([])
                    const existing = mockRateLimitStore.get(sessionId)
                    if (existing) {
                        mockRateLimitStore.set(sessionId, { ...existing, ...data })
                    }
                    return Promise.resolve([{ ...existing, ...data }])
                },
            }),
        }),
    },
}))

// Reset store before each test
const resetStore = () => {
    mockRateLimitStore = new Map()
}

// Import functions after mocking
const { incrementChatUsage, getChatRemaining, checkChatLimit, isActiveSupporter } = await import(
    "@/utils/chat-rate-limit"
)

const activeSupporter = {
    isSupporter: true,
    supporterExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
}
const lifetimeSupporter = { isSupporter: true, supporterExpiresAt: null }
const lapsedSupporter = {
    isSupporter: true,
    supporterExpiresAt: new Date(Date.now() - 1000),
}
const nonSupporter = { isSupporter: false, supporterExpiresAt: null }

describe("chat-rate-limit", () => {
    beforeEach(() => {
        resetStore()
    })

    it("enforces 30 per session", async () => {
        const sessionId = "test-session"
        for (let i = 0; i < 30; i++) {
            await incrementChatUsage(sessionId)
        }
        const remaining = await getChatRemaining(sessionId)
        expect(remaining).toBe(0)
    })

    it("throws RateLimitExceededError on 31st request", async () => {
        const sessionId = "test-session"
        for (let i = 0; i < 30; i++) {
            await incrementChatUsage(sessionId)
        }
        await expect(incrementChatUsage(sessionId)).rejects.toThrow()
    })

    it("resets window after 7 days", async () => {
        const sessionId = "test-session"
        // Use up all 30 requests
        for (let i = 0; i < 30; i++) {
            await incrementChatUsage(sessionId)
        }

        // Simulate time passing by updating the record's windowStartedAt
        const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000)
        mockRateLimitStore.set(sessionId, {
            sessionId,
            usedCount: 30,
            windowStartedAt: eightDaysAgo,
            updatedAt: eightDaysAgo,
        })

        // Should be able to send again
        await incrementChatUsage(sessionId)
        const remaining = await getChatRemaining(sessionId)
        expect(remaining).toBe(29)
    })

    it("returns 30 for new session", async () => {
        const sessionId = "new-session"
        const remaining = await getChatRemaining(sessionId)
        expect(remaining).toBe(30)
    })

    it("validates sessionId length", async () => {
        await expect(incrementChatUsage("short")).rejects.toThrow("Invalid sessionId")
        await expect(getChatRemaining("short")).rejects.toThrow("Invalid sessionId")
    })

    it("validates empty sessionId", async () => {
        await expect(incrementChatUsage("")).rejects.toThrow("Invalid sessionId")
        await expect(getChatRemaining("")).rejects.toThrow("Invalid sessionId")
    })

    it("tracks multiple sessions independently", async () => {
        const sessionA = "session-a-123"
        const sessionB = "session-b-456"

        await incrementChatUsage(sessionA)
        await incrementChatUsage(sessionA)
        await incrementChatUsage(sessionB)

        expect(await getChatRemaining(sessionA)).toBe(28)
        expect(await getChatRemaining(sessionB)).toBe(29)
    })

    it("gives 200 per window to an active Supporter", async () => {
        const sessionId = "supporter-session"
        expect(await getChatRemaining(sessionId, activeSupporter)).toBe(200)
        for (let i = 0; i < 200; i++) {
            await incrementChatUsage(sessionId, activeSupporter)
        }
        expect(await getChatRemaining(sessionId, activeSupporter)).toBe(0)
        await expect(incrementChatUsage(sessionId, activeSupporter)).rejects.toThrow()
    })

    it("gives 30 to a Supporter whose end date has passed even while the flag is true", async () => {
        const sessionId = "lapsed-supporter-session"
        expect(await getChatRemaining(sessionId, lapsedSupporter)).toBe(30)
        expect(isActiveSupporter(lapsedSupporter)).toBe(false)
    })

    it("gives a lifetime Supporter 200", async () => {
        const sessionId = "lifetime-supporter-session"
        expect(await getChatRemaining(sessionId, lifetimeSupporter)).toBe(200)
        expect(isActiveSupporter(lifetimeSupporter)).toBe(true)
    })

    it("gives 30 to everyone else, including signed-out sessions", async () => {
        const sessionId = "non-supporter-session"
        expect(await getChatRemaining(sessionId, nonSupporter)).toBe(30)
        expect(await getChatRemaining(sessionId)).toBe(30)
    })

    it("becoming a Supporter at 30 of 30 gives 170 left at once with the same window", async () => {
        const sessionId = "upgrade-session"
        const windowStartedAt = new Date(Date.now() - 60_000)
        mockRateLimitStore.set(sessionId, {
            sessionId,
            usedCount: 30,
            windowStartedAt,
            updatedAt: windowStartedAt,
        })

        expect(await getChatRemaining(sessionId, nonSupporter)).toBe(0)
        expect(await getChatRemaining(sessionId, activeSupporter)).toBe(170)

        await incrementChatUsage(sessionId, activeSupporter)
        expect(await getChatRemaining(sessionId, activeSupporter)).toBe(169)
        expect(mockRateLimitStore.get(sessionId)?.windowStartedAt).toEqual(windowStartedAt)
    })

    it("a person who has used 100 when support ends has 0 left, never negative, until the window resets", async () => {
        const sessionId = "downgrade-session"
        mockRateLimitStore.set(sessionId, {
            sessionId,
            usedCount: 100,
            windowStartedAt: new Date(Date.now() - 60_000),
            updatedAt: new Date(),
        })

        expect(await getChatRemaining(sessionId, nonSupporter)).toBe(0)
        expect(await checkChatLimit(sessionId, nonSupporter)).toEqual({
            canSend: false,
            remaining: 0,
        })
        expect(await getChatRemaining(sessionId, activeSupporter)).toBe(100)

        const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000)
        mockRateLimitStore.set(sessionId, {
            sessionId,
            usedCount: 100,
            windowStartedAt: eightDaysAgo,
            updatedAt: eightDaysAgo,
        })
        expect(await getChatRemaining(sessionId, nonSupporter)).toBe(30)
        expect(await getChatRemaining(sessionId, activeSupporter)).toBe(200)
    })
})