/**
 * Order for the cafe page's menu quick display: the owner's showcased item
 * first, then specialty-category items, then signatures, preserving the
 * original order for ties.
 */
export interface PreviewMenuItem {
    category: string
    is_signature?: boolean | null
    is_showcased?: boolean | null
}

function rank(item: PreviewMenuItem): number {
    if (item.is_showcased) return 0
    if (item.category.toLowerCase().includes("special")) return 1
    if (item.is_signature) return 2
    return 3
}

export function sortMenuPreviewItems<T extends PreviewMenuItem>(
    items: readonly T[]
): T[] {
    return items
        .map((item, index) => ({ item, index, rank: rank(item) }))
        .sort((a, b) => a.rank - b.rank || a.index - b.index)
        .map(({ item }) => item)
}
