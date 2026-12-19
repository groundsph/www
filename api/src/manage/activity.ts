export type ScoutRank = "novice" | "scout" | "explorer" | "expert" | "vanguard" | "legend"

export const ACTIVITY_POINTS = {
    CAFE_SUBMITTED: 10,
    REVIEW_WRITTEN: 5,
    EDIT_CONTRIBUTION: 3,
    CAFE_VISITED: 1,
} as const

export const RANK_THRESHOLDS: ReadonlyArray<{ rank: ScoutRank; minPoints: number }> = [
    { rank: "legend", minPoints: 300 },
    { rank: "vanguard", minPoints: 150 },
    { rank: "expert", minPoints: 75 },
    { rank: "explorer", minPoints: 30 },
    { rank: "scout", minPoints: 10 },
    { rank: "novice", minPoints: 0 },
]

export function calculateScoutRank(activityPoints: number): ScoutRank {
    for (const { rank, minPoints } of RANK_THRESHOLDS) {
        if (activityPoints >= minPoints) return rank
    }
    return "novice"
}

export function calculateActivityPoints(input: {
    totalScouted: number
    totalReviews: number
    totalEdits: number
    totalVisits: number
}): number {
    return (
        input.totalScouted * ACTIVITY_POINTS.CAFE_SUBMITTED +
        input.totalReviews * ACTIVITY_POINTS.REVIEW_WRITTEN +
        input.totalEdits * ACTIVITY_POINTS.EDIT_CONTRIBUTION +
        input.totalVisits * ACTIVITY_POINTS.CAFE_VISITED
    )
}

export function visitCountFromPassport(passport: unknown): number {
    if (!passport || typeof passport !== "object") return 0
    const record = passport as {
        visited_ids?: unknown
        visits?: unknown
    }
    const visitedIds = Array.isArray(record.visited_ids) ? record.visited_ids.length : 0
    const visits = Array.isArray(record.visits) ? record.visits.length : 0
    return Math.max(visitedIds, visits)
}
