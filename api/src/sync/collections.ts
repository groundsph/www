export interface CollectionItem {
    cafeId: string
    note?: string
}

export type CollectionOp =
    | {
          op: "add"
          cafe_id: string
          position?: number
          note?: string
      }
    | {
          op: "remove"
          cafe_id: string
      }
    | {
          op: "move"
          cafe_id: string
          position: number
      }

function clampPosition(position: number, length: number): number {
    if (!Number.isFinite(position)) return length
    return Math.max(0, Math.min(length, Math.trunc(position)))
}

export function normalizeCollectionItems(raw: unknown): CollectionItem[] {
    if (!Array.isArray(raw)) return []
    const items: CollectionItem[] = []
    for (const entry of raw) {
        if (!entry || typeof entry !== "object") continue
        const record = entry as Record<string, unknown>
        const cafeId =
            typeof record.cafeId === "string"
                ? record.cafeId
                : typeof record.cafe_id === "string"
                  ? record.cafe_id
                  : null
        if (!cafeId) continue
        const item: CollectionItem = { cafeId }
        if (typeof record.note === "string") item.note = record.note
        items.push(item)
    }
    return items
}

/**
 * Apply collection operations to the member list. Operations are member-based
 * rather than whole-document replacement so an offline queue cannot erase
 * cafes another device added. Duplicate adds are idempotent.
 */
export function applyCollectionOps(
    current: CollectionItem[],
    ops: CollectionOp[],
): CollectionItem[] {
    const items = current.map((item) => ({ ...item }))
    for (const op of ops) {
        if (op.op === "add") {
            const existing = items.findIndex((item) => item.cafeId === op.cafe_id)
            if (existing >= 0) {
                if (op.note !== undefined) {
                    items[existing] = { ...items[existing], note: op.note }
                }
                if (op.position !== undefined) {
                    const [item] = items.splice(existing, 1)
                    items.splice(clampPosition(op.position, items.length), 0, item)
                }
                continue
            }
            const item: CollectionItem = { cafeId: op.cafe_id }
            if (op.note !== undefined) item.note = op.note
            items.splice(clampPosition(op.position ?? items.length, items.length), 0, item)
            continue
        }
        if (op.op === "remove") {
            const index = items.findIndex((item) => item.cafeId === op.cafe_id)
            if (index >= 0) items.splice(index, 1)
            continue
        }
        if (op.op === "move") {
            const index = items.findIndex((item) => item.cafeId === op.cafe_id)
            if (index >= 0) {
                const [item] = items.splice(index, 1)
                items.splice(clampPosition(op.position, items.length), 0, item)
            }
        }
    }
    return items
}
