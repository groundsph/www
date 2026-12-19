import { and, asc, count, db, desc, eq, inArray } from "@/db"
import { cafeMenuItems, cafes, menuItemSuggestions } from "@/db/schema/tables"
import { ApiError } from "../contract/errors"
import { normalizeAllergens } from "./allergens"
import { recalculatePriceLevel } from "./price-level"
import { getCafeById, getCafeByIdOrSlug, getCafeBySlug, UUID_RE } from "./repository"
import { normalizeSizeOptions, type SizeOption } from "./size-options"

export interface MenuItemSuggestionData {
    name: string
    description?: string
    category: string
    price: number
    is_food?: boolean
    is_hot?: boolean
    is_cold?: boolean
    is_signature?: boolean
    calories?: number | null
    is_vegan?: boolean
    is_vegetarian?: boolean
    allergens?: string[]
    size_options?: SizeOption[] | null
}

function asRecord(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {}
    return value as Record<string, unknown>
}

function readBoolean(
    record: Record<string, unknown>,
    snake: string,
    camel: string,
): boolean | undefined {
    const value = record[snake] ?? record[camel]
    return typeof value === "boolean" ? value : undefined
}

function readNumber(value: unknown): number | null {
    if (typeof value === "number") return Number.isFinite(value) ? value : null
    if (typeof value === "string" && value.trim() !== "") {
        const parsed = Number(value)
        return Number.isFinite(parsed) ? parsed : null
    }
    return null
}

/** Keep only the fields a suggestion is allowed to carry, in canonical shape. */
export function normalizeSuggestionData(input: unknown): MenuItemSuggestionData {
    const record = asRecord(input)
    const name = typeof record.name === "string" ? record.name.trim() : ""
    const category = typeof record.category === "string" ? record.category.trim() : ""
    const price = readNumber(record.price) ?? 0

    const data: MenuItemSuggestionData = { name, category, price }

    const description =
        typeof record.description === "string" ? record.description.trim() : undefined
    if (description) data.description = description

    const flags: Array<[keyof MenuItemSuggestionData, string, string]> = [
        ["is_food", "is_food", "isFood"],
        ["is_hot", "is_hot", "isHot"],
        ["is_cold", "is_cold", "isCold"],
        ["is_signature", "is_signature", "isSignature"],
        ["is_vegan", "is_vegan", "isVegan"],
        ["is_vegetarian", "is_vegetarian", "isVegetarian"],
    ]
    for (const [target, snake, camel] of flags) {
        const value = readBoolean(record, snake, camel)
        if (value !== undefined) {
            ;(data as unknown as Record<string, unknown>)[target] = value
        }
    }

    if ("calories" in record) {
        const calories = readNumber(record.calories)
        data.calories = calories !== null && calories >= 0 ? calories : null
    }

    if ("allergens" in record) {
        const raw = record.allergens
        data.allergens = Array.isArray(raw)
            ? normalizeAllergens(raw.filter((value): value is string => typeof value === "string"))
            : []
    }

    if ("size_options" in record || "sizeOptions" in record) {
        data.size_options = normalizeSizeOptions(record.size_options ?? record.sizeOptions)
    }

    return data
}

export interface SuggestionRow {
    id: string
    cafeId: string
    userId: string
    type: string
    targetItemId: string | null
    suggestedData: unknown
    status: string | null
    batchId: string | null
    adminNotes: string | null
    reviewedBy: string | null
    reviewedAt: Date | null
    createdAt: Date | null
    updatedAt: Date | null
}

export interface SuggestionView {
    id: string
    cafe_id: string
    user_id: string
    type: string
    target_item_id: string | null
    suggested_data: MenuItemSuggestionData
    status: string | null
    batch_id: string | null
    admin_notes: string | null
    reviewed_by: string | null
    reviewed_at: Date | null
    created_at: Date | null
    updated_at: Date | null
}

export function suggestionView(row: SuggestionRow): SuggestionView {
    return {
        id: row.id,
        cafe_id: row.cafeId,
        user_id: row.userId,
        type: row.type,
        target_item_id: row.targetItemId,
        suggested_data: normalizeSuggestionData(row.suggestedData),
        status: row.status,
        batch_id: row.batchId,
        admin_notes: row.adminNotes,
        reviewed_by: row.reviewedBy,
        reviewed_at: row.reviewedAt,
        created_at: row.createdAt,
        updated_at: row.updatedAt,
    }
}

/**
 * The single suggestion -> Menu item mapping.
 *
 * Used by both the single-item approval and the whole-batch approval so an
 * approved suggestion always lands with the same fields, allergens and
 * per-size totals included.
 */
export function mapSuggestionToMenuItem(suggestion: {
    cafeId: string
    userId: string
    suggestedData: unknown
}) {
    const data = normalizeSuggestionData(suggestion.suggestedData)
    return {
        cafeId: suggestion.cafeId,
        name: data.name,
        description: data.description || null,
        category: data.category,
        price: data.price,
        isFood: data.is_food ?? false,
        isHot: data.is_hot ?? false,
        isCold: data.is_cold ?? false,
        isSignature: data.is_signature ?? false,
        calories: data.calories ?? null,
        isVegan: data.is_vegan ?? false,
        isVegetarian: data.is_vegetarian ?? false,
        allergens: normalizeAllergens(data.allergens),
        sizeOptions:
            data.size_options && data.size_options.length > 0
                ? normalizeSizeOptions(data.size_options)
                : null,
        communitySubmitted: true,
        lastUpdatedBy: suggestion.userId,
    }
}

function validationError(field: string, reason: string): never {
    throw new ApiError("validation_failed", {
        details: { field, reason, issues: [{ path: field, message: reason }] },
    })
}

export interface SubmitSuggestionInput {
    cafeId?: string | null
    cafeSlug?: string | null
    type: string
    targetItemId?: string | null
    suggestedData: unknown
}

export async function submitMenuItemSuggestion(
    userId: string,
    input: SubmitSuggestionInput,
): Promise<SuggestionView> {
    if (!["add", "edit", "remove"].includes(input.type)) {
        validationError("type", "Type must be add, edit or remove")
    }

    const cafe = await getCafeByIdOrSlug({
        cafeId: input.cafeId,
        cafeSlug: input.cafeSlug,
    })
    if (!cafe) throw new ApiError("not_found")

    const data = normalizeSuggestionData(input.suggestedData)

    if (input.type === "add") {
        if (!data.name || !data.category) {
            validationError("suggested_data", "Name, category, and price are required")
        }
        if (!("price" in asRecord(input.suggestedData))) {
            validationError("suggested_data", "Name, category, and price are required")
        }
    }

    let targetItemId: string | null = null
    if (input.type === "edit" || input.type === "remove") {
        if (!input.targetItemId) {
            validationError("target_item_id", "Target item ID is required for edit/remove suggestions")
        }
        if (!UUID_RE.test(input.targetItemId)) {
            validationError("target_item_id", "Target item ID is invalid")
        }
        const [target] = await db
            .select({ id: cafeMenuItems.id, cafeId: cafeMenuItems.cafeId })
            .from(cafeMenuItems)
            .where(eq(cafeMenuItems.id, input.targetItemId))
            .limit(1)
        if (!target || target.cafeId !== cafe.id) {
            validationError("target_item_id", "Target item does not belong to this cafe")
        }
        targetItemId = target.id
    }

    const [inserted] = await db
        .insert(menuItemSuggestions)
        .values({
            cafeId: cafe.id,
            userId,
            type: input.type,
            targetItemId,
            suggestedData: data as unknown as Record<string, unknown>,
            status: "pending",
            batchId: null,
        })
        .returning({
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
        })

    return suggestionView(inserted)
}

const suggestionColumns = {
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
}

export async function getMenuItemSuggestionsForCafe(
    slug: string,
    viewerId: string,
): Promise<SuggestionView[]> {
    const cafe = await getCafeBySlug(slug)
    if (!cafe) return []
    if (!cafe.ownerIds.includes(viewerId)) return []

    const rows = await db
        .select(suggestionColumns)
        .from(menuItemSuggestions)
        .where(eq(menuItemSuggestions.cafeId, cafe.id))
        .orderBy(asc(menuItemSuggestions.createdAt))
    return rows.map(suggestionView)
}

export async function getPendingMenuItemSuggestionsCount(input: {
    cafeId?: string | null
    cafeSlug?: string | null
}): Promise<number> {
    let cafeId: string | null = null
    if (input.cafeId || input.cafeSlug) {
        const cafe = await getCafeByIdOrSlug({
            cafeId: input.cafeId,
            cafeSlug: input.cafeSlug,
        })
        if (!cafe) return 0
        cafeId = cafe.id
    }

    const where = cafeId
        ? and(
              eq(menuItemSuggestions.cafeId, cafeId),
              eq(menuItemSuggestions.status, "pending"),
          )
        : eq(menuItemSuggestions.status, "pending")
    const [row] = await db
        .select({ count: count() })
        .from(menuItemSuggestions)
        .where(where)
    return Number(row?.count ?? 0)
}

export interface SuggestionDecisionResult {
    success: boolean
    error?: string
    data?: {
        approved?: number
        rejected?: number
        cafeId?: string
        batchId?: string
    }
}

export async function approveMenuItemSuggestion(
    suggestionId: string,
    reviewerId: string,
): Promise<SuggestionDecisionResult> {
    if (!UUID_RE.test(suggestionId)) return { success: false, error: "Suggestion not found" }

    let cafeId: string | null = null
    try {
        cafeId = await db.transaction(async (tx) => {
            const [suggestion] = await tx
                .select(suggestionColumns)
                .from(menuItemSuggestions)
                .where(eq(menuItemSuggestions.id, suggestionId))
                .for("update")
            if (!suggestion) throw new Error("Suggestion not found")
            if (suggestion.status !== "pending") throw new Error("Already processed")

            const data = normalizeSuggestionData(suggestion.suggestedData)

            if (suggestion.type === "add") {
                await tx.insert(cafeMenuItems).values(
                    mapSuggestionToMenuItem({
                        cafeId: suggestion.cafeId,
                        userId: suggestion.userId,
                        suggestedData: suggestion.suggestedData,
                    }),
                )
            } else if (suggestion.type === "edit" && suggestion.targetItemId) {
                await tx
                    .update(cafeMenuItems)
                    .set({
                        name: data.name,
                        description: data.description || null,
                        category: data.category,
                        price: data.price,
                        isFood: data.is_food ?? false,
                        isHot: data.is_hot ?? false,
                        isCold: data.is_cold ?? false,
                        isSignature: data.is_signature ?? false,
                        calories: data.calories ?? null,
                        isVegan: data.is_vegan ?? false,
                        isVegetarian: data.is_vegetarian ?? false,
                        allergens: normalizeAllergens(data.allergens),
                        sizeOptions:
                            data.size_options && data.size_options.length > 0
                                ? normalizeSizeOptions(data.size_options)
                                : null,
                        lastUpdatedBy: suggestion.userId,
                    })
                    .where(
                        and(
                            eq(cafeMenuItems.id, suggestion.targetItemId),
                            eq(cafeMenuItems.cafeId, suggestion.cafeId),
                        ),
                    )
            } else if (suggestion.type === "remove" && suggestion.targetItemId) {
                await tx
                    .update(cafeMenuItems)
                    .set({ isAvailable: false, lastUpdatedBy: suggestion.userId })
                    .where(
                        and(
                            eq(cafeMenuItems.id, suggestion.targetItemId),
                            eq(cafeMenuItems.cafeId, suggestion.cafeId),
                        ),
                    )
            }

            await tx
                .update(menuItemSuggestions)
                .set({
                    status: "approved",
                    reviewedBy: reviewerId,
                    reviewedAt: new Date(),
                })
                .where(eq(menuItemSuggestions.id, suggestionId))

            return suggestion.cafeId
        })
    } catch (error) {
        const message = error instanceof Error ? error.message : "Failed to approve suggestion"
        return { success: false, error: message }
    }

    if (cafeId) await recalculatePriceLevel(cafeId)
    return { success: true, data: { approved: 1, cafeId } }
}

export async function rejectMenuItemSuggestion(
    suggestionId: string,
    reviewerId: string,
    adminNotes?: string,
): Promise<SuggestionDecisionResult> {
    if (!UUID_RE.test(suggestionId)) return { success: false, error: "Suggestion not found" }
    const [updated] = await db
        .update(menuItemSuggestions)
        .set({
            status: "rejected",
            adminNotes: adminNotes || null,
            reviewedBy: reviewerId,
            reviewedAt: new Date(),
        })
        .where(eq(menuItemSuggestions.id, suggestionId))
        .returning({ id: menuItemSuggestions.id })
    if (!updated) return { success: false, error: "Suggestion not found" }
    return { success: true, data: { rejected: 1 } }
}

export async function approveMenuSuggestionBatch(
    batchId: string,
    reviewerId: string,
): Promise<SuggestionDecisionResult> {
    if (!UUID_RE.test(batchId)) return { success: false, error: "Nothing left to approve" }

    let outcome: { approved: number; cafeId: string }
    try {
        outcome = await db.transaction(async (tx) => {
            const pending = await tx
                .select(suggestionColumns)
                .from(menuItemSuggestions)
                .where(
                    and(
                        eq(menuItemSuggestions.batchId, batchId),
                        eq(menuItemSuggestions.status, "pending"),
                    ),
                )
                .for("update")
            if (pending.length === 0) {
                return { approved: 0, cafeId: "" }
            }
            const cafeId = pending[0].cafeId
            const [highest] = await tx
                .select({ sortOrder: cafeMenuItems.sortOrder })
                .from(cafeMenuItems)
                .where(eq(cafeMenuItems.cafeId, cafeId))
                .orderBy(desc(cafeMenuItems.sortOrder))
                .limit(1)
            const firstSortOrder = (highest?.sortOrder ?? -1) + 1

            await tx.insert(cafeMenuItems).values(
                pending.map((row, index) => ({
                    ...mapSuggestionToMenuItem({
                        cafeId: row.cafeId,
                        userId: row.userId,
                        suggestedData: row.suggestedData,
                    }),
                    sortOrder: firstSortOrder + index,
                })),
            )

            await tx
                .update(menuItemSuggestions)
                .set({
                    status: "approved",
                    reviewedBy: reviewerId,
                    reviewedAt: new Date(),
                })
                .where(
                    and(
                        eq(menuItemSuggestions.batchId, batchId),
                        eq(menuItemSuggestions.status, "pending"),
                    ),
                )

            return { approved: pending.length, cafeId }
        })
    } catch (error) {
        console.error("Failed to approve menu scan batch:", error)
        return { success: false, error: "Failed to approve menu scan batch" }
    }

    if (outcome.approved === 0 || !outcome.cafeId) {
        return { success: false, error: "Nothing left to approve" }
    }
    await recalculatePriceLevel(outcome.cafeId)
    return {
        success: true,
        data: { approved: outcome.approved, cafeId: outcome.cafeId, batchId },
    }
}

export async function rejectMenuSuggestionBatch(
    batchId: string,
    reviewerId: string,
    adminNotes?: string,
): Promise<SuggestionDecisionResult> {
    if (!UUID_RE.test(batchId)) return { success: false, error: "Nothing left to reject" }
    const rows = await db
        .select({ id: menuItemSuggestions.id })
        .from(menuItemSuggestions)
        .where(
            and(
                eq(menuItemSuggestions.batchId, batchId),
                eq(menuItemSuggestions.status, "pending"),
            ),
        )
    if (rows.length === 0) return { success: false, error: "Nothing left to reject" }
    await db
        .update(menuItemSuggestions)
        .set({
            status: "rejected",
            adminNotes: adminNotes || null,
            reviewedBy: reviewerId,
            reviewedAt: new Date(),
        })
        .where(
            inArray(
                menuItemSuggestions.id,
                rows.map((row) => row.id),
            ),
        )
    return { success: true, data: { rejected: rows.length, batchId } }
}

export async function getPendingMenuItemSuggestions(): Promise<
    Array<SuggestionView & { cafe_name: string | null }>
> {
    const rows = await db
        .select({ ...suggestionColumns, cafeName: cafes.name })
        .from(menuItemSuggestions)
        .leftJoin(cafes, eq(menuItemSuggestions.cafeId, cafes.id))
        .where(eq(menuItemSuggestions.status, "pending"))
        .orderBy(asc(menuItemSuggestions.createdAt))
    return rows.map((row) => ({
        ...suggestionView(row),
        cafe_name: row.cafeName ?? null,
    }))
}
