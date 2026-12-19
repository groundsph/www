import { and, asc, db, eq, ilike } from "@/db"
import { cafeMenuItems, cafes } from "@/db/schema/tables"

export interface ComparableMenuItemView {
    id: string
    cafe_id: string
    cafe_name: string
    cafe_slug: string
    cafeId: string
    cafeName: string
    cafeSlug: string
    cafe: { id: string; name: string; slug: string }
    name: string
    category: string
    price: number
    description: string | null
    is_available: boolean
    is_food: boolean
    is_hot: boolean
    is_cold: boolean
    calories: number | null
    is_vegan: boolean
    is_vegetarian: boolean
    size_options: Array<{ label: string; price: number }> | null
    allergens: string[] | null
    image_url: string | null
}

export interface MenuComparisonResult {
    items: ComparableMenuItemView[]
    data: ComparableMenuItemView[]
    count: number
    price_range: { min: number; max: number } | null
    avg_price: number | null
}

function shouldShowTestCafes(): boolean {
    return process.env.NODE_ENV === "development"
}

export async function searchMenuItemsForComparison(
    query: string,
    limit = 10,
): Promise<MenuComparisonResult> {
    const trimmed = query.trim()
    if (trimmed.length < 2) {
        return {
            items: [],
            data: [],
            count: 0,
            price_range: null,
            avg_price: null,
        }
    }

    const safeLimit = Number.isFinite(limit)
        ? Math.min(Math.max(Math.floor(limit), 1), 50)
        : 10

    const conditions = [
        ilike(cafeMenuItems.name, `%${trimmed}%`),
        eq(cafeMenuItems.isAvailable, true),
        eq(cafes.isPublished, true),
        eq(cafes.isActive, true),
    ]
    if (!shouldShowTestCafes()) {
        conditions.push(eq(cafes.isTest, false))
    }

    const rows = await db
        .select({
            id: cafeMenuItems.id,
            cafeId: cafeMenuItems.cafeId,
            cafeName: cafes.name,
            cafeSlug: cafes.slug,
            name: cafeMenuItems.name,
            category: cafeMenuItems.category,
            price: cafeMenuItems.price,
            description: cafeMenuItems.description,
            isAvailable: cafeMenuItems.isAvailable,
            isFood: cafeMenuItems.isFood,
            isHot: cafeMenuItems.isHot,
            isCold: cafeMenuItems.isCold,
            calories: cafeMenuItems.calories,
            isVegan: cafeMenuItems.isVegan,
            isVegetarian: cafeMenuItems.isVegetarian,
            sizeOptions: cafeMenuItems.sizeOptions,
            allergens: cafeMenuItems.allergens,
            imageUrl: cafeMenuItems.imageUrl,
        })
        .from(cafeMenuItems)
        .innerJoin(cafes, eq(cafeMenuItems.cafeId, cafes.id))
        .where(and(...conditions))
        .orderBy(asc(cafeMenuItems.price), asc(cafeMenuItems.id))
        .limit(safeLimit)

    const items: ComparableMenuItemView[] = rows.map((row) => ({
        id: row.id,
        cafe_id: row.cafeId,
        cafe_name: row.cafeName,
        cafe_slug: row.cafeSlug,
        cafeId: row.cafeId,
        cafeName: row.cafeName,
        cafeSlug: row.cafeSlug,
        cafe: { id: row.cafeId, name: row.cafeName, slug: row.cafeSlug },
        name: row.name,
        category: row.category,
        price: Number(row.price),
        description: row.description ?? null,
        is_available: row.isAvailable ?? true,
        is_food: row.isFood ?? false,
        is_hot: row.isHot ?? false,
        is_cold: row.isCold ?? false,
        calories: row.calories ?? null,
        is_vegan: row.isVegan ?? false,
        is_vegetarian: row.isVegetarian ?? false,
        size_options: row.sizeOptions ?? null,
        allergens: row.allergens ?? null,
        image_url: row.imageUrl ?? null,
    }))

    if (items.length === 0) {
        return {
            items,
            data: items,
            count: 0,
            price_range: null,
            avg_price: null,
        }
    }

    const prices = items.map((item) => item.price)
    const min = Math.min(...prices)
    const max = Math.max(...prices)
    const avg = prices.reduce((sum, price) => sum + price, 0) / prices.length

    return {
        items,
        data: items,
        count: items.length,
        price_range: { min, max },
        avg_price: Math.round(avg),
    }
}
