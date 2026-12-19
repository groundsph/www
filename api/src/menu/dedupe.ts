export function normalizeName(name: string): string {
    return name.toLowerCase().replace(/\s+/g, " ").trim()
}

function levenshteinDistance(a: string, b: string): number {
    const matrix: number[][] = []
    for (let i = 0; i <= b.length; i += 1) matrix[i] = [i]
    for (let j = 0; j <= a.length; j += 1) matrix[0][j] = j

    for (let i = 1; i <= b.length; i += 1) {
        for (let j = 1; j <= a.length; j += 1) {
            if (b.charAt(i - 1) === a.charAt(j - 1)) {
                matrix[i][j] = matrix[i - 1][j - 1]
            } else {
                matrix[i][j] = Math.min(
                    matrix[i - 1][j - 1] + 1,
                    matrix[i][j - 1] + 1,
                    matrix[i - 1][j] + 1,
                )
            }
        }
    }

    return matrix[b.length][a.length]
}

export function isSimilarName(a: string, b: string): boolean {
    const normalizedA = normalizeName(a)
    const normalizedB = normalizeName(b)

    if (normalizedA === normalizedB) return true
    if (normalizedA.includes(normalizedB) || normalizedB.includes(normalizedA)) {
        return true
    }
    if (normalizedA.length <= 5 && normalizedB.length <= 5) return false

    const maxLength = Math.max(normalizedA.length, normalizedB.length)
    const distance = levenshteinDistance(normalizedA, normalizedB)
    return distance <= maxLength * 0.2
}

export function deduplicateMenuItems<T extends { name: string }>(
    newItems: T[],
    existingItems: Array<{ name: string }>,
): T[] {
    const existingNames = existingItems.map((item) => normalizeName(item.name))
    return newItems.filter(
        (item) => !existingNames.some((existing) => isSimilarName(item.name, existing)),
    )
}
