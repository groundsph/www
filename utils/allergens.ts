/**
 * Allergen vocabulary, shared by menu items, the cafe page and the profile's
 * dietary preferences.
 *
 * Tokens are what gets stored in `cafe_menu_items.allergens` and
 * `profiles.dietary_allergens`; labels are what any surface renders. The list
 * is the nine major allergens (US "Big 9" / EU 14 core) plus the vocabulary
 * stays closed so a typo cannot invent an allergen.
 */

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

export const ALLERGEN_LABELS: Record<Allergen, string> = {
    milk: "Milk",
    eggs: "Eggs",
    peanuts: "Peanuts",
    tree_nuts: "Tree Nuts",
    wheat_gluten: "Wheat / Gluten",
    soy: "Soy",
    fish: "Fish",
    shellfish: "Shellfish",
    sesame: "Sesame",
}

export function isAllergen(value: string): value is Allergen {
    return (ALLERGENS as readonly string[]).includes(value)
}

/** Known tokens only, deduped, in canonical order. Null/undefined → []. */
export function normalizeAllergens(
    values: readonly string[] | null | undefined
): Allergen[] {
    if (!values || values.length === 0) return []
    const present = new Set(values)
    return ALLERGENS.filter((allergen) => present.has(allergen))
}

/** Human labels for a set of tokens, in canonical order. */
export function allergenLabels(
    values: readonly string[] | null | undefined
): string[] {
    return normalizeAllergens(values).map(
        (allergen) => ALLERGEN_LABELS[allergen]
    )
}

/** True when the item carries any allergen the person tracks. */
export function hasUserAllergen(
    itemAllergens: readonly string[] | null | undefined,
    userAllergens: readonly string[] | null | undefined
): boolean {
    if (!itemAllergens || !userAllergens || userAllergens.length === 0) {
        return false
    }
    const tracked = new Set(normalizeAllergens(userAllergens))
    return normalizeAllergens(itemAllergens).some((allergen) =>
        tracked.has(allergen)
    )
}
