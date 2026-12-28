export type ScoutRank = "novice" | "scout" | "explorer" | "expert" | "vanguard" | "legend"

export const SCOUT_RANKS: Record<
    ScoutRank,
    { label: string; minPoints: number; nextRank: ScoutRank | null }
> = {
    novice: { label: "Novice", minPoints: 0, nextRank: "scout" },
    scout: { label: "Scout", minPoints: 10, nextRank: "explorer" },
    explorer: { label: "Explorer", minPoints: 30, nextRank: "expert" },
    expert: { label: "Expert", minPoints: 75, nextRank: "vanguard" },
    vanguard: { label: "Vanguard", minPoints: 150, nextRank: "legend" },
    legend: { label: "Legend", minPoints: 300, nextRank: null },
}

export function getProgressToNextRank(currentPoints: number, currentRank: ScoutRank) {
    const config = SCOUT_RANKS[currentRank]
    if (!config.nextRank)
        return { progress: 100, pointsNeeded: 0, nextRank: null, nextRankLabel: null }

    const nextConfig = SCOUT_RANKS[config.nextRank]
    const pointsInCurrentTier = currentPoints - config.minPoints
    const tierRange = nextConfig.minPoints - config.minPoints
    const progress = Math.min(100, Math.round((pointsInCurrentTier / tierRange) * 100))
    const pointsNeeded = nextConfig.minPoints - currentPoints

    return { progress, pointsNeeded, nextRank: config.nextRank, nextRankLabel: nextConfig.label }
}

function isScoutRank(value: unknown): value is ScoutRank {
    return typeof value === "string" && Object.hasOwn(SCOUT_RANKS, value)
}

/** The rank and points a profile shows for its stored stats. */
export function readRank(stats: { scout_rank?: unknown; activity_points?: number } | null) {
    const storedRank = stats?.scout_rank
    const rank: ScoutRank = isScoutRank(storedRank) ? storedRank : "novice"
    const points = stats?.activity_points ?? 0
    return { rank, points, ...getProgressToNextRank(points, rank) }
}
