/** The "Favorite Spots" of a profile: the most visited cafes, visited more than once. */
export function selectFavoriteSpots<T extends { visitCount?: number }>(visited: readonly T[]): T[] {
    return [...visited]
        .sort((a, b) => (b.visitCount ?? 0) - (a.visitCount ?? 0))
        .slice(0, 5)
        .filter((cafe) => (cafe.visitCount ?? 0) > 1)
}
