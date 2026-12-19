import { and, asc, db, desc, eq, inArray, type SQL } from "@/db"
import {
    cafeClaims,
    cafeEditSuggestions,
    cafes,
    mallCafeVerifications,
    menuItemSuggestions,
    notifications,
    ownerVerificationRequests,
    systemLogs,
    user,
} from "@/db/schema"
import { ApiError } from "../../contract/errors"
import { normalizeRegions, type Viewer } from "../../identity"
import { failValidation } from "../../query"
import { auditValues } from "../audit-log"

export const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The closed allowlist for a cafe edit-suggestion approval. Every field here is
 * descriptive content an owner/visitor may suggest changing. Ownership,
 * verification, publication, claim and moderation state are deliberately absent
 * and any payload naming one is refused rather than silently ignored.
 */
export const SUGGESTION_APPROVAL_FIELDS = [
    "name",
    "description",
    "region",
    "province",
    "city_municipality",
    "area",
    "address_display",
    "lat",
    "lng",
    "price_level",
    "payment_methods",
    "has_wifi",
    "has_smoking",
    "has_sockets",
    "has_parking",
    "has_aircon",
    "is_pet_friendly",
    "has_outdoor_seating",
    "has_indoor_seating",
    "has_restroom",
    "has_bidet",
    "has_non_dairy",
    "has_decaf",
    "milk_options",
    "serves_food",
    "is_work_friendly",
    "operating_hours",
    "socials",
    "website_url",
    "phone",
    "email",
    "specialty",
    "tags",
    "brew_methods",
    "roaster",
    "is_hidden_gem",
    "finding_hint",
    "is_chain",
    "is_halal_certified",
    "straw_type",
    "straw_type_other",
] as const

type SuggestionField = (typeof SUGGESTION_APPROVAL_FIELDS)[number]

const SUGGESTION_FIELD_COLUMNS: Record<SuggestionField, keyof typeof cafes.$inferInsert> = {
    name: "name",
    description: "description",
    region: "region",
    province: "province",
    city_municipality: "cityMunicipality",
    area: "area",
    address_display: "addressDisplay",
    lat: "lat",
    lng: "lng",
    price_level: "priceLevel",
    payment_methods: "paymentMethods",
    has_wifi: "hasWifi",
    has_smoking: "hasSmoking",
    has_sockets: "hasSockets",
    has_parking: "hasParking",
    has_aircon: "hasAircon",
    is_pet_friendly: "isPetFriendly",
    has_outdoor_seating: "hasOutdoorSeating",
    has_indoor_seating: "hasIndoorSeating",
    has_restroom: "hasRestroom",
    has_bidet: "hasBidet",
    has_non_dairy: "hasNonDairy",
    has_decaf: "hasDecaf",
    milk_options: "milkOptions",
    serves_food: "servesFood",
    is_work_friendly: "isWorkFriendly",
    operating_hours: "operatingHours",
    socials: "socials",
    website_url: "websiteUrl",
    phone: "phone",
    email: "email",
    specialty: "specialty",
    tags: "tags",
    brew_methods: "brewMethods",
    roaster: "roaster",
    is_hidden_gem: "isHiddenGem",
    finding_hint: "findingHint",
    is_chain: "isChain",
    is_halal_certified: "isHalalCertified",
    straw_type: "strawType",
    straw_type_other: "strawTypeOther",
}

const CAMEL_FIELD_ALIASES: Record<string, SuggestionField> = {
    cityMunicipality: "city_municipality",
    addressDisplay: "address_display",
    priceLevel: "price_level",
    paymentMethods: "payment_methods",
    hasWifi: "has_wifi",
    hasSmoking: "has_smoking",
    hasSockets: "has_sockets",
    hasParking: "has_parking",
    hasAircon: "has_aircon",
    isPetFriendly: "is_pet_friendly",
    hasOutdoorSeating: "has_outdoor_seating",
    hasIndoorSeating: "has_indoor_seating",
    hasRestroom: "has_restroom",
    hasBidet: "has_bidet",
    hasNonDairy: "has_non_dairy",
    hasDecaf: "has_decaf",
    milkOptions: "milk_options",
    servesFood: "serves_food",
    isWorkFriendly: "is_work_friendly",
    operatingHours: "operating_hours",
    websiteUrl: "website_url",
    brewMethods: "brew_methods",
    isHiddenGem: "is_hidden_gem",
    findingHint: "finding_hint",
    isChain: "is_chain",
    isHalalCertified: "is_halal_certified",
    strawType: "straw_type",
    strawTypeOther: "straw_type_other",
}

const ALLOWED_FIELD_SET = new Set<string>(SUGGESTION_APPROVAL_FIELDS)

const IMAGE_CHANGE_FIELDS = new Set([
    "add_to_gallery",
    "remove_from_gallery",
    "new_thumbnail",
])

const UUID_RE_PATTERN = UUID_RE

function isUuid(value: string | undefined | null): value is string {
    return typeof value === "string" && UUID_RE_PATTERN.test(value)
}

function requireUuidParam(value: string | undefined, field = "id"): string {
    if (!isUuid(value)) throw new ApiError("not_found")
    return value
}

function asRecord(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {}
    return value as Record<string, unknown>
}

function scopedRegions(viewer: Viewer): string[] | null {
    if (viewer.role !== "moderator") return null
    const regions = normalizeRegions(viewer.moderatorRegions)
    return regions.length > 0 ? regions : null
}

function assertModeratorRegion(viewer: Viewer, cafeRegion: string | null | undefined): void {
    const regions = scopedRegions(viewer)
    if (!regions) return
    if (!cafeRegion || !regions.includes(cafeRegion)) {
        throw new ApiError("not_found")
    }
}

function regionCondition(viewer: Viewer): SQL | undefined {
    const regions = scopedRegions(viewer)
    if (!regions) return undefined
    return inArray(cafes.region, regions)
}

function noteFrom(value: unknown): string | null {
    if (typeof value !== "string") return null
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : null
}

function extractNotes(body: unknown): string | null {
    const record = asRecord(body)
    for (const key of ["admin_notes", "adminNotes", "notes", "reason"]) {
        const note = noteFrom(record[key])
        if (note) return note
    }
    return null
}

function validateSuggestionFieldValue(field: SuggestionField, value: unknown): void {
    const stringType = field === "name" || field === "description" || field === "region" ||
        field === "province" || field === "city_municipality" || field === "area" ||
        field === "address_display" || field === "payment_methods" || field === "website_url" ||
        field === "phone" || field === "email" || field === "roaster" || field === "finding_hint" ||
        field === "straw_type" || field === "straw_type_other"
    const booleanFields: SuggestionField[] = [
        "has_wifi",
        "has_smoking",
        "has_sockets",
        "has_parking",
        "has_aircon",
        "is_pet_friendly",
        "has_outdoor_seating",
        "has_indoor_seating",
        "has_restroom",
        "has_bidet",
        "has_non_dairy",
        "has_decaf",
        "serves_food",
        "is_work_friendly",
        "is_hidden_gem",
        "is_chain",
        "is_halal_certified",
    ]
    const stringArrayFields: SuggestionField[] = [
        "milk_options",
        "specialty",
        "tags",
        "brew_methods",
    ]

    if (stringType) {
        if (typeof value !== "string") {
            failValidation(field, `${field} must be a string.`)
        }
        if (
            (field === "name" ||
                field === "region" ||
                field === "province" ||
                field === "city_municipality") &&
            value.trim().length === 0
        ) {
            failValidation(field, `${field} must not be empty.`)
        }
        if (field === "email" && value.trim() !== "") {
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())) {
                failValidation(field, "email must be a valid email address.")
            }
        }
        if (field === "website_url" && value.trim() !== "") {
            try {
                const url = new URL(value.trim())
                if (url.protocol !== "http:" && url.protocol !== "https:") {
                    failValidation(field, "website_url must be an http(s) URL.")
                }
            } catch {
                failValidation(field, "website_url must be a valid URL.")
            }
        }
        return
    }

    if (booleanFields.includes(field)) {
        if (typeof value !== "boolean") {
            failValidation(field, `${field} must be true or false.`)
        }
        return
    }

    if (field === "lat" || field === "lng") {
        if (typeof value !== "number" || !Number.isFinite(value)) {
            failValidation(field, `${field} must be a number.`)
        }
        if (field === "lat" && (value < -90 || value > 90)) {
            failValidation(field, "lat must be between -90 and 90.")
        }
        if (field === "lng" && (value < -180 || value > 180)) {
            failValidation(field, "lng must be between -180 and 180.")
        }
        return
    }

    if (field === "price_level") {
        if (
            typeof value !== "string" ||
            !["budget", "mid", "premium", "luxury"].includes(value)
        ) {
            failValidation(field, "price_level must be one of: budget, mid, premium, luxury.")
        }
        return
    }

    if (stringArrayFields.includes(field)) {
        if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) {
            failValidation(field, `${field} must be an array of strings.`)
        }
        return
    }

    if (field === "operating_hours" || field === "socials") {
        if (!Array.isArray(value) || value.some((entry) => !entry || typeof entry !== "object")) {
            failValidation(field, `${field} must be an array of objects.`)
        }
        return
    }
}

/**
 * Validate a suggestion payload against the closed approval allowlist and map
 * it to the drizzle columns it is permitted to write. Any unknown or restricted
 * field rejects the whole approval before anything is written.
 */
export function mapAllowedSuggestionChanges(
    payload: unknown,
): { values: Record<string, unknown>; fields: string[] } {
    if (payload === undefined || payload === null) return { values: {}, fields: [] }
    if (typeof payload !== "object" || Array.isArray(payload)) {
        failValidation("suggested_changes", "suggested_changes must be an object.")
    }
    const record = payload as Record<string, unknown>
    const values: Record<string, unknown> = {}
    const fields: string[] = []

    for (const [rawKey, rawValue] of Object.entries(record)) {
        if (rawValue === undefined) continue
        const canonical =
            ALLOWED_FIELD_SET.has(rawKey)
                ? (rawKey as SuggestionField)
                : CAMEL_FIELD_ALIASES[rawKey]
        if (!canonical) {
            failValidation(
                rawKey,
                `Field "${rawKey}" is not allowed in a suggestion approval. Allowed fields: ${SUGGESTION_APPROVAL_FIELDS.join(", ")}.`,
            )
        }
        validateSuggestionFieldValue(canonical, rawValue)
        if (typeof rawValue === "string") {
            const trimmed = rawValue.trim()
            if (
                canonical === "name" ||
                canonical === "region" ||
                canonical === "province" ||
                canonical === "city_municipality" ||
                canonical === "description" ||
                canonical === "area" ||
                canonical === "address_display" ||
                canonical === "payment_methods" ||
                canonical === "website_url" ||
                canonical === "phone" ||
                canonical === "email" ||
                canonical === "roaster" ||
                canonical === "finding_hint" ||
                canonical === "straw_type" ||
                canonical === "straw_type_other"
            ) {
                const column = SUGGESTION_FIELD_COLUMNS[canonical]
                values[column] = trimmed
                fields.push(canonical)
                continue
            }
        }
        const column = SUGGESTION_FIELD_COLUMNS[canonical]
        values[column] = rawValue
        fields.push(canonical)
    }

    return { values, fields }
}

interface SuggestionBody {
    changes: Record<string, unknown> | undefined
    notes: string | null
}

function parseSuggestionDecisionBody(body: unknown): SuggestionBody {
    const record = asRecord(body)
    const notes = extractNotes(record)
    const wrapperKeys = [
        "apply_changes",
        "applyChanges",
        "changes",
        "suggested_changes",
        "suggestedChanges",
    ] as const
    const wrapperKey = wrapperKeys.find(
        (key) => Object.prototype.hasOwnProperty.call(record, key) && record[key] !== undefined,
    )
    if (wrapperKey) {
        for (const key of Object.keys(record)) {
            if (key === wrapperKey || key === "admin_notes" || key === "adminNotes" || key === "notes" || key === "reason") {
                continue
            }
            failValidation(key, `Field "${key}" is not allowed in a suggestion approval.`)
        }
        const wrapped = record[wrapperKey]
        if (wrapped === null || wrapped === undefined) return { changes: undefined, notes }
        if (typeof wrapped !== "object" || Array.isArray(wrapped)) {
            failValidation(wrapperKey, `${wrapperKey} must be an object.`)
        }
        return { changes: wrapped as Record<string, unknown>, notes }
    }

    const direct: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(record)) {
        if (key === "admin_notes" || key === "adminNotes" || key === "notes" || key === "reason") {
            continue
        }
        if (value === undefined) continue
        direct[key] = value
    }
    return {
        changes: Object.keys(direct).length > 0 ? direct : undefined,
        notes,
    }
}

export interface ClaimView {
    id: string
    cafe_id: string
    user_id: string
    status: string
    proof_text: string
    admin_notes: string | null
    reviewed_by: string | null
    reviewed_at: string | null
    created_at: string | null
    cafe: {
        id: string
        name: string
        slug: string
        thumbnail: string | null
    } | null
    user: {
        id: string
        username: string
        display_name: string
        avatar_url: string | null
    } | null
}

const claimColumns = {
    id: cafeClaims.id,
    cafeId: cafeClaims.cafeId,
    userId: cafeClaims.userId,
    status: cafeClaims.status,
    proofText: cafeClaims.proofText,
    adminNotes: cafeClaims.adminNotes,
    reviewedBy: cafeClaims.reviewedBy,
    reviewedAt: cafeClaims.reviewedAt,
    createdAt: cafeClaims.createdAt,
    cafeName: cafes.name,
    cafeSlug: cafes.slug,
    cafeThumbnail: cafes.thumbnail,
    userName: user.username,
    userDisplayName: user.name,
    userImage: user.image,
} as const

export async function listPendingClaims(viewer: Viewer): Promise<ClaimView[]> {
    const conditions: (SQL | undefined)[] = [eq(cafeClaims.status, "pending")]
    const region = regionCondition(viewer)
    if (region) conditions.push(region)
    const rows = await db
        .select(claimColumns)
        .from(cafeClaims)
        .leftJoin(cafes, eq(cafeClaims.cafeId, cafes.id))
        .leftJoin(user, eq(cafeClaims.userId, user.id))
        .where(and(...conditions))
        .orderBy(asc(cafeClaims.createdAt))
    return rows.map((row) => ({
        id: row.id,
        cafe_id: row.cafeId,
        user_id: row.userId,
        status: row.status ?? "pending",
        proof_text: row.proofText,
        admin_notes: row.adminNotes,
        reviewed_by: row.reviewedBy,
        reviewed_at: row.reviewedAt?.toISOString() ?? null,
        created_at: row.createdAt?.toISOString() ?? null,
        cafe: row.cafeName
            ? {
                  id: row.cafeId,
                  name: row.cafeName,
                  slug: row.cafeSlug ?? "",
                  thumbnail: row.cafeThumbnail ?? null,
              }
            : null,
        user: row.userName
            ? {
                  id: row.userId,
                  username: row.userName,
                  display_name: row.userDisplayName ?? "",
                  avatar_url: row.userImage ?? null,
              }
            : null,
    }))
}

export async function getClaimRegion(id: string): Promise<string | null> {
    if (!isUuid(id)) return null
    const [row] = await db
        .select({ region: cafes.region })
        .from(cafeClaims)
        .leftJoin(cafes, eq(cafeClaims.cafeId, cafes.id))
        .where(eq(cafeClaims.id, id))
        .limit(1)
    return row?.region ?? null
}

export async function approveClaim(
    viewer: Viewer,
    claimId: string,
    body: unknown,
    userAgent?: string | null,
) {
    const id = requireUuidParam(claimId)
    const notes = extractNotes(body)
    return db.transaction(async (tx) => {
        const [claim] = await tx
            .select({
                id: cafeClaims.id,
                cafeId: cafeClaims.cafeId,
                userId: cafeClaims.userId,
                status: cafeClaims.status,
            })
            .from(cafeClaims)
            .where(eq(cafeClaims.id, id))
            .limit(1)
            .for("update")
        if (!claim) throw new ApiError("not_found")

        const [cafe] = await tx
            .select({
                id: cafes.id,
                name: cafes.name,
                slug: cafes.slug,
                region: cafes.region,
                ownerIds: cafes.ownerIds,
                isClaimed: cafes.isClaimed,
            })
            .from(cafes)
            .where(eq(cafes.id, claim.cafeId))
            .limit(1)
            .for("update")
        if (!cafe) throw new ApiError("not_found")
        assertModeratorRegion(viewer, cafe.region)
        if (claim.status !== "pending") {
            failValidation("status", "Only pending claims can be approved.")
        }

        const now = new Date()
        const owners = cafe.ownerIds ?? []
        const nextOwners = owners.includes(claim.userId) ? owners : [...owners, claim.userId]
        await tx
            .update(cafeClaims)
            .set({
                status: "approved",
                adminNotes: notes,
                reviewedBy: viewer.id,
                reviewedAt: now,
            })
            .where(eq(cafeClaims.id, id))
        await tx
            .update(cafes)
            .set({ ownerIds: nextOwners, isClaimed: true, updatedAt: now })
            .where(eq(cafes.id, cafe.id))
        await tx.insert(systemLogs).values(
            auditValues({
                actorId: viewer.id,
                action: "approve",
                entityType: "cafe_claim",
                entityId: id,
                beforeValue: { status: claim.status },
                afterValue: {
                    status: "approved",
                    cafe_id: cafe.id,
                    user_id: claim.userId,
                    owner_ids: nextOwners,
                    is_claimed: true,
                },
                metadata: { admin_notes: notes },
                userAgent: userAgent ?? null,
            }),
        )
        await tx.insert(notifications).values({
            userId: claim.userId,
            type: "claim_approved",
            title: "Claim approved",
            message: `Your ownership claim for ${cafe.name} has been approved.`,
            data: { claim_id: id, cafe_id: cafe.id, cafe_slug: cafe.slug, status: "approved" },
            read: false,
        })
        return {
            success: true as const,
            id,
            claim_id: id,
            status: "approved" as const,
            cafe_id: cafe.id,
            user_id: claim.userId,
            owner_ids: nextOwners,
            is_claimed: true,
        }
    })
}

export async function rejectClaim(
    viewer: Viewer,
    claimId: string,
    body: unknown,
    userAgent?: string | null,
) {
    const id = requireUuidParam(claimId)
    const notes = extractNotes(body)
    return db.transaction(async (tx) => {
        const [claim] = await tx
            .select({
                id: cafeClaims.id,
                cafeId: cafeClaims.cafeId,
                userId: cafeClaims.userId,
                status: cafeClaims.status,
            })
            .from(cafeClaims)
            .where(eq(cafeClaims.id, id))
            .limit(1)
            .for("update")
        if (!claim) throw new ApiError("not_found")
        const [cafe] = await tx
            .select({ id: cafes.id, name: cafes.name, slug: cafes.slug, region: cafes.region })
            .from(cafes)
            .where(eq(cafes.id, claim.cafeId))
            .limit(1)
        if (!cafe) throw new ApiError("not_found")
        assertModeratorRegion(viewer, cafe.region)
        if (claim.status !== "pending") {
            failValidation("status", "Only pending claims can be rejected.")
        }
        const now = new Date()
        await tx
            .update(cafeClaims)
            .set({
                status: "rejected",
                adminNotes: notes,
                reviewedBy: viewer.id,
                reviewedAt: now,
            })
            .where(eq(cafeClaims.id, id))
        await tx.insert(systemLogs).values(
            auditValues({
                actorId: viewer.id,
                action: "reject",
                entityType: "cafe_claim",
                entityId: id,
                beforeValue: { status: claim.status },
                afterValue: { status: "rejected", admin_notes: notes },
                metadata: { cafe_id: cafe.id },
                userAgent: userAgent ?? null,
            }),
        )
        await tx.insert(notifications).values({
            userId: claim.userId,
            type: "claim_rejected",
            title: "Claim rejected",
            message: `Your ownership claim for ${cafe.name} was rejected.${notes ? ` Reason: ${notes}` : ""}`,
            data: { claim_id: id, cafe_id: cafe.id, cafe_slug: cafe.slug, status: "rejected", reason: notes },
            read: false,
        })
        return {
            success: true as const,
            id,
            claim_id: id,
            status: "rejected" as const,
            cafe_id: cafe.id,
            user_id: claim.userId,
        }
    })
}

export interface VerificationView {
    id: string
    cafe_id: string
    user_id: string
    verification_type: string
    notes: string | null
    status: string
    admin_notes: string | null
    reviewed_by: string | null
    reviewed_at: string | null
    created_at: string | null
    cafe: {
        id: string
        name: string
        slug: string
        thumbnail: string | null
        email: string | null
    } | null
    user: {
        id: string
        username: string
        display_name: string
        avatar_url: string | null
    } | null
}

const verificationColumns = {
    id: ownerVerificationRequests.id,
    cafeId: ownerVerificationRequests.cafeId,
    userId: ownerVerificationRequests.userId,
    verificationType: ownerVerificationRequests.verificationType,
    notes: ownerVerificationRequests.notes,
    status: ownerVerificationRequests.status,
    adminNotes: ownerVerificationRequests.adminNotes,
    reviewedBy: ownerVerificationRequests.reviewedBy,
    reviewedAt: ownerVerificationRequests.reviewedAt,
    createdAt: ownerVerificationRequests.createdAt,
    cafeName: cafes.name,
    cafeSlug: cafes.slug,
    cafeThumbnail: cafes.thumbnail,
    cafeEmail: cafes.email,
    userName: user.username,
    userDisplayName: user.name,
    userImage: user.image,
} as const

export async function listVerifications(
    viewer: Viewer,
    status?: string,
): Promise<VerificationView[]> {
    const condition = status ?? "pending"
    const conditions: (SQL | undefined)[] = []
    if (condition !== "all") {
        conditions.push(
            eq(
                ownerVerificationRequests.status,
                condition as "pending" | "approved" | "rejected",
            ),
        )
    }
    const region = regionCondition(viewer)
    if (region) conditions.push(region)
    const rows = await db
        .select(verificationColumns)
        .from(ownerVerificationRequests)
        .leftJoin(cafes, eq(ownerVerificationRequests.cafeId, cafes.id))
        .leftJoin(user, eq(ownerVerificationRequests.userId, user.id))
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(
            condition === "pending"
                ? asc(ownerVerificationRequests.createdAt)
                : desc(ownerVerificationRequests.createdAt),
        )
    return rows.map((row) => ({
        id: row.id,
        cafe_id: row.cafeId,
        user_id: row.userId,
        verification_type: row.verificationType,
        notes: row.notes,
        status: row.status ?? "pending",
        admin_notes: row.adminNotes,
        reviewed_by: row.reviewedBy,
        reviewed_at: row.reviewedAt?.toISOString() ?? null,
        created_at: row.createdAt?.toISOString() ?? null,
        cafe: row.cafeName
            ? {
                  id: row.cafeId,
                  name: row.cafeName,
                  slug: row.cafeSlug ?? "",
                  thumbnail: row.cafeThumbnail ?? null,
                  email: row.cafeEmail ?? null,
              }
            : null,
        user: row.userName
            ? {
                  id: row.userId,
                  username: row.userName,
                  display_name: row.userDisplayName ?? "",
                  avatar_url: row.userImage ?? null,
              }
            : null,
    }))
}

export async function getVerificationRegion(id: string): Promise<string | null> {
    if (!isUuid(id)) return null
    const [row] = await db
        .select({ region: cafes.region })
        .from(ownerVerificationRequests)
        .leftJoin(cafes, eq(ownerVerificationRequests.cafeId, cafes.id))
        .where(eq(ownerVerificationRequests.id, id))
        .limit(1)
    return row?.region ?? null
}

export async function approveVerification(
    viewer: Viewer,
    requestId: string,
    body: unknown,
    userAgent?: string | null,
) {
    const id = requireUuidParam(requestId)
    const notes = extractNotes(body)
    return db.transaction(async (tx) => {
        const [request] = await tx
            .select({
                id: ownerVerificationRequests.id,
                cafeId: ownerVerificationRequests.cafeId,
                userId: ownerVerificationRequests.userId,
                status: ownerVerificationRequests.status,
            })
            .from(ownerVerificationRequests)
            .where(eq(ownerVerificationRequests.id, id))
            .limit(1)
            .for("update")
        if (!request) throw new ApiError("not_found")
        const [cafe] = await tx
            .select({
                id: cafes.id,
                name: cafes.name,
                slug: cafes.slug,
                region: cafes.region,
                ownerIds: cafes.ownerIds,
                isClaimed: cafes.isClaimed,
            })
            .from(cafes)
            .where(eq(cafes.id, request.cafeId))
            .limit(1)
            .for("update")
        if (!cafe) throw new ApiError("not_found")
        assertModeratorRegion(viewer, cafe.region)
        if (request.status !== "pending") {
            failValidation("status", "Only pending verification requests can be approved.")
        }
        const now = new Date()
        const owners = cafe.ownerIds ?? []
        const nextOwners = owners.includes(request.userId)
            ? owners
            : [...owners, request.userId]
        await tx
            .update(cafes)
            .set({
                ownerIds: nextOwners,
                isClaimed: true,
                isVerified: true,
                updatedAt: now,
            })
            .where(eq(cafes.id, cafe.id))
        await tx
            .update(ownerVerificationRequests)
            .set({
                status: "approved",
                adminNotes: notes,
                reviewedBy: viewer.id,
                reviewedAt: now,
            })
            .where(eq(ownerVerificationRequests.id, id))
        await tx.insert(systemLogs).values(
            auditValues({
                actorId: viewer.id,
                action: "approve",
                entityType: "verification",
                entityId: id,
                beforeValue: { status: request.status },
                afterValue: {
                    status: "approved",
                    cafe_id: cafe.id,
                    user_id: request.userId,
                    owner_ids: nextOwners,
                    is_claimed: true,
                    is_verified: true,
                },
                metadata: { admin_notes: notes },
                userAgent: userAgent ?? null,
            }),
        )
        await tx.insert(notifications).values({
            userId: request.userId,
            type: "verification_approved",
            title: "Verification approved",
            message: `Your ownership verification for ${cafe.name} has been approved.`,
            data: { verification_id: id, cafe_id: cafe.id, cafe_slug: cafe.slug, status: "approved" },
            read: false,
        })
        return {
            success: true as const,
            id,
            verification_id: id,
            status: "approved" as const,
            cafe_id: cafe.id,
            user_id: request.userId,
        }
    })
}

export async function rejectVerification(
    viewer: Viewer,
    requestId: string,
    body: unknown,
    userAgent?: string | null,
) {
    const id = requireUuidParam(requestId)
    const notes = extractNotes(body)
    return db.transaction(async (tx) => {
        const [request] = await tx
            .select({
                id: ownerVerificationRequests.id,
                cafeId: ownerVerificationRequests.cafeId,
                userId: ownerVerificationRequests.userId,
                status: ownerVerificationRequests.status,
            })
            .from(ownerVerificationRequests)
            .where(eq(ownerVerificationRequests.id, id))
            .limit(1)
            .for("update")
        if (!request) throw new ApiError("not_found")
        const [cafe] = await tx
            .select({ id: cafes.id, name: cafes.name, slug: cafes.slug, region: cafes.region })
            .from(cafes)
            .where(eq(cafes.id, request.cafeId))
            .limit(1)
        if (!cafe) throw new ApiError("not_found")
        assertModeratorRegion(viewer, cafe.region)
        if (request.status !== "pending") {
            failValidation("status", "Only pending verification requests can be rejected.")
        }
        const now = new Date()
        await tx
            .update(ownerVerificationRequests)
            .set({
                status: "rejected",
                adminNotes: notes,
                reviewedBy: viewer.id,
                reviewedAt: now,
            })
            .where(eq(ownerVerificationRequests.id, id))
        await tx.insert(systemLogs).values(
            auditValues({
                actorId: viewer.id,
                action: "reject",
                entityType: "verification",
                entityId: id,
                beforeValue: { status: request.status },
                afterValue: { status: "rejected", admin_notes: notes },
                metadata: { cafe_id: cafe.id },
                userAgent: userAgent ?? null,
            }),
        )
        await tx.insert(notifications).values({
            userId: request.userId,
            type: "verification_rejected",
            title: "Verification rejected",
            message: `Your ownership verification for ${cafe.name} was rejected.${notes ? ` Reason: ${notes}` : ""}`,
            data: { verification_id: id, cafe_id: cafe.id, cafe_slug: cafe.slug, status: "rejected", reason: notes },
            read: false,
        })
        return {
            success: true as const,
            id,
            verification_id: id,
            status: "rejected" as const,
            cafe_id: cafe.id,
            user_id: request.userId,
        }
    })
}

export async function sendVerificationEmail(
    viewer: Viewer,
    requestId: string,
    userAgent?: string | null,
) {
    const id = requireUuidParam(requestId)
    return db.transaction(async (tx) => {
        const [row] = await tx
            .select({
                id: ownerVerificationRequests.id,
                cafeId: ownerVerificationRequests.cafeId,
                userId: ownerVerificationRequests.userId,
                status: ownerVerificationRequests.status,
                cafeName: cafes.name,
                cafeSlug: cafes.slug,
                cafeRegion: cafes.region,
                email: user.email,
                userName: user.name,
            })
            .from(ownerVerificationRequests)
            .leftJoin(cafes, eq(ownerVerificationRequests.cafeId, cafes.id))
            .leftJoin(user, eq(ownerVerificationRequests.userId, user.id))
            .where(eq(ownerVerificationRequests.id, id))
            .limit(1)
        if (!row) throw new ApiError("not_found")
        assertModeratorRegion(viewer, row.cafeRegion)
        if (!row.cafeName || !row.cafeSlug) {
            failValidation("cafe", "The cafe for this verification no longer exists.")
        }
        if (!row.email) {
            failValidation("email", "The requester has no email address on file.")
        }
        await tx.insert(notifications).values({
            userId: row.userId,
            type: "verification_approved_email",
            title: "Ownership verification approved",
            message: `Your ownership verification for ${row.cafeName} was approved.`,
            data: {
                verification_id: id,
                cafe_id: row.cafeId,
                cafe_slug: row.cafeSlug,
                recipient: row.email,
            },
            read: false,
        })
        await tx.insert(systemLogs).values(
            auditValues({
                actorId: viewer.id,
                action: "email",
                entityType: "verification",
                entityId: id,
                beforeValue: { status: row.status },
                afterValue: { status: row.status, notified: true },
                metadata: { cafe_id: row.cafeId, user_id: row.userId },
                userAgent: userAgent ?? null,
            }),
        )
        return {
            success: true as const,
            id,
            verification_id: id,
            sent: true as const,
        }
    })
}

export interface MallVerificationView {
    id: string
    cafe_id: string
    submitted_by: string
    verification_type: string
    contract_start_date: string | null
    contract_end_date: string | null
    linked_branch_id: string | null
    notes: string | null
    status: string
    admin_notes: string | null
    reviewed_by: string | null
    reviewed_at: string | null
    created_at: string | null
    updated_at: string | null
    cafe: {
        id: string
        name: string
        slug: string
        thumbnail: string | null
        address_display: string | null
        city_municipality: string | null
        province: string | null
        is_mall_cafe: boolean
        mall_verification_status: string | null
    } | null
    user: {
        id: string
        username: string
        display_name: string
        avatar_url: string | null
    } | null
}

const mallColumns = {
    id: mallCafeVerifications.id,
    cafeId: mallCafeVerifications.cafeId,
    submittedBy: mallCafeVerifications.submittedBy,
    verificationType: mallCafeVerifications.verificationType,
    contractStartDate: mallCafeVerifications.contractStartDate,
    contractEndDate: mallCafeVerifications.contractEndDate,
    linkedBranchId: mallCafeVerifications.linkedBranchId,
    notes: mallCafeVerifications.notes,
    status: mallCafeVerifications.status,
    adminNotes: mallCafeVerifications.adminNotes,
    reviewedBy: mallCafeVerifications.reviewedBy,
    reviewedAt: mallCafeVerifications.reviewedAt,
    createdAt: mallCafeVerifications.createdAt,
    updatedAt: mallCafeVerifications.updatedAt,
    cafeName: cafes.name,
    cafeSlug: cafes.slug,
    cafeThumbnail: cafes.thumbnail,
    cafeAddress: cafes.addressDisplay,
    cafeCity: cafes.cityMunicipality,
    cafeProvince: cafes.province,
    cafeIsMall: cafes.isMallCafe,
    cafeMallStatus: cafes.mallVerificationStatus,
    userName: user.username,
    userDisplayName: user.name,
    userImage: user.image,
} as const

export async function listMallVerifications(viewer: Viewer): Promise<MallVerificationView[]> {
    const conditions: (SQL | undefined)[] = [eq(mallCafeVerifications.status, "pending")]
    const region = regionCondition(viewer)
    if (region) conditions.push(region)
    const rows = await db
        .select(mallColumns)
        .from(mallCafeVerifications)
        .leftJoin(cafes, eq(mallCafeVerifications.cafeId, cafes.id))
        .leftJoin(user, eq(mallCafeVerifications.submittedBy, user.id))
        .where(and(...conditions))
        .orderBy(desc(mallCafeVerifications.createdAt))
    return rows.map((row) => ({
        id: row.id,
        cafe_id: row.cafeId,
        submitted_by: row.submittedBy,
        verification_type: row.verificationType,
        contract_start_date: row.contractStartDate?.toISOString() ?? null,
        contract_end_date: row.contractEndDate?.toISOString() ?? null,
        linked_branch_id: row.linkedBranchId,
        notes: row.notes,
        status: row.status ?? "pending",
        admin_notes: row.adminNotes,
        reviewed_by: row.reviewedBy,
        reviewed_at: row.reviewedAt?.toISOString() ?? null,
        created_at: row.createdAt?.toISOString() ?? null,
        updated_at: row.updatedAt?.toISOString() ?? null,
        cafe: row.cafeName
            ? {
                  id: row.cafeId,
                  name: row.cafeName,
                  slug: row.cafeSlug ?? "",
                  thumbnail: row.cafeThumbnail ?? null,
                  address_display: row.cafeAddress ?? null,
                  city_municipality: row.cafeCity ?? null,
                  province: row.cafeProvince ?? null,
                  is_mall_cafe: row.cafeIsMall ?? false,
                  mall_verification_status: row.cafeMallStatus ?? null,
              }
            : null,
        user: row.userName
            ? {
                  id: row.submittedBy,
                  username: row.userName,
                  display_name: row.userDisplayName ?? "",
                  avatar_url: row.userImage ?? null,
              }
            : null,
    }))
}

export async function getMallVerificationRegion(id: string): Promise<string | null> {
    if (!isUuid(id)) return null
    const [row] = await db
        .select({ region: cafes.region })
        .from(mallCafeVerifications)
        .leftJoin(cafes, eq(mallCafeVerifications.cafeId, cafes.id))
        .where(eq(mallCafeVerifications.id, id))
        .limit(1)
    return row?.region ?? null
}

export async function approveMallVerification(
    viewer: Viewer,
    verificationId: string,
    body: unknown,
    userAgent?: string | null,
) {
    const id = requireUuidParam(verificationId)
    const notes = extractNotes(body)
    return db.transaction(async (tx) => {
        const [verification] = await tx
            .select({
                id: mallCafeVerifications.id,
                cafeId: mallCafeVerifications.cafeId,
                submittedBy: mallCafeVerifications.submittedBy,
                verificationType: mallCafeVerifications.verificationType,
                status: mallCafeVerifications.status,
            })
            .from(mallCafeVerifications)
            .where(eq(mallCafeVerifications.id, id))
            .limit(1)
            .for("update")
        if (!verification) throw new ApiError("not_found")
        const [cafe] = await tx
            .select({ id: cafes.id, name: cafes.name, slug: cafes.slug, region: cafes.region })
            .from(cafes)
            .where(eq(cafes.id, verification.cafeId))
            .limit(1)
            .for("update")
        if (!cafe) throw new ApiError("not_found")
        assertModeratorRegion(viewer, cafe.region)
        if (verification.status !== "pending") {
            failValidation("status", "Only pending mall verifications can be approved.")
        }
        const now = new Date()
        await tx
            .update(mallCafeVerifications)
            .set({
                status: "verified",
                adminNotes: notes,
                reviewedBy: viewer.id,
                reviewedAt: now,
                updatedAt: now,
            })
            .where(eq(mallCafeVerifications.id, id))
        await tx
            .update(cafes)
            .set({ isMallCafe: true, mallVerificationStatus: "verified", updatedAt: now })
            .where(eq(cafes.id, cafe.id))
        await tx.insert(systemLogs).values(
            auditValues({
                actorId: viewer.id,
                action: "approve",
                entityType: "mall_cafe_verification",
                entityId: id,
                beforeValue: { status: verification.status },
                afterValue: {
                    status: "verified",
                    cafe_id: cafe.id,
                    is_mall_cafe: true,
                    mall_verification_status: "verified",
                },
                metadata: { verification_type: verification.verificationType },
                userAgent: userAgent ?? null,
            }),
        )
        await tx.insert(notifications).values({
            userId: verification.submittedBy,
            type: "mall_verification_approved",
            title: "Mall verification approved",
            message: `The mall verification for ${cafe.name} has been approved.`,
            data: { verification_id: id, cafe_id: cafe.id, cafe_slug: cafe.slug, status: "verified" },
            read: false,
        })
        return {
            success: true as const,
            id,
            verification_id: id,
            status: "verified" as const,
            cafe_id: cafe.id,
            user_id: verification.submittedBy,
        }
    })
}

export async function rejectMallVerification(
    viewer: Viewer,
    verificationId: string,
    body: unknown,
    userAgent?: string | null,
) {
    const id = requireUuidParam(verificationId)
    const notes = extractNotes(body)
    return db.transaction(async (tx) => {
        const [verification] = await tx
            .select({
                id: mallCafeVerifications.id,
                cafeId: mallCafeVerifications.cafeId,
                submittedBy: mallCafeVerifications.submittedBy,
                verificationType: mallCafeVerifications.verificationType,
                status: mallCafeVerifications.status,
            })
            .from(mallCafeVerifications)
            .where(eq(mallCafeVerifications.id, id))
            .limit(1)
            .for("update")
        if (!verification) throw new ApiError("not_found")
        const [cafe] = await tx
            .select({ id: cafes.id, name: cafes.name, slug: cafes.slug, region: cafes.region })
            .from(cafes)
            .where(eq(cafes.id, verification.cafeId))
            .limit(1)
        if (!cafe) throw new ApiError("not_found")
        assertModeratorRegion(viewer, cafe.region)
        if (verification.status !== "pending") {
            failValidation("status", "Only pending mall verifications can be rejected.")
        }
        const now = new Date()
        await tx
            .update(mallCafeVerifications)
            .set({
                status: "rejected",
                adminNotes: notes,
                reviewedBy: viewer.id,
                reviewedAt: now,
                updatedAt: now,
            })
            .where(eq(mallCafeVerifications.id, id))
        await tx
            .update(cafes)
            .set({ mallVerificationStatus: "rejected", updatedAt: now })
            .where(eq(cafes.id, cafe.id))
        await tx.insert(systemLogs).values(
            auditValues({
                actorId: viewer.id,
                action: "reject",
                entityType: "mall_cafe_verification",
                entityId: id,
                beforeValue: { status: verification.status },
                afterValue: { status: "rejected", admin_notes: notes },
                metadata: { cafe_id: cafe.id, verification_type: verification.verificationType },
                userAgent: userAgent ?? null,
            }),
        )
        await tx.insert(notifications).values({
            userId: verification.submittedBy,
            type: "mall_verification_rejected",
            title: "Mall verification rejected",
            message: `The mall verification for ${cafe.name} was rejected.${notes ? ` Reason: ${notes}` : ""}`,
            data: { verification_id: id, cafe_id: cafe.id, cafe_slug: cafe.slug, status: "rejected", reason: notes },
            read: false,
        })
        return {
            success: true as const,
            id,
            verification_id: id,
            status: "rejected" as const,
            cafe_id: cafe.id,
            user_id: verification.submittedBy,
        }
    })
}

export interface SuggestionView {
    id: string
    cafe_id: string
    user_id: string
    status: string
    suggested_changes: unknown
    suggested_images: unknown
    admin_notes: string | null
    reviewed_by: string | null
    reviewed_at: string | null
    created_at: string | null
    updated_at: string | null
    cafe: {
        id: string
        name: string
        slug: string
        thumbnail: string | null
    } | null
    author: {
        id: string
        username: string
        display_name: string
        avatar_url: string | null
    } | null
    user: {
        id: string
        username: string
        display_name: string
        avatar_url: string | null
    } | null
}

const suggestionColumns = {
    id: cafeEditSuggestions.id,
    cafeId: cafeEditSuggestions.cafeId,
    userId: cafeEditSuggestions.userId,
    status: cafeEditSuggestions.status,
    suggestedChanges: cafeEditSuggestions.suggestedChanges,
    suggestedImages: cafeEditSuggestions.suggestedImages,
    adminNotes: cafeEditSuggestions.adminNotes,
    reviewedBy: cafeEditSuggestions.reviewedBy,
    reviewedAt: cafeEditSuggestions.reviewedAt,
    createdAt: cafeEditSuggestions.createdAt,
    updatedAt: cafeEditSuggestions.updatedAt,
    cafeName: cafes.name,
    cafeSlug: cafes.slug,
    cafeThumbnail: cafes.thumbnail,
    userName: user.username,
    userDisplayName: user.name,
    userImage: user.image,
} as const

export async function listEditSuggestions(
    viewer: Viewer,
    status?: string,
): Promise<SuggestionView[]> {
    const condition = status ?? "pending"
    const conditions: (SQL | undefined)[] = []
    if (condition !== "all") {
        conditions.push(eq(cafeEditSuggestions.status, condition))
    }
    const region = regionCondition(viewer)
    if (region) conditions.push(region)
    const rows = await db
        .select(suggestionColumns)
        .from(cafeEditSuggestions)
        .leftJoin(cafes, eq(cafeEditSuggestions.cafeId, cafes.id))
        .leftJoin(user, eq(cafeEditSuggestions.userId, user.id))
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(asc(cafeEditSuggestions.createdAt))
    return rows.map((row) => {
        const author = row.userName
            ? {
                  id: row.userId,
                  username: row.userName,
                  display_name: row.userDisplayName ?? "",
                  avatar_url: row.userImage ?? null,
              }
            : null
        return {
            id: row.id,
            cafe_id: row.cafeId,
            user_id: row.userId,
            status: row.status ?? "pending",
            suggested_changes: row.suggestedChanges,
            suggested_images: row.suggestedImages,
            admin_notes: row.adminNotes,
            reviewed_by: row.reviewedBy,
            reviewed_at: row.reviewedAt?.toISOString() ?? null,
            created_at: row.createdAt?.toISOString() ?? null,
            updated_at: row.updatedAt?.toISOString() ?? null,
            cafe: row.cafeName
                ? {
                      id: row.cafeId,
                      name: row.cafeName,
                      slug: row.cafeSlug ?? "",
                      thumbnail: row.cafeThumbnail ?? null,
                  }
                : null,
            author,
            user: author,
        }
    })
}

export async function getEditSuggestionRegion(id: string): Promise<string | null> {
    if (!isUuid(id)) return null
    const [row] = await db
        .select({ region: cafes.region })
        .from(cafeEditSuggestions)
        .leftJoin(cafes, eq(cafeEditSuggestions.cafeId, cafes.id))
        .where(eq(cafeEditSuggestions.id, id))
        .limit(1)
    return row?.region ?? null
}

function mapSuggestedImages(images: unknown): {
    addToGallery: string[]
    removeFromGallery: string[]
    newThumbnail: string | null
} | null {
    if (images === null || images === undefined) return null
    if (typeof images !== "object" || Array.isArray(images)) {
        failValidation("suggested_images", "suggested_images must be an object.")
    }
    const record = images as Record<string, unknown>
    for (const key of Object.keys(record)) {
        if (!IMAGE_CHANGE_FIELDS.has(key)) {
            failValidation(key, `Field "${key}" is not allowed in suggested_images.`)
        }
    }
    const readStringArray = (key: string): string[] => {
        const value = record[key]
        if (value === undefined || value === null) return []
        if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) {
            failValidation(key, `${key} must be an array of strings.`)
        }
        return value as string[]
    }
    const readString = (key: string): string | null => {
        const value = record[key]
        if (value === undefined || value === null) return null
        if (typeof value !== "string") {
            failValidation(key, `${key} must be a string.`)
        }
        return value.trim() ? value : null
    }
    return {
        addToGallery: readStringArray("add_to_gallery"),
        removeFromGallery: readStringArray("remove_from_gallery"),
        newThumbnail: readString("new_thumbnail"),
    }
}

export async function approveEditSuggestion(
    viewer: Viewer,
    suggestionId: string,
    body: unknown,
    userAgent?: string | null,
) {
    const id = requireUuidParam(suggestionId)
    const parsedBody = parseSuggestionDecisionBody(body)
    return db.transaction(async (tx) => {
        const [suggestion] = await tx
            .select({
                id: cafeEditSuggestions.id,
                cafeId: cafeEditSuggestions.cafeId,
                userId: cafeEditSuggestions.userId,
                status: cafeEditSuggestions.status,
                suggestedChanges: cafeEditSuggestions.suggestedChanges,
                suggestedImages: cafeEditSuggestions.suggestedImages,
                adminNotes: cafeEditSuggestions.adminNotes,
            })
            .from(cafeEditSuggestions)
            .where(eq(cafeEditSuggestions.id, id))
            .limit(1)
            .for("update")
        if (!suggestion) throw new ApiError("not_found")
        const [cafe] = await tx
            .select({
                id: cafes.id,
                name: cafes.name,
                slug: cafes.slug,
                region: cafes.region,
                gallery: cafes.gallery,
                thumbnail: cafes.thumbnail,
            })
            .from(cafes)
            .where(eq(cafes.id, suggestion.cafeId))
            .limit(1)
            .for("update")
        if (!cafe) throw new ApiError("not_found")
        assertModeratorRegion(viewer, cafe.region)
        if (suggestion.status !== "pending") {
            failValidation("status", "Suggestion has already been processed.")
        }

        // Validate both the stored suggestion and any override payload against
        // the closed allowlist before writing anything.
        mapAllowedSuggestionChanges(suggestion.suggestedChanges ?? {})
        const applied = mapAllowedSuggestionChanges(
            parsedBody.changes !== undefined
                ? parsedBody.changes
                : (suggestion.suggestedChanges ?? {}),
        )
        const imageChanges = mapSuggestedImages(suggestion.suggestedImages)

        const now = new Date()
        const updateValues: Record<string, unknown> = { ...applied.values }
        if (imageChanges) {
            if (imageChanges.newThumbnail) updateValues.thumbnail = imageChanges.newThumbnail
            if (
                imageChanges.addToGallery.length > 0 ||
                imageChanges.removeFromGallery.length > 0
            ) {
                let gallery = cafe.gallery ?? []
                if (imageChanges.removeFromGallery.length > 0) {
                    gallery = gallery.filter(
                        (image) => !imageChanges.removeFromGallery.includes(image),
                    )
                }
                if (imageChanges.addToGallery.length > 0) {
                    gallery = [...gallery, ...imageChanges.addToGallery]
                }
                updateValues.gallery = gallery.length > 0 ? gallery : null
            }
        }
        updateValues.updatedAt = now
        await tx.update(cafes).set(updateValues).where(eq(cafes.id, cafe.id))
        await tx
            .update(cafeEditSuggestions)
            .set({
                status: "approved",
                adminNotes: parsedBody.notes ?? suggestion.adminNotes,
                reviewedBy: viewer.id,
                reviewedAt: now,
                updatedAt: now,
            })
            .where(eq(cafeEditSuggestions.id, id))
        await tx.insert(systemLogs).values(
            auditValues({
                actorId: viewer.id,
                action: "approve",
                entityType: "cafe_suggestion",
                entityId: id,
                beforeValue: { status: suggestion.status, suggested_changes: suggestion.suggestedChanges },
                afterValue: {
                    status: "approved",
                    cafe_id: cafe.id,
                    applied_fields: applied.fields,
                    applied_values: applied.values,
                },
                metadata: { admin_notes: parsedBody.notes },
                userAgent: userAgent ?? null,
            }),
        )
        await tx.insert(notifications).values({
            userId: suggestion.userId,
            type: "suggestion_approved",
            title: "Suggestion approved",
            message: `Your suggested edit for ${cafe.name} has been approved.`,
            data: {
                suggestion_id: id,
                cafe_id: cafe.id,
                cafe_slug: cafe.slug,
                status: "approved",
                applied_fields: applied.fields,
            },
            read: false,
        })
        return {
            success: true as const,
            id,
            suggestion_id: id,
            status: "approved" as const,
            cafe_id: cafe.id,
            user_id: suggestion.userId,
            applied_fields: applied.fields,
        }
    })
}

export async function rejectEditSuggestion(
    viewer: Viewer,
    suggestionId: string,
    body: unknown,
    userAgent?: string | null,
) {
    const id = requireUuidParam(suggestionId)
    const notes = extractNotes(body)
    return db.transaction(async (tx) => {
        const [suggestion] = await tx
            .select({
                id: cafeEditSuggestions.id,
                cafeId: cafeEditSuggestions.cafeId,
                userId: cafeEditSuggestions.userId,
                status: cafeEditSuggestions.status,
            })
            .from(cafeEditSuggestions)
            .where(eq(cafeEditSuggestions.id, id))
            .limit(1)
            .for("update")
        if (!suggestion) throw new ApiError("not_found")
        const [cafe] = await tx
            .select({ id: cafes.id, name: cafes.name, slug: cafes.slug, region: cafes.region })
            .from(cafes)
            .where(eq(cafes.id, suggestion.cafeId))
            .limit(1)
        if (!cafe) throw new ApiError("not_found")
        assertModeratorRegion(viewer, cafe.region)
        if (suggestion.status !== "pending") {
            failValidation("status", "Suggestion has already been processed.")
        }
        const now = new Date()
        await tx
            .update(cafeEditSuggestions)
            .set({
                status: "rejected",
                adminNotes: notes,
                reviewedBy: viewer.id,
                reviewedAt: now,
                updatedAt: now,
            })
            .where(eq(cafeEditSuggestions.id, id))
        await tx.insert(systemLogs).values(
            auditValues({
                actorId: viewer.id,
                action: "reject",
                entityType: "cafe_suggestion",
                entityId: id,
                beforeValue: { status: suggestion.status },
                afterValue: { status: "rejected", admin_notes: notes },
                metadata: { cafe_id: cafe.id },
                userAgent: userAgent ?? null,
            }),
        )
        await tx.insert(notifications).values({
            userId: suggestion.userId,
            type: "suggestion_rejected",
            title: "Suggestion rejected",
            message: `Your suggested edit for ${cafe.name} was rejected.${notes ? ` Reason: ${notes}` : ""}`,
            data: { suggestion_id: id, cafe_id: cafe.id, cafe_slug: cafe.slug, status: "rejected", reason: notes },
            read: false,
        })
        return {
            success: true as const,
            id,
            suggestion_id: id,
            status: "rejected" as const,
            cafe_id: cafe.id,
            user_id: suggestion.userId,
        }
    })
}

export async function getMenuSuggestionRegion(id: string): Promise<string | null> {
    if (!isUuid(id)) return null
    const [row] = await db
        .select({ region: cafes.region })
        .from(menuItemSuggestions)
        .leftJoin(cafes, eq(menuItemSuggestions.cafeId, cafes.id))
        .where(eq(menuItemSuggestions.id, id))
        .limit(1)
    return row?.region ?? null
}

export async function getMenuSuggestionBatchRegion(batchId: string): Promise<string | null> {
    if (!isUuid(batchId)) return null
    const [row] = await db
        .select({ region: cafes.region })
        .from(menuItemSuggestions)
        .leftJoin(cafes, eq(menuItemSuggestions.cafeId, cafes.id))
        .where(eq(menuItemSuggestions.batchId, batchId))
        .limit(1)
    return row?.region ?? null
}

