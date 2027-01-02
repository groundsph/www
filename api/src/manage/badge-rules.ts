// Badge earning rules duplicated in the API rather than imported from the
// System (ADR 0004). Kept pure so the backfill query can batch its inputs.

export const BADGE_NAME = {
    SCOUT: "Scout",
    EXPLORER: "Explorer",
    PATHFINDER: "Pathfinder",
    CONNOISSEUR: "Connoisseur",
    ISLAND_HOPPER: "Island Hopper",
    KAPE_NG_PAMBANSA: "Kape-ng Pambansa",
    EYE_SPY: "Eye Spy",
    IOS_TESTER: "iOS Tester",
    GROUNDS_SUPPORTER: "GroundsPH Supporter",
    REGULAR: "Regular",
    LOYAL_CUSTOMER: "Loyal Customer",
} as const

export type BadgeName = (typeof BADGE_NAME)[keyof typeof BADGE_NAME]

const SCOUT_THRESHOLDS = [
    { count: 5, badge: BADGE_NAME.SCOUT },
    { count: 10, badge: BADGE_NAME.EXPLORER },
    { count: 20, badge: BADGE_NAME.PATHFINDER },
] as const

const VISIT_THRESHOLDS = [
    { count: 5, badge: BADGE_NAME.REGULAR },
    { count: 10, badge: BADGE_NAME.LOYAL_CUSTOMER },
] as const

const CONNOISSEUR_THRESHOLD = 5

const ISLAND_GROUP_THRESHOLDS = [
    { groups: 2, badge: BADGE_NAME.ISLAND_HOPPER },
    { groups: 3, badge: BADGE_NAME.KAPE_NG_PAMBANSA },
] as const

export type IslandGroup = "luzon" | "visayas" | "mindanao"

const REGION_GROUPS: Record<string, IslandGroup> = {
    ncr: "luzon",
    "national capital region": "luzon",
    "metro manila": "luzon",
    "region i": "luzon",
    ilocos: "luzon",
    "ilocos region": "luzon",
    "region ii": "luzon",
    "cagayan valley": "luzon",
    "region iii": "luzon",
    "central luzon": "luzon",
    "region iv-a": "luzon",
    calabarzon: "luzon",
    "southern tagalog": "luzon",
    "region iv-b": "luzon",
    mimaropa: "luzon",
    "southwestern tagalog": "luzon",
    "region v": "luzon",
    bicol: "luzon",
    "bicol region": "luzon",
    car: "luzon",
    cordillera: "luzon",
    "cordillera administrative region": "luzon",
    "region vi": "visayas",
    "western visayas": "visayas",
    "region vii": "visayas",
    "central visayas": "visayas",
    "region viii": "visayas",
    "eastern visayas": "visayas",
    "region ix": "mindanao",
    "zamboanga peninsula": "mindanao",
    "region x": "mindanao",
    "northern mindanao": "mindanao",
    "region xi": "mindanao",
    "davao region": "mindanao",
    davao: "mindanao",
    "region xii": "mindanao",
    soccsksargen: "mindanao",
    "region xiii": "mindanao",
    caraga: "mindanao",
    barmm: "mindanao",
    bangsamoro: "mindanao",
    "bangsamoro autonomous region in muslim mindanao": "mindanao",
    arm: "mindanao",
}

const REGION_ORDINALS = [
    "XIII",
    "XII",
    "XI",
    "VIII",
    "VII",
    "VI",
    "IX",
    "IV-A",
    "IV-B",
    "III",
    "II",
    "X",
    "V",
    "I",
] as const

const SHORT_CODES = ["NCR", "CAR", "BARMM"] as const

function normalize(value: string): string {
    return value.trim().toLowerCase().replace(/\s+/g, " ")
}

export function islandGroupForRegion(region: string | null | undefined): IslandGroup | null {
    if (!region) return null
    const raw = region.trim()
    if (!raw) return null

    const direct = REGION_GROUPS[normalize(raw)]
    if (direct) return direct

    const upper = raw.toUpperCase()
    for (const ordinal of REGION_ORDINALS) {
        if (new RegExp(`\\bREGION\\s+${ordinal.replace("-", "\\-")}\\b`).test(upper)) {
            return REGION_GROUPS[`region ${ordinal.toLowerCase()}`] ?? null
        }
    }
    for (const code of SHORT_CODES) {
        if (new RegExp(`\\b${code}\\b`).test(upper)) {
            return REGION_GROUPS[code.toLowerCase()] ?? null
        }
    }
    return null
}

export function islandGroupsForRegions(
    regions: Iterable<string | null | undefined>,
): Set<IslandGroup> {
    const groups = new Set<IslandGroup>()
    for (const region of regions) {
        const group = islandGroupForRegion(region)
        if (group) groups.add(group)
    }
    return groups
}

export interface BadgeEligibilityInput {
    scoutCount: number
    reviewCount: number
    isSupporter: boolean
    maxVisitsAtOneCafe: number
    visitedRegions: Iterable<string | null | undefined>
}

/** Badge names the person has earned, in the same families the System backfills. */
export function earnedBadgeNames(input: BadgeEligibilityInput): BadgeName[] {
    const names: BadgeName[] = []

    for (const threshold of SCOUT_THRESHOLDS) {
        if (input.scoutCount >= threshold.count) names.push(threshold.badge)
    }
    if (input.reviewCount >= CONNOISSEUR_THRESHOLD) {
        names.push(BADGE_NAME.CONNOISSEUR)
    }
    if (input.isSupporter) names.push(BADGE_NAME.GROUNDS_SUPPORTER)
    for (const threshold of VISIT_THRESHOLDS) {
        if (input.maxVisitsAtOneCafe >= threshold.count) names.push(threshold.badge)
    }
    const groups = islandGroupsForRegions(input.visitedRegions)
    for (const threshold of ISLAND_GROUP_THRESHOLDS) {
        if (groups.size >= threshold.groups) names.push(threshold.badge)
    }

    return names
}
