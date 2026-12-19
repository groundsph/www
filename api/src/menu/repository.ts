import { db, eq } from "@/db"
import { cafes } from "@/db/schema/tables"

export const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface CafeRecord {
    id: string
    slug: string
    name: string
    ownerIds: string[]
    priceLevel: string
    isPublished: boolean | null
    isActive: boolean | null
    isTest: boolean
}

function mapCafe(row: {
    id: string
    slug: string
    name: string
    ownerIds: string[] | null
    priceLevel: string
    isPublished: boolean | null
    isActive: boolean | null
    isTest: boolean
}): CafeRecord {
    return {
        id: row.id,
        slug: row.slug,
        name: row.name,
        ownerIds: row.ownerIds ?? [],
        priceLevel: row.priceLevel,
        isPublished: row.isPublished,
        isActive: row.isActive,
        isTest: row.isTest,
    }
}

const cafeColumns = {
    id: cafes.id,
    slug: cafes.slug,
    name: cafes.name,
    ownerIds: cafes.ownerIds,
    priceLevel: cafes.priceLevel,
    isPublished: cafes.isPublished,
    isActive: cafes.isActive,
    isTest: cafes.isTest,
}

export async function getCafeById(cafeId: string): Promise<CafeRecord | null> {
    if (!UUID_RE.test(cafeId)) return null
    const [row] = await db
        .select(cafeColumns)
        .from(cafes)
        .where(eq(cafes.id, cafeId))
        .limit(1)
    return row ? mapCafe(row) : null
}

export async function getCafeBySlug(slug: string): Promise<CafeRecord | null> {
    const [row] = await db
        .select(cafeColumns)
        .from(cafes)
        .where(eq(cafes.slug, slug))
        .limit(1)
    return row ? mapCafe(row) : null
}

export async function getCafeByIdOrSlug(input: {
    cafeId?: string | null
    cafeSlug?: string | null
}): Promise<CafeRecord | null> {
    if (input.cafeId) return getCafeById(input.cafeId)
    if (input.cafeSlug) return getCafeBySlug(input.cafeSlug)
    return null
}
