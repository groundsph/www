import { Elysia, t } from "elysia"
import { ApiError } from "../contract/errors"
import { assertOwnership, type Viewer } from "../identity"
import { failValidation } from "../query"
import {
    adjustInventoryStock,
    createInventoryItem,
    deleteInventoryItem,
    getCafeOwnershipBySlug,
    getInventoryItemWithOwnership,
    getInventoryStats,
    listInventoryItems,
    listRestockHistory,
    restockInventoryItem,
    setInventoryItemStatus,
    updateInventoryItem,
    type CreateInventoryItemInput,
    type InventoryFilters,
    type InventoryHistoryRecord,
    type InventoryItemRecord,
    type InventoryItemStatus,
    type UpdateInventoryItemInput,
} from "./repository"

const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const nullableString = t.Union([t.String(), t.Null()])
const nullableNumber = t.Union([t.Number(), t.Null()])

const inventoryItemSchema = t.Object({
    id: t.String(),
    cafe_id: t.String(),
    name: t.String(),
    sku: nullableString,
    description: nullableString,
    category: t.String(),
    stock: t.Number(),
    warning_threshold: t.Number(),
    expiry_date: nullableString,
    cost_price: nullableNumber,
    last_restocked: nullableString,
    link: nullableString,
    status: t.Union([t.Literal("active"), t.Literal("inactive")]),
    created_at: t.String(),
    updated_at: t.String(),
})

const historyEntrySchema = t.Object({
    id: t.String(),
    item_id: t.String(),
    entry_type: t.Union([t.Literal("restock"), t.Literal("adjustment")]),
    date: t.String(),
    quantity: t.Number(),
    unit_cost: nullableNumber,
    total_amount: nullableNumber,
    invoice_number: nullableString,
    proof_url: nullableString,
    supplier_name: nullableString,
    order_reference: nullableString,
    created_at: t.String(),
})

const inventoryListResponseSchema = t.Object({
    items: t.Array(inventoryItemSchema),
    total: t.Number(),
})

const itemResponseSchema = t.Object({ item: inventoryItemSchema })

const deleteResponseSchema = t.Object({
    success: t.Boolean(),
    deleted: t.Boolean(),
    id: t.String(),
})

const mutationResponseSchema = t.Object({
    item: inventoryItemSchema,
    history: historyEntrySchema,
})

const historyResponseSchema = t.Object({
    history: t.Array(historyEntrySchema),
})

const statsResponseSchema = t.Object({
    total_items: t.Number(),
    low_stock_count: t.Number(),
    valuation: t.Number(),
})

const filtersQuerySchema = t.Object({
    status: t.Optional(t.String()),
    category: t.Optional(t.String()),
    low_stock: t.Optional(t.String()),
    lowStock: t.Optional(t.String()),
    low_stock_only: t.Optional(t.String()),
    lowStockOnly: t.Optional(t.String()),
    search: t.Optional(t.String()),
})

const itemParamsSchema = t.Object({ id: t.String() })
const cafeParamsSchema = t.Object({ slug: t.String() })

const createBodySchema = t.Optional(
    t.Object({
        name: t.Optional(t.String()),
        category: t.Optional(t.String()),
        stock: t.Optional(t.Number()),
        warning_threshold: t.Optional(t.Number()),
        warningThreshold: t.Optional(t.Number()),
        cost_price: t.Optional(nullableNumber),
        costPrice: t.Optional(nullableNumber),
        expiry_date: t.Optional(nullableString),
        expiryDate: t.Optional(nullableString),
        link: t.Optional(nullableString),
        sku: t.Optional(nullableString),
        description: t.Optional(nullableString),
        cafe_id: t.Optional(t.String()),
        cafeId: t.Optional(t.String()),
        cafe_slug: t.Optional(t.String()),
        cafeSlug: t.Optional(t.String()),
    }),
)

const updateBodySchema = t.Optional(
    t.Object({
        name: t.Optional(t.String()),
        category: t.Optional(t.String()),
        stock: t.Optional(t.Number()),
        warning_threshold: t.Optional(t.Number()),
        warningThreshold: t.Optional(t.Number()),
        cost_price: t.Optional(nullableNumber),
        costPrice: t.Optional(nullableNumber),
        expiry_date: t.Optional(nullableString),
        expiryDate: t.Optional(nullableString),
        link: t.Optional(nullableString),
        sku: t.Optional(nullableString),
        description: t.Optional(nullableString),
        cafe_id: t.Optional(t.String()),
        cafeId: t.Optional(t.String()),
        cafe_slug: t.Optional(t.String()),
        cafeSlug: t.Optional(t.String()),
    }),
)

const adjustBodySchema = t.Optional(
    t.Object({
        quantity: t.Optional(t.Number()),
        delta: t.Optional(t.Number()),
    }),
)

const restockBodySchema = t.Optional(
    t.Object({
        quantity: t.Optional(t.Number()),
        unit_cost: t.Optional(nullableNumber),
        unitCost: t.Optional(nullableNumber),
        total_amount: t.Optional(nullableNumber),
        totalAmount: t.Optional(nullableNumber),
        proof_url: t.Optional(nullableString),
        proofUrl: t.Optional(nullableString),
        invoice_number: t.Optional(nullableString),
        invoiceNumber: t.Optional(nullableString),
        supplier_name: t.Optional(nullableString),
        supplierName: t.Optional(nullableString),
        order_reference: t.Optional(nullableString),
        orderReference: t.Optional(nullableString),
    }),
)

function recordOf(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {}
    return value as Record<string, unknown>
}

function requireViewer(context: unknown): Viewer {
    const viewer = (context as { viewer?: Viewer | null }).viewer ?? null
    if (!viewer) throw new ApiError("unauthenticated")
    return viewer
}

function readValue(
    record: Record<string, unknown>,
    ...keys: string[]
): { present: boolean; value: unknown } {
    for (const key of keys) {
        if (record[key] !== undefined) {
            return { present: true, value: record[key] }
        }
    }
    return { present: false, value: undefined }
}

function parseRequiredText(
    record: Record<string, unknown>,
    keys: string[],
    field: string,
    maxLength = 240,
): string {
    const { value } = readValue(record, ...keys)
    if (typeof value !== "string" || value.trim().length === 0) {
        failValidation(field, "This field is required.")
    }
    const trimmed = value.trim()
    if (trimmed.length > maxLength) {
        failValidation(field, `Must be at most ${maxLength} characters.`)
    }
    return trimmed
}

function parseOptionalNullableText(
    record: Record<string, unknown>,
    keys: string[],
    field: string,
    maxLength = 2000,
): { present: boolean; value: string | null | undefined } {
    const found = readValue(record, ...keys)
    if (!found.present) return { present: false, value: undefined }
    if (found.value === null) return { present: true, value: null }
    if (typeof found.value !== "string") {
        failValidation(field, "Must be a string or null.")
    }
    const trimmed = found.value.trim()
    if (trimmed.length > maxLength) {
        failValidation(field, `Must be at most ${maxLength} characters.`)
    }
    return { present: true, value: trimmed.length === 0 ? null : trimmed }
}

function parseOptionalInteger(
    record: Record<string, unknown>,
    keys: string[],
    field: string,
    options: { minimum?: number; nonZero?: boolean } = {},
): { present: boolean; value: number | undefined } {
    const found = readValue(record, ...keys)
    if (!found.present) return { present: false, value: undefined }
    if (typeof found.value !== "number" || !Number.isInteger(found.value)) {
        failValidation(field, "Must be an integer.")
    }
    if (options.minimum !== undefined && found.value < options.minimum) {
        failValidation(field, `Must be at least ${options.minimum}.`)
    }
    if (options.nonZero && found.value === 0) {
        failValidation(field, "Must not be zero.")
    }
    return { present: true, value: found.value }
}

function parseOptionalCost(
    record: Record<string, unknown>,
    keys: string[],
    field: string,
): { present: boolean; value: number | null | undefined } {
    const found = readValue(record, ...keys)
    if (!found.present) return { present: false, value: undefined }
    if (found.value === null) return { present: true, value: null }
    if (typeof found.value !== "number" || !Number.isFinite(found.value)) {
        failValidation(field, "Must be a number or null.")
    }
    if (found.value < 0) failValidation(field, "Must be 0 or greater.")
    return { present: true, value: found.value }
}

function parseOptionalDate(
    record: Record<string, unknown>,
    keys: string[],
    field: string,
): { present: boolean; value: Date | null | undefined } {
    const found = readValue(record, ...keys)
    if (!found.present) return { present: false, value: undefined }
    if (found.value === null || found.value === "") {
        return { present: true, value: null }
    }
    if (typeof found.value !== "string") {
        failValidation(field, "Must be an ISO date-time string or null.")
    }
    const parsed = new Date(found.value)
    if (Number.isNaN(parsed.getTime())) {
        failValidation(field, "Must be a valid ISO date-time string.")
    }
    return { present: true, value: parsed }
}

function parseOptionalLink(
    record: Record<string, unknown>,
    field = "link",
): { present: boolean; value: string | null | undefined } {
    const parsed = parseOptionalNullableText(record, ["link"], field, 2048)
    if (!parsed.present || parsed.value === null || parsed.value === undefined) {
        return parsed
    }
    try {
        new URL(parsed.value)
    } catch {
        failValidation(field, "Must be a valid URL.")
    }
    return parsed
}

function parseFilters(query: unknown): InventoryFilters {
    const record = recordOf(query)
    const filters: InventoryFilters = {}
    const status = readValue(record, "status").value
    if (typeof status === "string" && status.trim().length > 0) {
        const normalized = status.trim().toLowerCase()
        if (normalized !== "active" && normalized !== "inactive" && normalized !== "all") {
            failValidation("status", "Must be active, inactive or all.")
        }
        filters.status = normalized
    }
    const category = readValue(record, "category").value
    if (typeof category === "string" && category.trim().length > 0) {
        filters.category = category.trim()
    }
    const lowStock = readValue(
        record,
        "low_stock",
        "lowStock",
        "low_stock_only",
        "lowStockOnly",
    ).value
    if (lowStock !== undefined) {
        filters.lowStockOnly = ["true", "1", "yes"].includes(
            String(lowStock).trim().toLowerCase(),
        )
    }
    const search = readValue(record, "search").value
    if (typeof search === "string" && search.trim().length > 0) {
        filters.search = search.trim()
    }
    return filters
}

function parseCreateInput(
    record: Record<string, unknown>,
    cafe: { id: string; slug: string },
): CreateInventoryItemInput {
    const cafeId = readValue(record, "cafe_id", "cafeId").value
    const cafeSlug = readValue(record, "cafe_slug", "cafeSlug").value
    if (
        (typeof cafeId === "string" && cafeId !== cafe.id) ||
        (typeof cafeSlug === "string" && cafeSlug !== cafe.slug)
    ) {
        throw new ApiError("forbidden", {
            message: "The item does not belong to this cafe.",
        })
    }
    const name = parseRequiredText(record, ["name"], "name")
    const category = parseRequiredText(record, ["category"], "category", 120)
    const stock = parseOptionalInteger(record, ["stock"], "stock", { minimum: 0 })
    const threshold = parseOptionalInteger(
        record,
        ["warning_threshold", "warningThreshold"],
        "warning_threshold",
        { minimum: 0 },
    )
    const cost = parseOptionalCost(record, ["cost_price", "costPrice"], "cost_price")
    const expiry = parseOptionalDate(
        record,
        ["expiry_date", "expiryDate"],
        "expiry_date",
    )
    const link = parseOptionalLink(record)
    const sku = parseOptionalNullableText(record, ["sku"], "sku", 120)
    const description = parseOptionalNullableText(
        record,
        ["description"],
        "description",
        4000,
    )
    return {
        name,
        category,
        stock: stock.present ? stock.value! : 0,
        warningThreshold: threshold.present ? threshold.value! : 0,
        expiryDate: expiry.present ? expiry.value! : null,
        costPrice: cost.present ? cost.value! : null,
        link: link.present ? link.value! : null,
        sku: sku.present ? sku.value! : null,
        description: description.present ? description.value! : null,
    }
}

function parseUpdateInput(
    record: Record<string, unknown>,
    item: { cafeId: string },
    cafeSlug: string,
): UpdateInventoryItemInput {
    const cafeId = readValue(record, "cafe_id", "cafeId").value
    const bodyCafeSlug = readValue(record, "cafe_slug", "cafeSlug").value
    if (
        (typeof cafeId === "string" && cafeId !== item.cafeId) ||
        (typeof bodyCafeSlug === "string" && bodyCafeSlug !== cafeSlug)
    ) {
        throw new ApiError("forbidden", {
            message: "The item does not belong to this cafe.",
        })
    }
    const input: UpdateInventoryItemInput = {}
    if (readValue(record, "name").present) {
        input.name = parseRequiredText(record, ["name"], "name")
    }
    if (readValue(record, "category").present) {
        input.category = parseRequiredText(record, ["category"], "category", 120)
    }
    const stock = parseOptionalInteger(record, ["stock"], "stock", { minimum: 0 })
    if (stock.present) input.stock = stock.value!
    const threshold = parseOptionalInteger(
        record,
        ["warning_threshold", "warningThreshold"],
        "warning_threshold",
        { minimum: 0 },
    )
    if (threshold.present) input.warningThreshold = threshold.value!
    const cost = parseOptionalCost(record, ["cost_price", "costPrice"], "cost_price")
    if (cost.present) input.costPrice = cost.value!
    const expiry = parseOptionalDate(
        record,
        ["expiry_date", "expiryDate"],
        "expiry_date",
    )
    if (expiry.present) input.expiryDate = expiry.value!
    const link = parseOptionalLink(record)
    if (link.present) input.link = link.value!
    const sku = parseOptionalNullableText(record, ["sku"], "sku", 120)
    if (sku.present) input.sku = sku.value!
    const description = parseOptionalNullableText(
        record,
        ["description"],
        "description",
        4000,
    )
    if (description.present) input.description = description.value!
    return input
}

function serializeItem(item: InventoryItemRecord) {
    return {
        id: item.id,
        cafe_id: item.cafeId,
        name: item.name,
        sku: item.sku,
        description: item.description,
        category: item.category,
        stock: item.stock,
        warning_threshold: item.warningThreshold,
        expiry_date: item.expiryDate ? item.expiryDate.toISOString() : null,
        cost_price: item.costPrice,
        last_restocked: item.lastRestocked
            ? item.lastRestocked.toISOString()
            : null,
        link: item.link,
        status: item.status,
        created_at: item.createdAt.toISOString(),
        updated_at: item.updatedAt.toISOString(),
    }
}

function serializeHistory(entry: InventoryHistoryRecord) {
    return {
        id: entry.id,
        item_id: entry.itemId,
        entry_type: entry.entryType,
        date: entry.date.toISOString(),
        quantity: entry.quantity,
        unit_cost: entry.unitCost,
        total_amount: entry.totalAmount,
        invoice_number: entry.invoiceNumber,
        proof_url: entry.proofUrl,
        supplier_name: entry.supplierName,
        order_reference: entry.orderReference,
        created_at: entry.createdAt.toISOString(),
    }
}

function csvCell(value: string | number | null): string {
    if (value === null) return ""
    return `"${String(value).replace(/"/g, "\"\"")}"`
}

export function buildInventoryCsv(items: readonly InventoryItemRecord[]): string {
    const headers = [
        "Name",
        "SKU",
        "Category",
        "Stock",
        "Warning Threshold",
        "Low Stock",
        "Status",
        "Expiry Date",
        "Cost Price",
        "Link",
    ]
    const rows = items.map((item) => [
        csvCell(item.name),
        csvCell(item.sku),
        csvCell(item.category),
        item.stock.toString(),
        item.warningThreshold.toString(),
        item.stock <= item.warningThreshold ? "Yes" : "No",
        item.status,
        item.expiryDate ? item.expiryDate.toISOString().slice(0, 10) : "",
        item.costPrice === null ? "" : item.costPrice.toString(),
        csvCell(item.link),
    ])
    return [headers.join(","), ...rows.map((row) => row.join(","))].join("\n")
}

async function requireCafeAccess(context: any) {
    const viewer = requireViewer(context)
    const slug = String(context.params?.slug ?? "")
    const cafe = await getCafeOwnershipBySlug(slug)
    if (!cafe) throw new ApiError("not_found")
    assertOwnership(viewer, { kind: "cafe", ownerIds: cafe.ownerIds })
    return { viewer, cafe }
}

async function requireItemAccess(context: any) {
    const viewer = requireViewer(context)
    const id = String(context.params?.id ?? "")
    if (!UUID_RE.test(id)) throw new ApiError("not_found")
    const access = await getInventoryItemWithOwnership(id)
    if (!access) throw new ApiError("not_found")
    // Item-level operations always resolve the item's own cafe and run the
    // shared ownership guard against that cafe's owner ids.
    assertOwnership(viewer, {
        kind: "inventory_item",
        ownerIds: access.ownerIds,
    })
    return { viewer, item: access.item, cafeSlug: access.cafeSlug, itemId: id }
}

export interface InventoryOptions {
    // Reserved for dependency injection in tests; the repository reads
    // DATABASE_URL by default, matching the other API modules.
}

export function inventoryPlugin(_options: InventoryOptions = {}) {
    return new Elysia({ name: "grounds-inventory" })
        .get(
            "/v1/cafes/:slug/inventory",
            async (context) => {
                const { cafe } = await requireCafeAccess(context)
                const items = await listInventoryItems(
                    cafe.id,
                    parseFilters(context.query),
                )
                return {
                    items: items.map(serializeItem),
                    total: items.length,
                }
            },
            {
                params: cafeParamsSchema,
                query: filtersQuerySchema,
                response: { 200: inventoryListResponseSchema },
                auth: "session",
                detail: {
                    tags: ["inventory"],
                    summary: "List a cafe's inventory items",
                },
            },
        )
        .get(
            "/v1/cafes/:slug/inventory/stats",
            async (context) => {
                const { cafe } = await requireCafeAccess(context)
                const stats = await getInventoryStats(cafe.id)
                return {
                    total_items: stats.totalItems,
                    low_stock_count: stats.lowStockCount,
                    valuation: stats.valuation,
                }
            },
            {
                params: cafeParamsSchema,
                response: { 200: statsResponseSchema },
                auth: "session",
                detail: {
                    tags: ["inventory"],
                    summary: "Read inventory statistics for a cafe",
                },
            },
        )
        .post(
            "/v1/cafes/:slug/inventory/items",
            async (context) => {
                const { cafe } = await requireCafeAccess(context)
                const input = parseCreateInput(recordOf(context.body), cafe)
                const item = await createInventoryItem(cafe.id, input)
                context.set.status = 201
                return { item: serializeItem(item) }
            },
            {
                params: cafeParamsSchema,
                body: createBodySchema,
                response: { 201: itemResponseSchema },
                auth: "session",
                detail: {
                    tags: ["inventory"],
                    summary: "Create an inventory item for a cafe",
                },
            },
        )
        .get(
            "/v1/cafes/:slug/inventory/export",
            async (context) => {
                const { cafe } = await requireCafeAccess(context)
                const items = await listInventoryItems(
                    cafe.id,
                    parseFilters(context.query),
                )
                const csv = buildInventoryCsv(items)
                const filename = `inventory-${cafe.slug}-${new Date()
                    .toISOString()
                    .slice(0, 10)}.csv`
                const headers = new Headers()
                for (const [key, value] of Object.entries(
                    context.set.headers ?? {},
                )) {
                    if (value !== undefined) headers.set(key, String(value))
                }
                headers.set("content-type", "text/csv; charset=utf-8")
                headers.set(
                    "content-disposition",
                    `attachment; filename="${filename}"`,
                )
                headers.set("cache-control", "private, no-store")
                const vary = headers.get("vary")
                headers.set(
                    "vary",
                    vary ? `${vary}, Authorization` : "Authorization",
                )
                return new Response(csv, { status: 200, headers })
            },
            {
                params: cafeParamsSchema,
                query: filtersQuerySchema,
                response: { 200: t.Any() },
                auth: "session",
                detail: {
                    tags: ["inventory"],
                    summary: "Export a cafe's inventory as CSV",
                },
            },
        )
        .patch(
            "/v1/inventory/items/:id",
            async (context) => {
                const access = await requireItemAccess(context)
                const input = parseUpdateInput(
                    recordOf(context.body),
                    access.item,
                    access.cafeSlug,
                )
                const item = await updateInventoryItem(access.itemId, input)
                if (!item) throw new ApiError("not_found")
                return { item: serializeItem(item) }
            },
            {
                params: itemParamsSchema,
                body: updateBodySchema,
                response: { 200: itemResponseSchema },
                auth: "session",
                detail: {
                    tags: ["inventory"],
                    summary: "Update an inventory item",
                },
            },
        )
        .post(
            "/v1/inventory/items/:id/archive",
            async (context) => {
                const access = await requireItemAccess(context)
                const item = await setInventoryItemStatus(access.itemId, "inactive")
                if (!item) throw new ApiError("not_found")
                return { item: serializeItem(item) }
            },
            {
                params: itemParamsSchema,
                response: { 200: itemResponseSchema },
                auth: "session",
                detail: {
                    tags: ["inventory"],
                    summary: "Archive an inventory item (soft delete)",
                },
            },
        )
        .post(
            "/v1/inventory/items/:id/restore",
            async (context) => {
                const access = await requireItemAccess(context)
                const item = await setInventoryItemStatus(access.itemId, "active")
                if (!item) throw new ApiError("not_found")
                return { item: serializeItem(item) }
            },
            {
                params: itemParamsSchema,
                response: { 200: itemResponseSchema },
                auth: "session",
                detail: {
                    tags: ["inventory"],
                    summary: "Restore an archived inventory item",
                },
            },
        )
        .delete(
            "/v1/inventory/items/:id",
            async (context) => {
                const access = await requireItemAccess(context)
                const deleted = await deleteInventoryItem(access.itemId)
                if (!deleted) throw new ApiError("not_found")
                return { success: true, deleted: true, id: access.itemId }
            },
            {
                params: itemParamsSchema,
                response: { 200: deleteResponseSchema },
                auth: "session",
                detail: {
                    tags: ["inventory"],
                    summary: "Permanently delete an inventory item",
                },
            },
        )
        .post(
            "/v1/inventory/items/:id/adjust",
            async (context) => {
                const access = await requireItemAccess(context)
                const body = recordOf(context.body)
                const quantity = parseOptionalInteger(
                    body,
                    ["quantity", "delta"],
                    "quantity",
                    { nonZero: true },
                )
                if (!quantity.present || quantity.value === undefined) {
                    failValidation("quantity", "This field is required.")
                }
                const result = await adjustInventoryStock(
                    access.itemId,
                    quantity.value!,
                )
                if (!result.ok) {
                    if (result.reason === "not_found") {
                        throw new ApiError("not_found")
                    }
                    failValidation(
                        "quantity",
                        `Stock cannot be negative; only ${result.available} units are available.`,
                    )
                }
                return {
                    item: serializeItem(result.item),
                    history: serializeHistory(result.history),
                }
            },
            {
                params: itemParamsSchema,
                body: adjustBodySchema,
                response: { 200: mutationResponseSchema },
                auth: "session",
                detail: {
                    tags: ["inventory"],
                    summary: "Adjust an inventory item's stock and record history",
                },
            },
        )
        .post(
            "/v1/inventory/items/:id/restock",
            async (context) => {
                const access = await requireItemAccess(context)
                const body = recordOf(context.body)
                const quantity = parseOptionalInteger(
                    body,
                    ["quantity"],
                    "quantity",
                    { minimum: 1 },
                )
                if (!quantity.present || quantity.value === undefined) {
                    failValidation("quantity", "This field is required.")
                }
                const unitCost = parseOptionalCost(
                    body,
                    ["unit_cost", "unitCost"],
                    "unit_cost",
                )
                const totalAmount = parseOptionalCost(
                    body,
                    ["total_amount", "totalAmount"],
                    "total_amount",
                )
                const costValue = unitCost.present ? unitCost.value! : null
                const totalValue = totalAmount.present
                    ? totalAmount.value!
                    : costValue !== null
                      ? quantity.value! * costValue
                      : null
                const proofUrl = parseOptionalLink(
                    { link: readValue(body, "proof_url", "proofUrl").value },
                    "proof_url",
                )
                const invoiceNumber = parseOptionalNullableText(
                    body,
                    ["invoice_number", "invoiceNumber"],
                    "invoice_number",
                    120,
                )
                const supplierName = parseOptionalNullableText(
                    body,
                    ["supplier_name", "supplierName"],
                    "supplier_name",
                    200,
                )
                const orderReference = parseOptionalNullableText(
                    body,
                    ["order_reference", "orderReference"],
                    "order_reference",
                    120,
                )
                const result = await restockInventoryItem(access.itemId, {
                    quantity: quantity.value!,
                    unitCost: costValue,
                    totalAmount: totalValue,
                    proofUrl: proofUrl.present ? proofUrl.value! : null,
                    invoiceNumber: invoiceNumber.present
                        ? invoiceNumber.value!
                        : null,
                    supplierName: supplierName.present ? supplierName.value! : null,
                    orderReference: orderReference.present
                        ? orderReference.value!
                        : null,
                })
                if (!result.ok) {
                    if (result.reason === "not_found") {
                        throw new ApiError("not_found")
                    }
                    failValidation("quantity", "Stock cannot be negative.")
                }
                return {
                    item: serializeItem(result.item),
                    history: serializeHistory(result.history),
                }
            },
            {
                params: itemParamsSchema,
                body: restockBodySchema,
                response: { 200: mutationResponseSchema },
                auth: "session",
                detail: {
                    tags: ["inventory"],
                    summary: "Restock an inventory item and record history",
                },
            },
        )
        .get(
            "/v1/inventory/items/:id/restock-history",
            async (context) => {
                const access = await requireItemAccess(context)
                const history = await listRestockHistory(access.itemId)
                return { history: history.map(serializeHistory) }
            },
            {
                params: itemParamsSchema,
                response: { 200: historyResponseSchema },
                auth: "session",
                detail: {
                    tags: ["inventory"],
                    summary: "Read an inventory item's restock and adjustment history",
                },
            },
        )
}
