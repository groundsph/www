/**
 * Beginner-friendly drink suggestions for people new to coffee.
 *
 * Kept as a pure function so the café/menu surfaces render the same picks and
 * the reasoning is testable. It is deliberately conservative: only drinks a
 * first-timer is likely to enjoy (milk-based espresso drinks, non-coffee
 * chocolate/milk drinks, milk teas) are candidates, and it refuses to suggest
 * anything when the menu carries no clear signal.
 */

export interface BeginnerMenuCandidate {
    id: string
    name: string
    price: number
    category?: string | null
    isFood?: boolean | null
    isAvailable?: boolean | null
    isSignature?: boolean | null
}

export interface BeginnerPick<T extends BeginnerMenuCandidate = BeginnerMenuCandidate> {
    item: T
    reason: string
}

const BEGINNER_WORDS = [
    "latte",
    "cappuccino",
    "mocha",
    "macchiato",
    "flat white",
    "hot chocolate",
    "chocolate",
    "milk tea",
    "matcha latte",
    "chai",
]

const MILD_CATEGORIES = new Set(["Non-Coffee", "Tea"])
const AVOID_WORDS = [
    "espresso",
    "americano",
    "long black",
    "cold brew",
    "pour over",
    "v60",
    "chemex",
    "aeropress",
    "french press",
    "siphon",
    "filter",
]

function scoreCandidate(item: BeginnerMenuCandidate): number {
    const name = item.name.toLowerCase()
    const category = item.category ?? ""

    if (AVOID_WORDS.some((word) => name === word || name.startsWith(`${word} `))) {
        return 0
    }

    let score = 0
    if (BEGINNER_WORDS.some((word) => name.includes(word))) score += 4
    if (category === "Espresso Drinks") score += 3
    if (category === "Milk Drinks") score += 2
    if (MILD_CATEGORIES.has(category)) score += 2
    if (item.isSignature) score += 1

    return score
}

function reasonFor(item: BeginnerMenuCandidate): string {
    const category = item.category ?? ""
    if (category === "Non-Coffee") {
        return "No coffee bite — an easy first try"
    }
    if (category === "Milk Drinks" || category === "Espresso Drinks") {
        return "Milk-based and mild — an easy first cup"
    }
    if (category === "Tea") {
        return "Tea-based and gentle — a soft start"
    }
    return "Mild and approachable — a good place to start"
}

/**
 * Up to `limit` beginner-friendly drinks, strongest signal first. Returns []
 * when nothing on the menu matches — the surface hides itself rather than
 * guessing.
 */
export function suggestBeginnerDrinks<T extends BeginnerMenuCandidate>(
    items: readonly T[],
    limit: number = 3
): BeginnerPick<T>[] {
    return items
        .map((item) => ({ item, score: scoreCandidate(item) }))
        .filter(
            ({ item, score }) =>
                score > 0 && !item.isFood && item.isAvailable !== false
        )
        .sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score
            return a.item.name.localeCompare(b.item.name)
        })
        .slice(0, limit)
        .map(({ item }) => ({ item, reason: reasonFor(item) }))
}
