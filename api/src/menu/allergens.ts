export const ALLERGENS = [
    "milk",
    "eggs",
    "peanuts",
    "tree_nuts",
    "wheat_gluten",
    "soy",
    "fish",
    "shellfish",
    "sesame",
] as const

export type Allergen = (typeof ALLERGENS)[number]

export function normalizeAllergens(
    values: readonly string[] | null | undefined,
): Allergen[] {
    if (!values || values.length === 0) return []
    const present = new Set(values)
    return ALLERGENS.filter((allergen) => present.has(allergen))
}

export function isAllergen(value: string): value is Allergen {
    return (ALLERGENS as readonly string[]).includes(value)
}
