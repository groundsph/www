/**
 * The canonical city rule shared by the API and the System.
 *
 * A city stored two ways is one city: case, punctuation, diacritics and a
 * trailing "City" never create a second city. Matching is exact after
 * normalisation, never substring, so "Bago" and "Bagong" stay different
 * cities. Pure functions only: no database or framework dependency.
 */

const DIACRITIC_MARKS = /[\u0300-\u036f]/g
const NON_ALPHANUMERIC = /[^a-z0-9]+/g
const TRAILING_CITY = /\s+city$/

function normalizedTokens(value: string): string {
    return value
        .normalize("NFD")
        .replace(DIACRITIC_MARKS, "")
        .toLowerCase()
        .replace(NON_ALPHANUMERIC, " ")
        .trim()
}

function preferredSpelling(spellings: readonly string[]): string {
    const candidates = spellings
        .map((spelling) => spelling.trim())
        .filter((spelling) => spelling.length > 0)
    if (candidates.length === 0) return ""

    return candidates.reduce((best, candidate) => {
        if (candidate.length < best.length) return candidate
        if (candidate.length === best.length && candidate < best) return candidate
        return best
    })
}

/** Matching key for a province name: case, punctuation and diacritics ignored. */
export function normalizeProvinceName(value: string): string {
    return normalizedTokens(value)
}

/** Matching key for a city name: case, punctuation, diacritics and trailing "City" ignored. */
export function normalizeCityName(value: string): string {
    const normalized = normalizedTokens(value)
    const withoutTrailingCity = normalized.replace(TRAILING_CITY, "").trim()
    return withoutTrailingCity.length > 0 ? withoutTrailingCity : normalized
}

export function isSameProvince(a: string, b: string): boolean {
    const left = normalizeProvinceName(a)
    return left.length > 0 && left === normalizeProvinceName(b)
}

export function isSameCity(a: string, b: string): boolean {
    const left = normalizeCityName(a)
    return left.length > 0 && left === normalizeCityName(b)
}

/**
 * URL slug for one stored spelling. Keeps the System's existing
 * `slugifyLocation` behaviour so a single-spelling city URL does not change.
 */
export function toCitySlug(value: string): string {
    return value.trim().toLowerCase().replace(/\s+/g, "-")
}

/** Canonical display spelling from every stored spelling of one city. */
export function canonicalCityName(spellings: readonly string[]): string {
    return preferredSpelling(spellings)
}

/** Canonical slug from every stored spelling of one city. */
export function canonicalCitySlug(spellings: readonly string[]): string {
    return toCitySlug(canonicalCityName(spellings))
}

/** Stable identity for one (province, city) pair. */
export function canonicalCityPairKey(province: string, city: string): string {
    return `${normalizeProvinceName(province)}\u0000${normalizeCityName(city)}`
}

export interface CityPairInput {
    province: string
    city: string
}

export interface CanonicalCityGroup<T extends CityPairInput> {
    province: string
    city: string
    provinceSlug: string
    citySlug: string
    entries: T[]
}

/**
 * Collapse every row for one canonical (province, city) pair into one group,
 * keeping row order and choosing the shortest stored spelling for the pair.
 */
export function groupCanonicalCities<T extends CityPairInput>(
    rows: readonly T[],
): CanonicalCityGroup<T>[] {
    const groups = new Map<
        string,
        { provinceSpellings: string[]; citySpellings: string[]; entries: T[] }
    >()

    for (const row of rows) {
        const provinceKey = normalizeProvinceName(row.province)
        const cityKey = normalizeCityName(row.city)
        if (!provinceKey || !cityKey) continue
        const key = `${provinceKey}\u0000${cityKey}`
        let group = groups.get(key)
        if (!group) {
            group = { provinceSpellings: [], citySpellings: [], entries: [] }
            groups.set(key, group)
        }
        group.provinceSpellings.push(row.province)
        group.citySpellings.push(row.city)
        group.entries.push(row)
    }

    return Array.from(groups.values()).map((group) => {
        const province = preferredSpelling(group.provinceSpellings)
        const city = preferredSpelling(group.citySpellings)
        return {
            province,
            city,
            provinceSlug: toCitySlug(province),
            citySlug: toCitySlug(city),
            entries: group.entries,
        }
    })
}
