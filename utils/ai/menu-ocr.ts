import { z } from "zod"
import { normalizeBaseUrl } from "./openai-compatible"

const priceSchema = z.union([
    z.number().nonnegative(),
    z.string().transform((val, ctx) => {
        const num = Number(val)
        if (isNaN(num) || num < 0) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: "Price must be a non-negative number",
            })
            return z.NEVER
        }
        return num
    }),
])

const ocrSizeOptionSchema = z.object({
    label: z.string().trim().min(1),
    price: priceSchema,
})

export interface OcrSizeOption {
    label: string
    price: number
}

/**
 * Keep only well-formed size options. A bad entry is dropped instead of
 * failing the whole item — one malformed variant must not lose a menu row.
 */
export function normalizeSizeOptions(raw: unknown): OcrSizeOption[] {
    if (!Array.isArray(raw)) return []
    const options: OcrSizeOption[] = []
    for (const entry of raw) {
        const parsed = ocrSizeOptionSchema.safeParse(entry)
        if (parsed.success) {
            options.push({ label: parsed.data.label, price: parsed.data.price })
        }
    }
    return options
}

const ocrMenuItemSchema = z.object({
    name: z.string().min(1),
    category: z.string(),
    price: priceSchema,
    description: z.string().optional(),
    is_food: z.boolean().optional(),
    is_hot: z.boolean().optional(),
    is_cold: z.boolean().optional(),
    is_vegan: z.boolean().optional(),
    is_vegetarian: z.boolean().optional(),
    size_options: z.array(z.unknown()).optional(),
    calories: z.union([z.number().nonnegative(), z.string().transform((val, ctx) => {
        const num = Number(val)
        if (isNaN(num) || num < 0) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Calories must be a non-negative number" })
            return z.NEVER
        }
        return num
    })]).optional(),
})

export type OcrMenuItem = Omit<z.infer<typeof ocrMenuItemSchema>, "size_options"> & {
    size_options?: OcrSizeOption[]
}

function getConfig() {
    const baseUrl = process.env.OPENAI_COMPATIBLE_BASE_URL ?? ""
    const apiKey = process.env.OPENAI_COMPATIBLE_API_KEY ?? ""
    return { baseUrl, apiKey }
}

function extractJsonFromMarkdown(text: string): string {
    const jsonBlockMatch = text.match(/```json\s*([\s\S]*?)\s*```/)
    if (jsonBlockMatch) {
        return jsonBlockMatch[1].trim()
    }
    const codeBlockMatch = text.match(/```\s*([\s\S]*?)\s*```/)
    if (codeBlockMatch) {
        return codeBlockMatch[1].trim()
    }
    return text.trim()
}

export function parseOcrMenuItems(raw: string): OcrMenuItem[] {
    try {
        const cleaned = extractJsonFromMarkdown(raw)
        const parsed = JSON.parse(cleaned)
        if (!Array.isArray(parsed)) {
            return []
        }
        const validItems: OcrMenuItem[] = []
        for (const item of parsed) {
            try {
                const validated = ocrMenuItemSchema.parse(item)
                const { size_options: rawSizes, ...rest } = validated
                const sizeOptions = normalizeSizeOptions(rawSizes)
                validItems.push({
                    ...rest,
                    ...(sizeOptions.length > 0 && { size_options: sizeOptions }),
                })
            } catch {
                // Skip invalid items
            }
        }
        return validItems
    } catch {
        return []
    }
}

export const MENU_EXTRACTION_SYSTEM_PROMPT =
    `You are a menu item extractor. Given an image of a cafe/restaurant menu, extract ALL menu items.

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

const ALLOWED_IMAGE_MIMES = ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif"] as const

/**
 * The data URL handed to the model must describe the actual bytes. The client
 * compresses every image first, so its blob type is authoritative; anything
 * unrecognised falls back to jpeg for compatibility.
 */
export function resolveImageMime(mimeType?: string): string {
    if (mimeType && (ALLOWED_IMAGE_MIMES as readonly string[]).includes(mimeType)) {
        return mimeType
    }
    return "image/jpeg"
}

export async function extractMenuItemsFromImage(
    imageBase64: string
): Promise<{ items: OcrMenuItem[]; rawResponse: string }> {
    const { baseUrl, apiKey } = getConfig()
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
                {
                    role: "system",
                    content: MENU_EXTRACTION_SYSTEM_PROMPT,
                },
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
        throw new Error(`Failed to extract menu items: ${response.status} ${response.statusText}`)
    }

    const data = (await response.json()) as {
        choices?: { message?: { content?: string } }[]
    }

    const rawResponse = data.choices?.[0]?.message?.content ?? ""
    const items = parseOcrMenuItems(rawResponse)

    return { items, rawResponse }
}
