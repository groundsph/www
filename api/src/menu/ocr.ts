import { normalizeSizeOptions, parseSizeOptionsFromDescription, type SizeOption } from "./size-options"

export interface ExtractedMenuItem {
    name: string
    category: string
    price: number
    description?: string
    is_food?: boolean
    is_hot?: boolean
    is_cold?: boolean
    is_vegan?: boolean
    is_vegetarian?: boolean
    calories?: number
    allergens?: string[]
    size_options: SizeOption[]
}

function normalizeBaseUrl(baseUrl: string): string {
    return baseUrl.replace(/\/+$/, "").replace(/\/v1$/i, "")
}

function extractJsonFromMarkdown(text: string): string {
    const jsonBlockMatch = text.match(/```json\s*([\s\S]*?)\s*```/)
    if (jsonBlockMatch) return jsonBlockMatch[1].trim()
    const codeBlockMatch = text.match(/```\s*([\s\S]*?)\s*```/)
    if (codeBlockMatch) return codeBlockMatch[1].trim()
    return text.trim()
}

function coercePrice(raw: unknown): number | null {
    if (typeof raw === "number") {
        return Number.isFinite(raw) && raw >= 0 ? raw : null
    }
    if (typeof raw === "string") {
        const cleaned = raw.replace(/[₱,\s]/g, "").replace(/^php/i, "").replace(/^p/i, "")
        if (!cleaned) return null
        const value = Number(cleaned)
        return Number.isFinite(value) && value >= 0 ? value : null
    }
    return null
}

function readBoolean(record: Record<string, unknown>, snake: string, camel: string): boolean | undefined {
    const value = record[snake] ?? record[camel]
    return typeof value === "boolean" ? value : undefined
}

export function normalizeExtractedMenuItem(raw: unknown): ExtractedMenuItem | null {
    if (!raw || typeof raw !== "object") return null
    const record = raw as Record<string, unknown>

    const name = typeof record.name === "string" ? record.name.trim() : ""
    if (!name) return null
    const price = coercePrice(record.price)
    if (price === null) return null
    const category =
        typeof record.category === "string" && record.category.trim().length > 0
            ? record.category.trim()
            : "Other"

    let description =
        typeof record.description === "string" && record.description.trim().length > 0
            ? record.description.trim()
            : undefined
    let sizeOptions = normalizeSizeOptions(record.size_options ?? record.sizeOptions)

    if (description) {
        const parsed = parseSizeOptionsFromDescription(description, price)
        if (parsed) {
            if (sizeOptions.length === 0) sizeOptions = parsed.sizeOptions
            description = parsed.description ?? undefined
        }
    }

    const item: ExtractedMenuItem = {
        name,
        category,
        price,
        size_options: sizeOptions,
    }
    if (description !== undefined) item.description = description

    const isFood = readBoolean(record, "is_food", "isFood")
    const isHot = readBoolean(record, "is_hot", "isHot")
    const isCold = readBoolean(record, "is_cold", "isCold")
    const isVegan = readBoolean(record, "is_vegan", "isVegan")
    const isVegetarian = readBoolean(record, "is_vegetarian", "isVegetarian")
    if (isFood !== undefined) item.is_food = isFood
    if (isHot !== undefined) item.is_hot = isHot
    if (isCold !== undefined) item.is_cold = isCold
    if (isVegan !== undefined) item.is_vegan = isVegan
    if (isVegetarian !== undefined) item.is_vegetarian = isVegetarian

    const rawCalories = record.calories
    const calories =
        typeof rawCalories === "number"
            ? rawCalories
            : typeof rawCalories === "string" && rawCalories.trim() !== ""
              ? Number(rawCalories)
              : Number.NaN
    if (Number.isFinite(calories) && calories >= 0) item.calories = calories

    if (Array.isArray(record.allergens)) {
        item.allergens = record.allergens.filter((value): value is string => typeof value === "string")
    }

    return item
}

export function normalizeExtractedItems(items: unknown[]): ExtractedMenuItem[] {
    const normalized: ExtractedMenuItem[] = []
    for (const raw of items) {
        const item = normalizeExtractedMenuItem(raw)
        if (item) normalized.push(item)
    }
    return normalized
}

export function parseOcrMenuItems(raw: string): ExtractedMenuItem[] {
    try {
        const parsed = JSON.parse(extractJsonFromMarkdown(raw))
        if (!Array.isArray(parsed)) return []
        return normalizeExtractedItems(parsed)
    } catch {
        return []
    }
}

export const MENU_EXTRACTION_SYSTEM_PROMPT = `You are a menu item extractor. Given an image of a cafe/restaurant menu, extract ALL menu items.

AVAILABLE CATEGORIES (use EXACTLY one of these):
Coffee, Espresso Drinks, Cold Brew, Non-Coffee, Tea, Milk Drinks, Frappes, Smoothies, Specialty Drinks, Refreshers, Food, Rice Meals, Sandwiches, Pasta, Breakfast, Snacks, Pastries, Desserts, Cakes, Add-ons, Other

For each item, respond with:
- name: The item name exactly as written
- category: MUST be one of the AVAILABLE CATEGORIES above (pick the closest match)
- description: Brief description if visible (optional). Only the item's ingredients, flavour or story — do NOT write size names or per-size prices in description.
- size_options: when the menu shows sizes and/or separate hot/iced prices, list every variant with its TOTAL price as {"label":"Hot 12oz","price":190}, {"label":"Iced 16oz","price":200}. Use the size as written (12oz, 16oz, 22oz, small, large...) and prefix Hot/Iced when those are priced separately. Omit when the item has a single price with no sizes.
- price: the numeric base price (for multi-size items, the first variant's price) (no currency symbol)
- is_food: true if it's food, false if drink
- is_hot: true if hot variant exists
- is_cold: true if cold variant exists
- is_vegan: true if the item or menu indicates it's vegan (optional)
- is_vegetarian: true if the item or menu indicates it's vegetarian (optional)
- calories: Numeric calorie count if visible on the menu (optional)

Respond with a JSON array of objects. If no menu items are found, return an empty array.`

export type ExtractMenuItems = (
    imageBase64: string,
) => Promise<{ items: unknown[] }>

export async function extractMenuItemsFromImage(
    imageBase64: string,
): Promise<{ items: ExtractedMenuItem[]; rawResponse: string }> {
    const baseUrl = process.env.OPENAI_COMPATIBLE_BASE_URL ?? ""
    const apiKey = process.env.OPENAI_COMPATIBLE_API_KEY ?? ""
    const model = process.env.OPENAI_COMPATIBLE_OCR_MODEL ?? "gpt-4o"

    if (!baseUrl || !apiKey) {
        throw new Error("Missing OPENAI_COMPATIBLE_BASE_URL or OPENAI_COMPATIBLE_API_KEY")
    }

    const normalizedUrl = normalizeBaseUrl(baseUrl)
    const response = await fetch(`${normalizedUrl}/v1/chat/completions`, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify({
            model,
            messages: [
                { role: "system", content: MENU_EXTRACTION_SYSTEM_PROMPT },
                {
                    role: "user",
                    content: [
                        {
                            type: "image_url",
                            image_url: {
                                url: `data:image/jpeg;base64,${imageBase64}`,
                                detail: "low",
                            },
                        },
                    ],
                },
            ],
            max_tokens: 4096,
            temperature: 0.3,
        }),
        signal: AbortSignal.timeout(180000),
    })

    if (!response.ok) {
        throw new Error(
            `Failed to extract menu items: ${response.status} ${response.statusText}`,
        )
    }

    const data = (await response.json()) as {
        choices?: { message?: { content?: string } }[]
    }
    const rawResponse = data.choices?.[0]?.message?.content ?? ""
    return { items: parseOcrMenuItems(rawResponse), rawResponse }
}
