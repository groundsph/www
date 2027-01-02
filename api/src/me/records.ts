import { t } from "elysia"
import { and, asc, count, desc, eq, inArray } from "drizzle-orm"
import {
    badgeDefinitions,
    cafeClaims,
    cafeEditSuggestions,
    cafeVisits,
    cafes,
    discountCampaigns,
    discountVouchers,
    mallCafeVerifications,
    menuItemSuggestions,
    ownerVerificationRequests,
    reviews,
    user,
    userBadges,
} from "@/db/schema"
import { getDatabase } from "../db"
import { ApiError } from "../contract/errors"
import { isActiveSupporterRow } from "../supporters"
import { isStaffRole, type Viewer } from "../identity"
import { apiPath } from "../platform"
import {
    buildPage,
    defineList,
    defineSorts,
    keysetAfter,
    keysetOrderBy,
    listQuerySchema,
    parseListQuery,
    type ParsedListQuery,
} from "../query"
import {
    BADGE_NAME,
    earnedBadgeNames,
    type BadgeName,
} from "../manage/badge-rules"
import {
    appStoreAppTransactionRejectionReason,
    appStoreVerificationOptionsFor,
    parseAppStoreAppTransaction,
    type AppStoreAppTransaction,
    type EntitlementOptions,
} from "../entitlements"
import {
    awardBadgeByName,
    type AwardBadgeByNameResult,
} from "./badge-awards"
import type { RouteRegistrar } from "./types"

const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const nullableString = t.Union([t.String(), t.Null()])

const pageSchema = t.Object({
    next_cursor: nullableString,
    has_more: t.Boolean(),
    limit: t.Number(),
})

function requireViewer(viewer: Viewer | null): Viewer {
    if (!viewer) throw new ApiError("unauthenticated")
    return viewer
}

function iso(value: Date | string | null | undefined): string | null {
    if (value === null || value === undefined) return null
    if (value instanceof Date) return value.toISOString()
    const parsed = new Date(value)
    return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString()
}

function newestOldestList() {
    return defineList({
        sorts: defineSorts({
            newest: { direction: "desc" },
            oldest: { direction: "asc" },
        }),
        defaultSort: "newest",
        defaultLimit: 20,
        maxLimit: 100,
    })
}

const SUBMISSIONS_LIST = newestOldestList()
const SUGGESTIONS_LIST = newestOldestList()
const MENU_SUGGESTIONS_LIST = newestOldestList()
const CLAIMS_LIST = newestOldestList()
const VOUCHERS_LIST = newestOldestList()
const BADGES_LIST = defineList({
    sorts: defineSorts({
        awarded: { direction: "desc" },
        oldest: { direction: "asc" },
    }),
    defaultSort: "awarded",
    defaultLimit: 50,
    maxLimit: 100,
})

const cafeRefSchema = t.Object({
    id: t.String(),
    name: t.String(),
    slug: t.String(),
    thumbnail: nullableString,
})

const submissionSchema = t.Object({
    id: t.String(),
    name: t.String(),
    slug: t.String(),
    thumbnail: nullableString,
    created_at: nullableString,
    city_municipality: t.String(),
    province: t.String(),
})

const submissionListResponseSchema = t.Object({
    data: t.Array(submissionSchema),
    page: pageSchema,
})

const editSuggestionSchema = t.Object({
    id: t.String(),
    cafe_id: t.String(),
    user_id: t.String(),
    status: t.String(),
    suggested_changes: t.Any(),
    suggested_images: t.Any(),
    admin_notes: nullableString,
    created_at: nullableString,
    updated_at: nullableString,
    reviewed_at: nullableString,
    reviewed_by: nullableString,
    cafe: t.Union([cafeRefSchema, t.Null()]),
})

const editSuggestionListResponseSchema = t.Object({
    data: t.Array(editSuggestionSchema),
    page: pageSchema,
})

const menuSuggestionSchema = t.Object({
    id: t.String(),
    cafe_id: t.String(),
    user_id: t.String(),
    type: t.String(),
    target_item_id: nullableString,
    suggested_data: t.Any(),
    status: t.String(),
    batch_id: nullableString,
    admin_notes: nullableString,
    reviewed_by: nullableString,
    reviewed_at: nullableString,
    created_at: nullableString,
    updated_at: nullableString,
    cafe: t.Union([cafeRefSchema, t.Null()]),
})

const menuSuggestionListResponseSchema = t.Object({
    data: t.Array(menuSuggestionSchema),
    page: pageSchema,
})

// Proof document paths stay off this surface: proofs are readable only through
// a short-lived signed address issued to staff. A claimant sees status only.
const claimFields = {
    id: t.String(),
    cafe_id: t.String(),
    user_id: t.String(),
    status: t.String(),
    proof_text: t.String(),
    admin_notes: nullableString,
    reviewed_by: nullableString,
    reviewed_at: nullableString,
    created_at: nullableString,
    cafe: t.Union([cafeRefSchema, t.Null()]),
}
const claimSchema = t.Object(claimFields)

const claimListResponseSchema = t.Object({
    data: t.Array(claimSchema),
    page: pageSchema,
})

const claimDetailResponseSchema = t.Object({
    ...claimFields,
    claim: claimSchema,
})

const verificationFields = {
    id: t.String(),
    cafe_id: t.String(),
    user_id: t.String(),
    verification_type: t.String(),
    notes: nullableString,
    status: t.String(),
    admin_notes: nullableString,
    reviewed_by: nullableString,
    reviewed_at: nullableString,
    created_at: nullableString,
    cafe: t.Union([cafeRefSchema, t.Null()]),
}
const verificationSchema = t.Object(verificationFields)

const verificationDetailResponseSchema = t.Object({
    ...verificationFields,
    verification: verificationSchema,
})

const mallCafeSchema = t.Object({
    id: t.String(),
    name: t.String(),
    slug: t.String(),
    thumbnail: nullableString,
    address_display: nullableString,
    city_municipality: nullableString,
    province: nullableString,
    is_mall_cafe: t.Union([t.Boolean(), t.Null()]),
    mall_verification_status: nullableString,
})

const mallVerificationFields = {
    id: t.String(),
    cafe_id: t.String(),
    submitted_by: t.String(),
    verification_type: t.String(),
    contract_start_date: nullableString,
    contract_end_date: nullableString,
    linked_branch_id: nullableString,
    notes: nullableString,
    status: t.String(),
    reviewed_by: nullableString,
    reviewed_at: nullableString,
    admin_notes: nullableString,
    created_at: nullableString,
    updated_at: nullableString,
    cafe: t.Union([mallCafeSchema, t.Null()]),
    submitted_by_user: t.Union([
        t.Object({
            id: t.String(),
            username: nullableString,
            display_name: t.String(),
            avatar_url: nullableString,
            is_supporter: t.Optional(t.Boolean()),
        }),
        t.Null(),
    ]),
    linked_branch: t.Union([
        t.Object({
            id: t.String(),
            name: t.String(),
            slug: t.String(),
        }),
        t.Null(),
    ]),
}
const mallVerificationSchema = t.Object(mallVerificationFields)
const mallVerificationResponseSchema = t.Object({
    success: t.Boolean(),
    ...mallVerificationFields,
    verification: mallVerificationSchema,
})

const voucherCafeSchema = t.Object({
    id: t.String(),
    name: t.String(),
    slug: t.String(),
    thumbnail: nullableString,
})

const voucherCampaignSchema = t.Object({
    id: t.String(),
    name: t.String(),
    description: nullableString,
    discount_type: t.String(),
    discount_value: t.Number(),
    free_item_name: nullableString,
    cafe_id: t.String(),
    cafe_name: t.String(),
    cafe_slug: t.String(),
    cafe_thumbnail: nullableString,
    start_date: t.String(),
    end_date: t.String(),
    terms_and_conditions: nullableString,
    image_url: nullableString,
})

const voucherSchema = t.Object({
    id: t.String(),
    campaign_id: t.String(),
    code: t.String(),
    user_id: nullableString,
    status: t.String(),
    claimed_at: nullableString,
    redeemed_at: nullableString,
    redeemed_by_cafe_id: nullableString,
    redemption_notes: nullableString,
    expires_at: nullableString,
    created_at: nullableString,
    updated_at: nullableString,
    cafe: voucherCafeSchema,
    campaign: voucherCampaignSchema,
})

const voucherListResponseSchema = t.Object({
    data: t.Array(voucherSchema),
    page: pageSchema,
})

const badgeDefinitionSchema = t.Object({
    id: t.String(),
    name: t.String(),
    description: t.String(),
    image_url: t.String(),
    category: t.String(),
    rarity: t.String(),
    metadata: t.Any(),
    created_at: nullableString,
})

const badgeAssignmentSchema = t.Object({
    id: t.String(),
    user_id: t.String(),
    badge_id: t.String(),
    awarded_at: nullableString,
    evidence_url: nullableString,
    badge: t.Union([badgeDefinitionSchema, t.Null()]),
})

const badgeListResponseSchema = t.Object({
    data: t.Array(badgeAssignmentSchema),
    badges: t.Array(badgeAssignmentSchema),
    page: pageSchema,
    awarded_badges: t.Array(t.String()),
})

const badgeAwardResponseSchema = t.Object({
    badge: badgeDefinitionSchema,
    awarded: t.Boolean(),
    awarded_at: nullableString,
})

const iosTesterBodySchema = t.Object({
    signed_app_transaction: t.String({ minLength: 1, maxLength: 16384 }),
})

const regionResponseSchema = t.Object({
    region: nullableString,
    preferred_region: nullableString,
})

async function listSubmissions(userId: string, parsed: ParsedListQuery) {
    const db = getDatabase()
    const rows = await db
        .select({
            id: cafes.id,
            name: cafes.name,
            slug: cafes.slug,
            thumbnail: cafes.thumbnail,
            createdAt: cafes.createdAt,
            cityMunicipality: cafes.cityMunicipality,
            province: cafes.province,
        })
        .from(cafes)
        .where(
            and(
                eq(cafes.contributorId, userId),
                eq(cafes.isPublished, false),
                parsed.cursor
                    ? keysetAfter(cafes.createdAt, cafes.id, parsed.cursor)
                    : undefined,
            ),
        )
        .orderBy(
            ...keysetOrderBy(cafes.createdAt, cafes.id, parsed.direction),
        )
        .limit(parsed.limit + 1)

    const page = buildPage(rows, parsed.limit, (row) => ({
        sort: parsed.sort,
        direction: parsed.direction,
        value: iso(row.createdAt) ?? "",
        id: row.id,
    }))
    return {
        data: page.data.map((row) => ({
            id: row.id,
            name: row.name,
            slug: row.slug,
            thumbnail: row.thumbnail ?? null,
            created_at: iso(row.createdAt),
            city_municipality: row.cityMunicipality,
            province: row.province,
        })),
        page: page.page,
    }
}

async function listEditSuggestions(userId: string, parsed: ParsedListQuery) {
    const db = getDatabase()
    const rows = await db
        .select({
            id: cafeEditSuggestions.id,
            cafeId: cafeEditSuggestions.cafeId,
            userId: cafeEditSuggestions.userId,
            status: cafeEditSuggestions.status,
            suggestedChanges: cafeEditSuggestions.suggestedChanges,
            suggestedImages: cafeEditSuggestions.suggestedImages,
            adminNotes: cafeEditSuggestions.adminNotes,
            createdAt: cafeEditSuggestions.createdAt,
            updatedAt: cafeEditSuggestions.updatedAt,
            reviewedAt: cafeEditSuggestions.reviewedAt,
            reviewedBy: cafeEditSuggestions.reviewedBy,
            cafeName: cafes.name,
            cafeSlug: cafes.slug,
            cafeThumbnail: cafes.thumbnail,
        })
        .from(cafeEditSuggestions)
        .leftJoin(cafes, eq(cafeEditSuggestions.cafeId, cafes.id))
        .where(
            and(
                eq(cafeEditSuggestions.userId, userId),
                parsed.cursor
                    ? keysetAfter(
                          cafeEditSuggestions.createdAt,
                          cafeEditSuggestions.id,
                          parsed.cursor,
                      )
                    : undefined,
            ),
        )
        .orderBy(
            ...keysetOrderBy(
                cafeEditSuggestions.createdAt,
                cafeEditSuggestions.id,
                parsed.direction,
            ),
        )
        .limit(parsed.limit + 1)

    const page = buildPage(rows, parsed.limit, (row) => ({
        sort: parsed.sort,
        direction: parsed.direction,
        value: iso(row.createdAt) ?? "",
        id: row.id,
    }))
    return {
        data: page.data.map((row) => ({
            id: row.id,
            cafe_id: row.cafeId,
            user_id: row.userId,
            status: row.status ?? "pending",
            suggested_changes: row.suggestedChanges,
            suggested_images: row.suggestedImages,
            admin_notes: row.adminNotes,
            created_at: iso(row.createdAt),
            updated_at: iso(row.updatedAt),
            reviewed_at: iso(row.reviewedAt),
            reviewed_by: row.reviewedBy,
            cafe: row.cafeName
                ? {
                      id: row.cafeId,
                      name: row.cafeName,
                      slug: row.cafeSlug ?? "",
                      thumbnail: row.cafeThumbnail ?? null,
                  }
                : null,
        })),
        page: page.page,
    }
}

async function listMenuSuggestions(userId: string, parsed: ParsedListQuery) {
    const db = getDatabase()
    const rows = await db
        .select({
            id: menuItemSuggestions.id,
            cafeId: menuItemSuggestions.cafeId,
            userId: menuItemSuggestions.userId,
            type: menuItemSuggestions.type,
            targetItemId: menuItemSuggestions.targetItemId,
            suggestedData: menuItemSuggestions.suggestedData,
            status: menuItemSuggestions.status,
            batchId: menuItemSuggestions.batchId,
            adminNotes: menuItemSuggestions.adminNotes,
            reviewedBy: menuItemSuggestions.reviewedBy,
            reviewedAt: menuItemSuggestions.reviewedAt,
            createdAt: menuItemSuggestions.createdAt,
            updatedAt: menuItemSuggestions.updatedAt,
            cafeName: cafes.name,
            cafeSlug: cafes.slug,
            cafeThumbnail: cafes.thumbnail,
        })
        .from(menuItemSuggestions)
        .leftJoin(cafes, eq(menuItemSuggestions.cafeId, cafes.id))
        .where(
            and(
                eq(menuItemSuggestions.userId, userId),
                parsed.cursor
                    ? keysetAfter(
                          menuItemSuggestions.createdAt,
                          menuItemSuggestions.id,
                          parsed.cursor,
                      )
                    : undefined,
            ),
        )
        .orderBy(
            ...keysetOrderBy(
                menuItemSuggestions.createdAt,
                menuItemSuggestions.id,
                parsed.direction,
            ),
        )
        .limit(parsed.limit + 1)

    const page = buildPage(rows, parsed.limit, (row) => ({
        sort: parsed.sort,
        direction: parsed.direction,
        value: iso(row.createdAt) ?? "",
        id: row.id,
    }))
    return {
        data: page.data.map((row) => ({
            id: row.id,
            cafe_id: row.cafeId,
            user_id: row.userId,
            type: row.type,
            target_item_id: row.targetItemId,
            suggested_data: row.suggestedData,
            status: row.status ?? "pending",
            batch_id: row.batchId,
            admin_notes: row.adminNotes,
            reviewed_by: row.reviewedBy,
            reviewed_at: iso(row.reviewedAt),
            created_at: iso(row.createdAt),
            updated_at: iso(row.updatedAt),
            cafe: row.cafeName
                ? {
                      id: row.cafeId,
                      name: row.cafeName,
                      slug: row.cafeSlug ?? "",
                      thumbnail: row.cafeThumbnail ?? null,
                  }
                : null,
        })),
        page: page.page,
    }
}

interface ClaimRow {
    id: string
    cafeId: string
    userId: string
    status: string | null
    proofText: string
    adminNotes: string | null
    reviewedBy: string | null
    reviewedAt: Date | null
    createdAt: Date | null
    cafeName?: string | null
    cafeSlug?: string | null
    cafeThumbnail?: string | null
}

function mapClaim(row: ClaimRow) {
    return {
        id: row.id,
        cafe_id: row.cafeId,
        user_id: row.userId,
        status: row.status ?? "pending",
        proof_text: row.proofText,
        admin_notes: row.adminNotes,
        reviewed_by: row.reviewedBy,
        reviewed_at: iso(row.reviewedAt),
        created_at: iso(row.createdAt),
        cafe:
            row.cafeName !== undefined && row.cafeName !== null
                ? {
                      id: row.cafeId,
                      name: row.cafeName,
                      slug: row.cafeSlug ?? "",
                      thumbnail: row.cafeThumbnail ?? null,
                  }
                : null,
    }
}

async function listClaims(userId: string, parsed: ParsedListQuery) {
    const db = getDatabase()
    const rows = await db
        .select({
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
        })
        .from(cafeClaims)
        .leftJoin(cafes, eq(cafeClaims.cafeId, cafes.id))
        .where(
            and(
                eq(cafeClaims.userId, userId),
                parsed.cursor
                    ? keysetAfter(cafeClaims.createdAt, cafeClaims.id, parsed.cursor)
                    : undefined,
            ),
        )
        .orderBy(
            ...keysetOrderBy(cafeClaims.createdAt, cafeClaims.id, parsed.direction),
        )
        .limit(parsed.limit + 1)

    const page = buildPage(rows, parsed.limit, (row) => ({
        sort: parsed.sort,
        direction: parsed.direction,
        value: iso(row.createdAt) ?? "",
        id: row.id,
    }))
    return {
        data: page.data.map((row) => mapClaim(row as ClaimRow)),
        page: page.page,
    }
}

async function resolveCafeBySlug(slug: string) {
    const trimmed = slug.trim()
    if (trimmed.length === 0) throw new ApiError("not_found")
    const db = getDatabase()
    const [cafe] = await db
        .select({
            id: cafes.id,
            name: cafes.name,
            slug: cafes.slug,
            thumbnail: cafes.thumbnail,
            addressDisplay: cafes.addressDisplay,
            cityMunicipality: cafes.cityMunicipality,
            province: cafes.province,
            isMallCafe: cafes.isMallCafe,
            mallVerificationStatus: cafes.mallVerificationStatus,
        })
        .from(cafes)
        .where(eq(cafes.slug, trimmed))
        .limit(1)
    if (!cafe) throw new ApiError("not_found")
    return cafe
}

async function claimForCafe(viewer: Viewer, slug: string) {
    const cafe = await resolveCafeBySlug(slug)
    const db = getDatabase()
    const conditions = [eq(cafeClaims.cafeId, cafe.id)]
    if (!isStaffRole(viewer.role)) {
        conditions.push(eq(cafeClaims.userId, viewer.id))
    }
    const [row] = await db
        .select({
            id: cafeClaims.id,
            cafeId: cafeClaims.cafeId,
            userId: cafeClaims.userId,
            status: cafeClaims.status,
            proofText: cafeClaims.proofText,
            adminNotes: cafeClaims.adminNotes,
            reviewedBy: cafeClaims.reviewedBy,
            reviewedAt: cafeClaims.reviewedAt,
            createdAt: cafeClaims.createdAt,
        })
        .from(cafeClaims)
        .where(and(...conditions))
        .orderBy(desc(cafeClaims.createdAt), desc(cafeClaims.id))
        .limit(1)
    if (!row) throw new ApiError("not_found")
    const base = mapClaim({
        ...row,
        cafeName: cafe.name,
        cafeSlug: cafe.slug,
        cafeThumbnail: cafe.thumbnail,
    })
    return { ...base, claim: base }
}

interface VerificationRow {
    id: string
    cafeId: string
    userId: string
    verificationType: string
    notes: string | null
    status: string | null
    adminNotes: string | null
    reviewedBy: string | null
    reviewedAt: Date | null
    createdAt: Date | null
}

function mapVerification(row: VerificationRow, cafe: {
    id: string
    name: string
    slug: string
    thumbnail: string | null
}) {
    return {
        id: row.id,
        cafe_id: row.cafeId,
        user_id: row.userId,
        verification_type: row.verificationType,
        notes: row.notes,
        status: row.status ?? "pending",
        admin_notes: row.adminNotes,
        reviewed_by: row.reviewedBy,
        reviewed_at: iso(row.reviewedAt),
        created_at: iso(row.createdAt),
        cafe: {
            id: cafe.id,
            name: cafe.name,
            slug: cafe.slug,
            thumbnail: cafe.thumbnail ?? null,
        },
    }
}

async function verificationForCafe(viewer: Viewer, slug: string) {
    const cafe = await resolveCafeBySlug(slug)
    const db = getDatabase()
    const conditions = [eq(ownerVerificationRequests.cafeId, cafe.id)]
    if (!isStaffRole(viewer.role)) {
        conditions.push(eq(ownerVerificationRequests.userId, viewer.id))
    }
    const [row] = await db
        .select({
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
        })
        .from(ownerVerificationRequests)
        .where(and(...conditions))
        .orderBy(desc(ownerVerificationRequests.createdAt), desc(ownerVerificationRequests.id))
        .limit(1)
    if (!row) throw new ApiError("not_found")
    const base = mapVerification(row, cafe)
    return { ...base, verification: base }
}

async function mallVerificationForCafe(viewer: Viewer, slug: string) {
    const cafe = await resolveCafeBySlug(slug)
    const db = getDatabase()
    const conditions = [eq(mallCafeVerifications.cafeId, cafe.id)]
    if (!isStaffRole(viewer.role)) {
        conditions.push(eq(mallCafeVerifications.submittedBy, viewer.id))
    }
    const [row] = await db
        .select({
            id: mallCafeVerifications.id,
            cafeId: mallCafeVerifications.cafeId,
            submittedBy: mallCafeVerifications.submittedBy,
            verificationType: mallCafeVerifications.verificationType,
            contractStartDate: mallCafeVerifications.contractStartDate,
            contractEndDate: mallCafeVerifications.contractEndDate,
            linkedBranchId: mallCafeVerifications.linkedBranchId,
            notes: mallCafeVerifications.notes,
            status: mallCafeVerifications.status,
            reviewedBy: mallCafeVerifications.reviewedBy,
            reviewedAt: mallCafeVerifications.reviewedAt,
            adminNotes: mallCafeVerifications.adminNotes,
            createdAt: mallCafeVerifications.createdAt,
            updatedAt: mallCafeVerifications.updatedAt,
            submitterId: user.id,
            submitterUsername: user.username,
            submitterName: user.name,
            submitterAvatar: user.image,
            submitterIsSupporter: user.isSupporter,
            submitterSupporterExpiresAt: user.supporterExpiresAt,
        })
        .from(mallCafeVerifications)
        .leftJoin(user, eq(mallCafeVerifications.submittedBy, user.id))
        .where(and(...conditions))
        .orderBy(desc(mallCafeVerifications.createdAt), desc(mallCafeVerifications.id))
        .limit(1)
    if (!row) throw new ApiError("not_found")

    let linkedBranch: { id: string; name: string; slug: string } | null = null
    if (row.linkedBranchId) {
        const [branch] = await db
            .select({ id: cafes.id, name: cafes.name, slug: cafes.slug })
            .from(cafes)
            .where(eq(cafes.id, row.linkedBranchId))
            .limit(1)
        linkedBranch = branch ?? null
    }

    const base = {
        id: row.id,
        cafe_id: row.cafeId,
        submitted_by: row.submittedBy,
        verification_type: row.verificationType,
        contract_start_date: iso(row.contractStartDate),
        contract_end_date: iso(row.contractEndDate),
        linked_branch_id: row.linkedBranchId,
        notes: row.notes,
        status: row.status ?? "pending",
        reviewed_by: row.reviewedBy,
        reviewed_at: iso(row.reviewedAt),
        admin_notes: row.adminNotes,
        created_at: iso(row.createdAt),
        updated_at: iso(row.updatedAt),
        cafe: {
            id: cafe.id,
            name: cafe.name,
            slug: cafe.slug,
            thumbnail: cafe.thumbnail ?? null,
            address_display: cafe.addressDisplay ?? null,
            city_municipality: cafe.cityMunicipality ?? null,
            province: cafe.province ?? null,
            is_mall_cafe: cafe.isMallCafe ?? null,
            mall_verification_status: cafe.mallVerificationStatus ?? null,
        },
        submitted_by_user: row.submitterId
            ? {
                  id: row.submitterId,
                  username: row.submitterUsername ?? null,
                  display_name: row.submitterName ?? "",
                  avatar_url: row.submitterAvatar ?? null,
                  is_supporter: isActiveSupporterRow(
                      row,
                      new Date(),
                      "submitter",
                  ),
              }
            : null,
        linked_branch: linkedBranch,
    }
    return { success: true, ...base, verification: base }
}

async function listVouchers(userId: string, parsed: ParsedListQuery) {
    const db = getDatabase()
    const rows = await db
        .select({
            id: discountVouchers.id,
            campaignId: discountVouchers.campaignId,
            code: discountVouchers.code,
            userId: discountVouchers.userId,
            status: discountVouchers.status,
            claimedAt: discountVouchers.claimedAt,
            redeemedAt: discountVouchers.redeemedAt,
            redeemedByCafeId: discountVouchers.redeemedByCafeId,
            redemptionNotes: discountVouchers.redemptionNotes,
            expiresAt: discountVouchers.expiresAt,
            createdAt: discountVouchers.createdAt,
            updatedAt: discountVouchers.updatedAt,
            campaignName: discountCampaigns.name,
            discountType: discountCampaigns.discountType,
            discountValue: discountCampaigns.discountValue,
            freeItemName: discountCampaigns.freeItemName,
            campaignDescription: discountCampaigns.description,
            startDate: discountCampaigns.startDate,
            endDate: discountCampaigns.endDate,
            termsAndConditions: discountCampaigns.termsAndConditions,
            imageUrl: discountCampaigns.imageUrl,
            cafeId: cafes.id,
            cafeName: cafes.name,
            cafeSlug: cafes.slug,
            cafeThumbnail: cafes.thumbnail,
        })
        .from(discountVouchers)
        .innerJoin(
            discountCampaigns,
            eq(discountVouchers.campaignId, discountCampaigns.id),
        )
        .innerJoin(cafes, eq(discountCampaigns.cafeId, cafes.id))
        .where(
            and(
                eq(discountVouchers.userId, userId),
                inArray(discountVouchers.status, ["claimed", "redeemed"]),
                parsed.cursor
                    ? keysetAfter(
                          discountVouchers.claimedAt,
                          discountVouchers.id,
                          parsed.cursor,
                      )
                    : undefined,
            ),
        )
        .orderBy(
            ...keysetOrderBy(
                discountVouchers.claimedAt,
                discountVouchers.id,
                parsed.direction,
            ),
        )
        .limit(parsed.limit + 1)

    const page = buildPage(rows, parsed.limit, (row) => ({
        sort: parsed.sort,
        direction: parsed.direction,
        value: iso(row.claimedAt) ?? "",
        id: row.id,
    }))
    return {
        data: page.data.map((row) => ({
            id: row.id,
            campaign_id: row.campaignId,
            code: row.code,
            user_id: row.userId,
            status: row.status ?? "claimed",
            claimed_at: iso(row.claimedAt),
            redeemed_at: iso(row.redeemedAt),
            redeemed_by_cafe_id: row.redeemedByCafeId,
            redemption_notes: row.redemptionNotes,
            expires_at: iso(row.expiresAt),
            created_at: iso(row.createdAt),
            updated_at: iso(row.updatedAt),
            cafe: {
                id: row.cafeId,
                name: row.cafeName,
                slug: row.cafeSlug,
                thumbnail: row.cafeThumbnail ?? null,
            },
            campaign: {
                id: row.campaignId,
                name: row.campaignName,
                description: row.campaignDescription,
                discount_type: row.discountType,
                discount_value: row.discountValue,
                free_item_name: row.freeItemName,
                cafe_id: row.cafeId,
                cafe_name: row.cafeName,
                cafe_slug: row.cafeSlug,
                cafe_thumbnail: row.cafeThumbnail ?? null,
                start_date: iso(row.startDate) ?? "",
                end_date: iso(row.endDate) ?? "",
                terms_and_conditions: row.termsAndConditions,
                image_url: row.imageUrl,
            },
        })),
        page: page.page,
    }
}

async function preferredRegion(userId: string): Promise<string | null> {
    const db = getDatabase()
    const [row] = await db
        .select({ region: cafes.region, visitCount: count() })
        .from(cafeVisits)
        .innerJoin(cafes, eq(cafeVisits.cafeId, cafes.id))
        .where(eq(cafeVisits.userId, userId))
        .groupBy(cafes.region)
        .orderBy(desc(count()))
        .limit(1)
    return row?.region ?? null
}

/**
 * The System's `checkMyBadges` self-heal sweep, duplicated here (ADR 0004):
 * evaluate the badge families for this user and award any missing definition.
 */
async function runBadgeSweep(userId: string): Promise<string[]> {
    const db = getDatabase()
    const [scoutRow] = await db
        .select({ value: count() })
        .from(cafes)
        .where(
            and(eq(cafes.contributorId, userId), eq(cafes.isPublished, true)),
        )
    const [reviewRow] = await db
        .select({ value: count() })
        .from(reviews)
        .where(and(eq(reviews.userId, userId), eq(reviews.status, "published")))
    const [userRow] = await db
        .select({ isSupporter: user.isSupporter, passport: user.passport })
        .from(user)
        .where(eq(user.id, userId))
        .limit(1)

    const visitRows = await db
        .select({ cafeId: cafeVisits.cafeId, value: count() })
        .from(cafeVisits)
        .where(eq(cafeVisits.userId, userId))
        .groupBy(cafeVisits.cafeId)
    const maxVisitsAtOneCafe = visitRows.reduce(
        (max, row) => Math.max(max, Number(row.value ?? 0)),
        0,
    )

    const visitRegions = await db
        .selectDistinct({ region: cafes.region })
        .from(cafeVisits)
        .innerJoin(cafes, eq(cafeVisits.cafeId, cafes.id))
        .where(eq(cafeVisits.userId, userId))
    const reviewRegions = await db
        .selectDistinct({ region: cafes.region })
        .from(reviews)
        .innerJoin(cafes, eq(reviews.cafeId, cafes.id))
        .where(and(eq(reviews.userId, userId), eq(reviews.status, "published")))

    const passport = userRow?.passport as { visited_ids?: unknown } | null
    const visitedIds = Array.isArray(passport?.visited_ids)
        ? passport.visited_ids.filter(
              (value): value is string =>
                  typeof value === "string" && UUID_RE.test(value),
          )
        : []
    let passportRegions: Array<{ region: string }> = []
    if (visitedIds.length > 0) {
        passportRegions = await db
            .selectDistinct({ region: cafes.region })
            .from(cafes)
            .where(inArray(cafes.id, visitedIds))
    }

    const visitedRegions = [
        ...visitRegions.map((row) => row.region),
        ...reviewRegions.map((row) => row.region),
        ...passportRegions.map((row) => row.region),
    ]

    const earned = earnedBadgeNames({
        scoutCount: Number(scoutRow?.value ?? 0),
        reviewCount: Number(reviewRow?.value ?? 0),
        isSupporter: Boolean(userRow?.isSupporter),
        maxVisitsAtOneCafe,
        visitedRegions,
    })

    const awarded: string[] = []
    for (const name of earned) {
        const result = await awardBadgeByName(userId, name)
        if (result.ok && result.awarded) awarded.push(name)
    }
    return awarded
}

async function listBadges(userId: string, parsed: ParsedListQuery) {
    const awarded = await runBadgeSweep(userId)
    const db = getDatabase()
    const sortColumn = userBadges.awardedAt
    const rows = await db
        .select({
            id: userBadges.id,
            userId: userBadges.userId,
            badgeId: userBadges.badgeId,
            awardedAt: userBadges.awardedAt,
            evidenceUrl: userBadges.evidenceUrl,
            badge: badgeDefinitions,
        })
        .from(userBadges)
        .leftJoin(badgeDefinitions, eq(userBadges.badgeId, badgeDefinitions.id))
        .where(
            and(
                eq(userBadges.userId, userId),
                parsed.cursor
                    ? keysetAfter(sortColumn, userBadges.id, parsed.cursor, parsed.direction)
                    : undefined,
            ),
        )
        .orderBy(...keysetOrderBy(sortColumn, userBadges.id, parsed.direction))
        .limit(parsed.limit + 1)

    const page = buildPage(rows, parsed.limit, (row) => ({
        sort: parsed.sort,
        direction: parsed.direction,
        value: iso(row.awardedAt) ?? "",
        id: row.id,
    }))
    const data = page.data.map((row) => ({
        id: row.id,
        user_id: row.userId,
        badge_id: row.badgeId,
        awarded_at: iso(row.awardedAt),
        evidence_url: row.evidenceUrl,
        badge: row.badge
            ? {
                  id: row.badge.id,
                  name: row.badge.name,
                  description: row.badge.description,
                  image_url: row.badge.imageUrl,
                  category: row.badge.category,
                  rarity: row.badge.rarity,
                  metadata: row.badge.metadata,
                  created_at: iso(row.badge.createdAt),
              }
            : null,
    }))
    return {
        data,
        badges: data,
        page: page.page,
        awarded_badges: awarded,
    }
}

function toBadgeAwardResponse(
    result: AwardBadgeByNameResult,
    name: BadgeName,
) {
    if (!result.ok) {
        throw new ApiError("internal_error", {
            message: `The ${name} badge definition is missing.`,
        })
    }
    return {
        badge: {
            id: result.badge.id,
            name: result.badge.name,
            description: result.badge.description,
            image_url: result.badge.imageUrl,
            category: result.badge.category,
            rarity: result.badge.rarity,
            metadata: result.badge.metadata,
            created_at: iso(result.badge.createdAt),
        },
        awarded: result.awarded,
        awarded_at: iso(result.awardedAt),
    }
}

export function registerRecordRoutes(
    app: RouteRegistrar,
    options: EntitlementOptions = {},
) {
    const appStoreVerificationOptions = appStoreVerificationOptionsFor(options)

    app.get(
        apiPath("/me/submissions"),
        async ({
            viewer,
            query,
        }: {
            viewer: Viewer | null
            query: Record<string, unknown>
        }) => {
            const current = requireViewer(viewer)
            const parsed = parseListQuery(query, SUBMISSIONS_LIST)
            return listSubmissions(current.id, parsed)
        },
        {
            query: listQuerySchema({ list: SUBMISSIONS_LIST }),
            response: { 200: submissionListResponseSchema },
            auth: "session",
            detail: {
                tags: ["me"],
                summary: "The caller's pending cafe submissions",
            },
        },
    )

    app.get(
        apiPath("/me/suggestions"),
        async ({
            viewer,
            query,
        }: {
            viewer: Viewer | null
            query: Record<string, unknown>
        }) => {
            const current = requireViewer(viewer)
            const parsed = parseListQuery(query, SUGGESTIONS_LIST)
            return listEditSuggestions(current.id, parsed)
        },
        {
            query: listQuerySchema({ list: SUGGESTIONS_LIST }),
            response: { 200: editSuggestionListResponseSchema },
            auth: "session",
            detail: {
                tags: ["me"],
                summary: "The caller's cafe edit suggestions",
            },
        },
    )

    app.get(
        apiPath("/me/menu-suggestions"),
        async ({
            viewer,
            query,
        }: {
            viewer: Viewer | null
            query: Record<string, unknown>
        }) => {
            const current = requireViewer(viewer)
            const parsed = parseListQuery(query, MENU_SUGGESTIONS_LIST)
            return listMenuSuggestions(current.id, parsed)
        },
        {
            query: listQuerySchema({ list: MENU_SUGGESTIONS_LIST }),
            response: { 200: menuSuggestionListResponseSchema },
            auth: "session",
            detail: {
                tags: ["me"],
                summary: "The caller's menu item suggestions",
            },
        },
    )

    app.get(
        apiPath("/me/claims"),
        async ({
            viewer,
            query,
        }: {
            viewer: Viewer | null
            query: Record<string, unknown>
        }) => {
            const current = requireViewer(viewer)
            const parsed = parseListQuery(query, CLAIMS_LIST)
            return listClaims(current.id, parsed)
        },
        {
            query: listQuerySchema({ list: CLAIMS_LIST }),
            response: { 200: claimListResponseSchema },
            auth: "session",
            detail: {
                tags: ["me"],
                summary: "The caller's ownership claims",
            },
        },
    )

    app.get(
        apiPath("/me/claims/cafe/:slug"),
        async ({
            viewer,
            params,
        }: {
            viewer: Viewer | null
            params: { slug: string }
        }) => {
            const current = requireViewer(viewer)
            return claimForCafe(current, params.slug)
        },
        {
            params: t.Object({ slug: t.String({ minLength: 1, maxLength: 255 }) }),
            response: { 200: claimDetailResponseSchema },
            auth: "session",
            detail: {
                tags: ["me"],
                summary: "The caller's claim status for a cafe",
            },
        },
    )

    app.get(
        apiPath("/me/verifications/:slug"),
        async ({
            viewer,
            params,
        }: {
            viewer: Viewer | null
            params: { slug: string }
        }) => {
            const current = requireViewer(viewer)
            return verificationForCafe(current, params.slug)
        },
        {
            params: t.Object({ slug: t.String({ minLength: 1, maxLength: 255 }) }),
            response: { 200: verificationDetailResponseSchema },
            auth: "session",
            detail: {
                tags: ["me"],
                summary: "The caller's verification status for a cafe",
            },
        },
    )

    app.get(
        apiPath("/me/mall-verifications/:slug"),
        async ({
            viewer,
            params,
        }: {
            viewer: Viewer | null
            params: { slug: string }
        }) => {
            const current = requireViewer(viewer)
            return mallVerificationForCafe(current, params.slug)
        },
        {
            params: t.Object({ slug: t.String({ minLength: 1, maxLength: 255 }) }),
            response: { 200: mallVerificationResponseSchema },
            auth: "session",
            detail: {
                tags: ["me"],
                summary: "The caller's mall verification status for a cafe",
            },
        },
    )

    app.get(
        apiPath("/me/badges"),
        async ({
            viewer,
            query,
        }: {
            viewer: Viewer | null
            query: Record<string, unknown>
        }) => {
            const current = requireViewer(viewer)
            const parsed = parseListQuery(query, BADGES_LIST)
            return listBadges(current.id, parsed)
        },
        {
            query: listQuerySchema({ list: BADGES_LIST }),
            response: { 200: badgeListResponseSchema },
            auth: "session",
            detail: {
                tags: ["me"],
                summary: "Run the caller's badge sweep and list earned badges",
            },
        },
    )

    app.post(
        apiPath("/me/badges/eye-spy"),
        async ({ viewer }: { viewer: Viewer | null }) => {
            const current = requireViewer(viewer)
            const result = await awardBadgeByName(
                current.id,
                BADGE_NAME.EYE_SPY,
            )
            return toBadgeAwardResponse(result, BADGE_NAME.EYE_SPY)
        },
        {
            auth: "session",
            response: { 200: badgeAwardResponseSchema },
            detail: {
                tags: ["me"],
                summary:
                    "Give the caller the Eye Spy badge for opening the map",
                description:
                    "Takes no body. Returns the badge and whether this call created the award; repeats change nothing and keep the first awarded_at. Answers 500 internal_error and gives nothing when the Eye Spy badge definition is missing. An award refreshes the caller's Cafe Journey widget data.",
            },
        },
    )

    app.post(
        apiPath("/me/badges/ios-tester"),
        async ({
            viewer,
            body,
        }: {
            viewer: Viewer | null
            body: { signed_app_transaction: string }
        }) => {
            const current = requireViewer(viewer)
            let transaction: AppStoreAppTransaction
            try {
                transaction = parseAppStoreAppTransaction(
                    body.signed_app_transaction,
                    appStoreVerificationOptions,
                )
            } catch (error) {
                if (error instanceof ApiError && error.code === "unauthenticated") {
                    throw new ApiError("forbidden", {
                        message:
                            "The App Store app transaction is not accepted for GroundsPH.",
                        details: { reason: "invalid_signature" },
                    })
                }
                throw error
            }
            const rejection = appStoreAppTransactionRejectionReason(transaction)
            if (rejection !== null) {
                throw new ApiError("forbidden", {
                    message:
                        "The App Store app transaction is not accepted for GroundsPH.",
                    details: { reason: rejection },
                })
            }
            const result = await awardBadgeByName(
                current.id,
                BADGE_NAME.IOS_TESTER,
            )
            return toBadgeAwardResponse(result, BADGE_NAME.IOS_TESTER)
        },
        {
            auth: "session",
            body: iosTesterBodySchema,
            response: { 200: badgeAwardResponseSchema },
            detail: {
                tags: ["me"],
                summary:
                    "Give the caller the iOS Tester badge for a TestFlight install",
                description:
                    "Accepts Apple's signed app transaction as signed_app_transaction. The badge is given only when Apple's signature is valid, the transaction is for com.groundsph.app and its environment is Sandbox; Apple's app transaction names the environment in receiptType or environment, and every one present must say Sandbox. Anything else answers 403 forbidden with details.reason invalid_signature, bundle_id_mismatch or environment_mismatch and gives nothing. Returns the badge and whether this call created the award; repeats change nothing and keep the first awarded_at. Answers 500 internal_error and gives nothing when the iOS Tester badge definition is missing. An award refreshes the caller's Cafe Journey widget data.",
            },
        },
    )

    app.get(
        apiPath("/me/region"),
        async ({ viewer }: { viewer: Viewer | null }) => {
            const current = requireViewer(viewer)
            const region = await preferredRegion(current.id)
            return { region, preferred_region: region }
        },
        {
            response: { 200: regionResponseSchema },
            auth: "session",
            detail: {
                tags: ["me"],
                summary: "The caller's preferred region based on visits",
            },
        },
    )

    app.get(
        apiPath("/me/vouchers"),
        async ({
            viewer,
            query,
        }: {
            viewer: Viewer | null
            query: Record<string, unknown>
        }) => {
            const current = requireViewer(viewer)
            const parsed = parseListQuery(query, VOUCHERS_LIST)
            return listVouchers(current.id, parsed)
        },
        {
            query: listQuerySchema({ list: VOUCHERS_LIST }),
            response: { 200: voucherListResponseSchema },
            auth: "session",
            detail: {
                tags: ["me"],
                summary: "The caller's claimed and redeemed vouchers",
            },
        },
    )
}
