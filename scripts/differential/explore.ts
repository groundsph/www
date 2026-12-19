import type { DifferentialOperation } from "@/utils/differential"

interface LeaderboardInput {
    region: string | null
    limit: number
    yearMonth: string | null
}

function previousManilaMonth(now: Date = new Date()): string {
    const shifted = new Date(now.getTime() + 8 * 60 * 60 * 1000)
    const year = shifted.getUTCFullYear()
    const month = shifted.getUTCMonth() - 1
    const date = new Date(Date.UTC(year, month, 1))
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`
}

/**
 * The API's leaderboard implementation is duplicated (ADR 0004); this
 * operation drives the same month, region and limit through both the System's
 * server action and the API's explore module so a drift is reported.
 */
async function systemLeaderboard(input: unknown, databaseUrl: string) {
    process.env.DATABASE_URL = databaseUrl
    const { getCafeMonthlyLeaderboard } = await import(
        "@/app/api/actions/leaderboard"
    )
    const value = input as LeaderboardInput
    return getCafeMonthlyLeaderboard(value.region, value.limit, value.yearMonth)
}

async function apiLeaderboard(input: unknown, databaseUrl: string) {
    process.env.DATABASE_URL = databaseUrl
    const { getCafeMonthlyLeaderboard } = await import(
        "../../api/src/explore/leaderboard"
    )
    const value = input as LeaderboardInput
    return getCafeMonthlyLeaderboard(value.region, value.limit, value.yearMonth)
}

export const exploreOperations: DifferentialOperation[] = [
    {
        name: "explore:leaderboard",
        kind: "read",
        description:
            "Cafe monthly leaderboard for the current Manila month through the System and the API",
        input: {
            region: null,
            limit: 20,
            yearMonth: null,
        },
        system: async (input, ctx) =>
            systemLeaderboard(input, ctx.databaseUrl),
        api: async (input, ctx) => apiLeaderboard(input, ctx.databaseUrl),
    },
    {
        name: "explore:leaderboard-snapshot",
        kind: "read",
        description:
            "Cafe monthly leaderboard for the previous Manila month through the System and the API",
        input: () => ({
            region: null,
            limit: 20,
            yearMonth: previousManilaMonth(),
        }),
        system: async (input, ctx) =>
            systemLeaderboard(input, ctx.databaseUrl),
        api: async (input, ctx) => apiLeaderboard(input, ctx.databaseUrl),
    },
]
