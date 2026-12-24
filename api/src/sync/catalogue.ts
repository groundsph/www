import { createHash } from "node:crypto"

/**
 * Schema version of the offline catalogue snapshot. A client refuses a pack
 * whose schema version it does not understand; additive fields within a schema
 * are ignored, a changed meaning is a new schema version.
 */
export const CATALOGUE_SCHEMA_VERSION = 1

/**
 * Declared ceiling for the full compact catalogue index. At 116 cafes the
 * compact row shape stays under the 20 KB uncompressed budget the iOS
 * requirements set for the full snapshot.
 */
export const CATALOGUE_SNAPSHOT_MAX_BYTES = 20 * 1024

export const CATALOGUE_MANIFEST_PATH = "/v1/platform/sync/cafes/manifest"

const PRICE_LEVELS: Record<string, number> = {
    budget: 0,
    mid: 1,
    premium: 2,
    luxury: 3,
}

/**
 * Bit positions for the compact amenity mask (`am`). Each bit mirrors a live
 * boolean column on `cafes`; unset bits mean the amenity is absent or
 * unknown. Additive for schema v1 because older clients ignore unknown bits.
 */
export const CAFE_AMENITY_BITS = {
    wifi: 1 << 0,
    sockets: 1 << 1,
    aircon: 1 << 2,
    petFriendly: 1 << 3,
    workFriendly: 1 << 4,
    servesFood: 1 << 5,
    outdoor: 1 << 6,
    parking: 1 << 7,
    halal: 1 << 8,
    decaf: 1 << 9,
    nonDairy: 1 << 10,
    smoking: 1 << 11,
} as const

export type CafeAmenityKey = keyof typeof CAFE_AMENITY_BITS
export type CafeAmenities = Partial<Record<CafeAmenityKey, boolean | null>>

export interface CatalogueCafeRow {
    id: string
    syncId: number
    slug: string
    name: string
    lat: number | null
    lng: number | null
    city: string
    province: string
    /** Region name, or null/undefined when unknown. */
    region?: string | null
    priceLevel: string
    isChain: boolean
    thumbnail: string | null
    rating: number | null
    reviewCount: number
    updatedAt: Date
    /** Server hidden-gem flag; null/undefined when unknown. */
    isHiddenGem?: boolean | null
    /** Live amenity booleans; null/undefined values encode as absent bits. */
    amenities?: CafeAmenities
}

/**
 * Compact catalogue row. Keys are short and numeric surrogate ids replace
 * 36-character UUIDs; optional/default values are omitted so the whole
 * catalogue fits the declared byte budget.
 */
export interface CompactCafe {
    /** Stable integer surrogate id (`cafes.sync_id`). */
    i: number
    /** Slug. */
    s: string
    /** Name. */
    n: string
    /** Latitude (4 decimal places). */
    la?: number
    /** Longitude (4 decimal places). */
    ln?: number
    /** Index into the snapshot's `cities` dictionary. */
    c: number
    /** Index into the snapshot's `provinces` dictionary. */
    p: number
    /** Price level: 0 budget, 1 mid, 2 premium, 3 luxury. */
    pl: number
    /** Chain flag, present only when true. */
    ch?: 1
    /** Thumbnail content hash (first 8 hex chars of SHA-256 of its URL). */
    t?: string
    /** Average rating, one decimal place. */
    r?: number
    /** Review count, omitted when zero. */
    rc?: number
    /** Amenity bitmask over `CAFE_AMENITY_BITS`; absent bits mean absent/unknown. */
    am?: number
    /** Hidden-gem flag: 1 true, 0 false, omitted when unknown. */
    hg?: 0 | 1
    /** Index into the snapshot's `regions` dictionary, omitted when unknown. */
    rg?: number
    /** Change marker: `updated_at` as epoch seconds. */
    u: number
}

export interface CatalogueSnapshot {
    schema_version: number
    count: number
    /** Shared city dictionary: compact rows carry an index, not the name. */
    cities: string[]
    /** Shared province dictionary: compact rows carry an index, not the name. */
    provinces: string[]
    /** Shared region dictionary: compact rows carry an index, not the name. */
    regions: string[]
    cafes: CompactCafe[]
}

export interface CatalogueManifest {
    pack_version: string
    schema_version: number
    count: number
    bytes: number
    sha256: string
    url: string
    min_app_version: string
}

export class CatalogueSchemaUnsupportedError extends Error {
    readonly code = "catalogue_schema_unsupported"
    readonly schemaVersion: unknown
    readonly supportedSchemaVersion: number

    constructor(schemaVersion: unknown, supportedSchemaVersion: number) {
        super(
            `Catalogue schema version ${String(schemaVersion)} is not supported; this client understands version ${supportedSchemaVersion}.`,
        )
        this.name = "CatalogueSchemaUnsupportedError"
        this.schemaVersion = schemaVersion
        this.supportedSchemaVersion = supportedSchemaVersion
    }
}

export class CatalogueValidationError extends Error {
    readonly code = "catalogue_validation_failed"

    constructor(message: string) {
        super(message)
        this.name = "CatalogueValidationError"
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function thumbnailHash(url: string | null): string | undefined {
    if (!url) return undefined
    return createHash("sha256").update(url).digest("hex").slice(0, 4)
}

function round(value: number, digits: number): number {
    const factor = 10 ** digits
    return Math.round(value * factor) / factor
}

export function compactCafe(
    row: CatalogueCafeRow,
    dictionary: {
        cityIndex: Map<string, number>
        provinceIndex: Map<string, number>
        regionIndex?: Map<string, number>
    },
): CompactCafe {
    // Insert keys in the order the response schema declares them, so the
    // bytes hashed for the manifest match the bytes served.
    const compact: Record<string, unknown> = {
        i: row.syncId,
        s: row.slug,
        n: row.name,
    }
    if (
        typeof row.lat === "number" &&
        Number.isFinite(row.lat) &&
        typeof row.lng === "number" &&
        Number.isFinite(row.lng)
    ) {
        compact.la = round(row.lat, 4)
        compact.ln = round(row.lng, 4)
    }
    compact.c = dictionary.cityIndex.get(row.city) ?? 0
    compact.p = dictionary.provinceIndex.get(row.province) ?? 0
    compact.pl = PRICE_LEVELS[row.priceLevel] ?? 0
    if (row.isChain) compact.ch = 1
    const thumb = thumbnailHash(row.thumbnail)
    if (thumb) compact.t = thumb
    if (typeof row.rating === "number" && Number.isFinite(row.rating)) {
        compact.r = round(row.rating, 1)
    }
    if (row.reviewCount > 0) compact.rc = row.reviewCount

    let amenityMask = 0
    for (const [key, bit] of Object.entries(CAFE_AMENITY_BITS) as Array<
        [CafeAmenityKey, number]
    >) {
        if (row.amenities?.[key] === true) amenityMask |= bit
    }
    // Omit the mask entirely when no amenity is known true: missing bits are
    // unknown, not a claim that every amenity is false.
    if (amenityMask !== 0) compact.am = amenityMask

    if (typeof row.isHiddenGem === "boolean") {
        compact.hg = row.isHiddenGem ? 1 : 0
    }
    if (
        typeof row.region === "string" &&
        row.region.length > 0 &&
        dictionary.regionIndex
    ) {
        const regionIndex = dictionary.regionIndex.get(row.region)
        if (regionIndex !== undefined) compact.rg = regionIndex
    }
    compact.u = Math.floor(row.updatedAt.getTime() / 1000)
    return compact as unknown as CompactCafe
}
export interface BuiltCatalogueSnapshot {
    snapshot: CatalogueSnapshot
    bytes: Uint8Array
    sha256: string
}

export function buildCatalogueSnapshot(rows: CatalogueCafeRow[]): BuiltCatalogueSnapshot {
    const sorted = [...rows].sort((a, b) => a.syncId - b.syncId)
    const cities = [...new Set(sorted.map((row) => row.city))].sort()
    const provinces = [...new Set(sorted.map((row) => row.province))].sort()
    const regions = [
        ...new Set(
            sorted
                .map((row) => row.region)
                .filter(
                    (region): region is string =>
                        typeof region === "string" && region.length > 0,
                ),
        ),
    ].sort()
    const cityIndex = new Map(cities.map((value, index) => [value, index]))
    const provinceIndex = new Map(provinces.map((value, index) => [value, index]))
    const regionIndex = new Map(regions.map((value, index) => [value, index]))
    const snapshot: CatalogueSnapshot = {
        schema_version: CATALOGUE_SCHEMA_VERSION,
        count: sorted.length,
        cities,
        provinces,
        regions,
        cafes: sorted.map((row) =>
            compactCafe(row, { cityIndex, provinceIndex, regionIndex }),
        ),
    }
    const bytes = new TextEncoder().encode(JSON.stringify(snapshot))
    const sha256 = createHash("sha256").update(bytes).digest("hex")
    return { snapshot, bytes, sha256 }
}

export function packVersionFor(sha256: string): string {
    return `cafes-${sha256.slice(0, 16)}`
}

export interface ManifestInput {
    count: number
    bytes: number
    sha256: string
    cdnBase: string
    minAppVersion: string
}

export function buildCatalogueManifest(input: ManifestInput): CatalogueManifest {
    const cdnBase = input.cdnBase.replace(/\/+$/, "")
    return {
        pack_version: packVersionFor(input.sha256),
        schema_version: CATALOGUE_SCHEMA_VERSION,
        count: input.count,
        bytes: input.bytes,
        sha256: input.sha256,
        // Content-addressed path on the CDN: immutable, cacheable by
        // construction, and rollback is republishing an earlier manifest.
        url: `${cdnBase}/packs/cafes/${input.sha256}.json`,
        min_app_version: input.minAppVersion,
    }
}

export function assertCatalogueSchemaSupported(
    schemaVersion: unknown,
    supportedSchemaVersion: number = CATALOGUE_SCHEMA_VERSION,
): void {
    if (schemaVersion !== supportedSchemaVersion) {
        throw new CatalogueSchemaUnsupportedError(schemaVersion, supportedSchemaVersion)
    }
}

export function parseCatalogueManifest(input: unknown): CatalogueManifest {
    if (!isRecord(input)) {
        throw new CatalogueValidationError("Manifest must be an object.")
    }
    if (typeof input.pack_version !== "string" || input.pack_version.length === 0) {
        throw new CatalogueValidationError("Manifest pack_version must be a non-empty string.")
    }
    if (!Number.isInteger(input.schema_version)) {
        throw new CatalogueValidationError("Manifest schema_version must be an integer.")
    }
    if (!Number.isInteger(input.count) || (input.count as number) < 0) {
        throw new CatalogueValidationError("Manifest count must be a non-negative integer.")
    }
    if (!Number.isInteger(input.bytes) || (input.bytes as number) < 0) {
        throw new CatalogueValidationError("Manifest bytes must be a non-negative integer.")
    }
    if (
        typeof input.sha256 !== "string" ||
        !/^[0-9a-f]{64}$/.test(input.sha256)
    ) {
        throw new CatalogueValidationError("Manifest sha256 must be a 64-character hex digest.")
    }
    if (typeof input.url !== "string" || input.url.length === 0) {
        throw new CatalogueValidationError("Manifest url must be a non-empty string.")
    }
    if (typeof input.min_app_version !== "string" || input.min_app_version.length === 0) {
        throw new CatalogueValidationError("Manifest min_app_version must be a non-empty string.")
    }
    return {
        pack_version: input.pack_version,
        schema_version: input.schema_version as number,
        count: input.count as number,
        bytes: input.bytes as number,
        sha256: input.sha256,
        url: input.url,
        min_app_version: input.min_app_version,
    }
}

/**
 * Parse a manifest and refuse a schema this client does not understand before
 * it downloads or applies any pack.
 */
export function acceptCatalogueManifest(
    input: unknown,
    options: { supportedSchemaVersion?: number } = {},
): CatalogueManifest {
    const manifest = parseCatalogueManifest(input)
    assertCatalogueSchemaSupported(
        manifest.schema_version,
        options.supportedSchemaVersion ?? CATALOGUE_SCHEMA_VERSION,
    )
    return manifest
}

export interface ParsePackOptions {
    supportedSchemaVersion?: number
}

function parseCompactCafe(value: unknown): CompactCafe {
    if (!isRecord(value)) {
        throw new CatalogueValidationError("Every cafe row must be an object.")
    }
    if (!Number.isInteger(value.i)) {
        throw new CatalogueValidationError("Cafe i must be an integer.")
    }
    if (typeof value.s !== "string" || typeof value.n !== "string") {
        throw new CatalogueValidationError("Cafe s and n must be strings.")
    }
    if (!Number.isInteger(value.c) || !Number.isInteger(value.p)) {
        throw new CatalogueValidationError("Cafe c and p must be dictionary indices.")
    }
    if (!Number.isInteger(value.pl)) {
        throw new CatalogueValidationError("Cafe pl must be an integer.")
    }
    if (!Number.isInteger(value.u)) {
        throw new CatalogueValidationError("Cafe u must be an integer.")
    }
    const cafe: CompactCafe = {
        i: value.i as number,
        s: value.s,
        n: value.n,
        c: value.c as number,
        p: value.p as number,
        pl: value.pl as number,
        u: value.u as number,
    }
    if (value.la !== undefined) {
        if (typeof value.la !== "number") throw new CatalogueValidationError("Cafe la must be a number.")
        cafe.la = value.la
    }
    if (value.ln !== undefined) {
        if (typeof value.ln !== "number") throw new CatalogueValidationError("Cafe ln must be a number.")
        cafe.ln = value.ln
    }
    if (value.ch !== undefined) {
        if (value.ch !== 1) throw new CatalogueValidationError("Cafe ch must be 1 when present.")
        cafe.ch = 1
    }
    if (value.t !== undefined) {
        if (typeof value.t !== "string") throw new CatalogueValidationError("Cafe t must be a string.")
        cafe.t = value.t
    }
    if (value.r !== undefined) {
        if (typeof value.r !== "number") throw new CatalogueValidationError("Cafe r must be a number.")
        cafe.r = value.r
    }
    if (value.rc !== undefined) {
        if (!Number.isInteger(value.rc)) throw new CatalogueValidationError("Cafe rc must be an integer.")
        cafe.rc = value.rc as number
    }
    if (value.am !== undefined) {
        if (!Number.isInteger(value.am) || (value.am as number) < 0) {
            throw new CatalogueValidationError("Cafe am must be a non-negative integer.")
        }
        cafe.am = value.am as number
    }
    if (value.hg !== undefined) {
        if (value.hg !== 0 && value.hg !== 1) {
            throw new CatalogueValidationError("Cafe hg must be 0 or 1.")
        }
        cafe.hg = value.hg as 0 | 1
    }
    if (value.rg !== undefined) {
        if (!Number.isInteger(value.rg) || (value.rg as number) < 0) {
            throw new CatalogueValidationError("Cafe rg must be a non-negative integer.")
        }
        cafe.rg = value.rg as number
    }
    return cafe
}

/**
 * Validate a downloaded catalogue pack and refuse a schema version this client
 * does not understand.
 */
export function parseCataloguePack(
    input: unknown,
    options: ParsePackOptions = {},
): CatalogueSnapshot {
    if (!isRecord(input)) {
        throw new CatalogueValidationError("Catalogue pack must be an object.")
    }
    assertCatalogueSchemaSupported(
        input.schema_version,
        options.supportedSchemaVersion ?? CATALOGUE_SCHEMA_VERSION,
    )
    if (!Number.isInteger(input.count) || (input.count as number) < 0) {
        throw new CatalogueValidationError("Catalogue count must be a non-negative integer.")
    }
    if (
        !Array.isArray(input.cities) ||
        !input.cities.every((value) => typeof value === "string")
    ) {
        throw new CatalogueValidationError("Catalogue cities must be an array of strings.")
    }
    if (
        !Array.isArray(input.provinces) ||
        !input.provinces.every((value) => typeof value === "string")
    ) {
        throw new CatalogueValidationError("Catalogue provinces must be an array of strings.")
    }
    let regions: string[] = []
    if (input.regions !== undefined) {
        if (
            !Array.isArray(input.regions) ||
            !input.regions.every((value) => typeof value === "string")
        ) {
            throw new CatalogueValidationError("Catalogue regions must be an array of strings.")
        }
        regions = input.regions as string[]
    }
    if (!Array.isArray(input.cafes)) {
        throw new CatalogueValidationError("Catalogue cafes must be an array.")
    }
    const cafes = input.cafes.map(parseCompactCafe)
    if (cafes.length !== input.count) {
        throw new CatalogueValidationError("Catalogue count does not match its cafe rows.")
    }
    for (const cafe of cafes) {
        if (cafe.c < 0 || cafe.c >= input.cities.length) {
            throw new CatalogueValidationError("Cafe city index is out of range.")
        }
        if (cafe.p < 0 || cafe.p >= input.provinces.length) {
            throw new CatalogueValidationError("Cafe province index is out of range.")
        }
        if (cafe.rg !== undefined && (cafe.rg < 0 || cafe.rg >= regions.length)) {
            throw new CatalogueValidationError("Cafe region index is out of range.")
        }
    }
    return {
        schema_version: input.schema_version as number,
        count: input.count as number,
        cities: input.cities as string[],
        provinces: input.provinces as string[],
        regions,
        cafes,
    }
}
