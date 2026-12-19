import { Pool, type PoolClient } from "pg"

export type InventoryItemStatus = "active" | "inactive"
export type InventoryHistoryEntryType = "restock" | "adjustment"

export interface InventoryFilters {
    status?: InventoryItemStatus | "all"
    category?: string
    lowStockOnly?: boolean
    search?: string
}

export interface InventoryItemRecord {
    id: string
    cafeId: string
    name: string
    sku: string | null
    description: string | null
    category: string
    stock: number
    warningThreshold: number
    expiryDate: Date | null
    costPrice: number | null
    lastRestocked: Date | null
    link: string | null
    status: InventoryItemStatus
    createdAt: Date
    updatedAt: Date
}

export interface InventoryHistoryRecord {
    id: string
    itemId: string
    entryType: InventoryHistoryEntryType
    date: Date
    quantity: number
    unitCost: number | null
    totalAmount: number | null
    invoiceNumber: string | null
    proofUrl: string | null
    supplierName: string | null
    orderReference: string | null
    createdAt: Date
}

export interface CafeOwnershipRecord {
    id: string
    slug: string
    ownerIds: string[]
}

export interface InventoryItemWithOwnership {
    item: InventoryItemRecord
    cafeSlug: string
    ownerIds: string[]
}

export interface CreateInventoryItemInput {
    name: string
    sku: string | null
    description: string | null
    category: string
    stock: number
    warningThreshold: number
    expiryDate: Date | null
    costPrice: number | null
    link: string | null
}

export interface UpdateInventoryItemInput {
    name?: string
    sku?: string | null
    description?: string | null
    category?: string
    stock?: number
    warningThreshold?: number
    expiryDate?: Date | null
    costPrice?: number | null
    link?: string | null
}

export interface RestockInventoryInput {
    quantity: number
    unitCost: number | null
    totalAmount: number | null
    proofUrl: string | null
    invoiceNumber: string | null
    supplierName: string | null
    orderReference: string | null
}

export type StockMutationResult =
    | { ok: true; item: InventoryItemRecord; history: InventoryHistoryRecord }
    | { ok: false; reason: "not_found" }
    | { ok: false; reason: "insufficient_stock"; available: number }

export interface InventoryStatsRecord {
    totalItems: number
    lowStockCount: number
    valuation: number
}

let pool: Pool | null = null

function getPool(): Pool {
    if (!pool) {
        const connectionString = process.env.DATABASE_URL
        if (!connectionString) {
            throw new Error("DATABASE_URL is required for inventory")
        }
        pool = new Pool({
            connectionString,
            allowExitOnIdle: true,
            idleTimeoutMillis: 10_000,
        })
    }
    return pool
}

function nullableString(value: unknown): string | null {
    return value === null || value === undefined ? null : String(value)
}

function nullableNumber(value: unknown): number | null {
    if (value === null || value === undefined) return null
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
}

function nullableDate(value: unknown): Date | null {
    if (value === null || value === undefined) return null
    if (value instanceof Date) return value
    const parsed = new Date(String(value))
    return Number.isNaN(parsed.getTime()) ? null : parsed
}

function requiredDate(value: unknown): Date {
    const parsed = nullableDate(value)
    return parsed ?? new Date(0)
}

function mapItem(row: Record<string, unknown>): InventoryItemRecord {
    return {
        id: String(row.id),
        cafeId: String(row.cafe_id),
        name: String(row.name),
        sku: nullableString(row.sku),
        description: nullableString(row.description),
        category: String(row.category),
        stock: Number(row.stock ?? 0),
        warningThreshold: Number(row.warning_threshold ?? 0),
        expiryDate: nullableDate(row.expiry_date),
        costPrice: nullableNumber(row.cost_price),
        lastRestocked: nullableDate(row.last_restocked),
        link: nullableString(row.link),
        status: row.status === "inactive" ? "inactive" : "active",
        createdAt: requiredDate(row.created_at),
        updatedAt: requiredDate(row.updated_at),
    }
}

function mapHistory(row: Record<string, unknown>): InventoryHistoryRecord {
    return {
        id: String(row.id),
        itemId: String(row.item_id),
        entryType: row.entry_type === "adjustment" ? "adjustment" : "restock",
        date: requiredDate(row.date),
        quantity: Number(row.quantity ?? 0),
        unitCost: nullableNumber(row.unit_cost),
        totalAmount: nullableNumber(row.total_amount),
        invoiceNumber: nullableString(row.invoice_number),
        proofUrl: nullableString(row.proof_url),
        supplierName: nullableString(row.supplier_name),
        orderReference: nullableString(row.order_reference),
        createdAt: requiredDate(row.created_at),
    }
}

function mapOwnerIds(value: unknown): string[] {
    if (Array.isArray(value)) return value.map((entry) => String(entry))
    return []
}

export async function getCafeOwnershipBySlug(
    slug: string,
): Promise<CafeOwnershipRecord | null> {
    const result = await getPool().query(
        `SELECT id, slug, owner_ids
           FROM cafes
          WHERE slug = $1
          LIMIT 1`,
        [slug],
    )
    const row = result.rows[0]
    if (!row) return null
    return {
        id: String(row.id),
        slug: String(row.slug),
        ownerIds: mapOwnerIds(row.owner_ids),
    }
}

function escapeLike(value: string): string {
    return value.replace(/[\\%_]/g, (match) => `\\${match}`)
}

export async function listInventoryItems(
    cafeId: string,
    filters: InventoryFilters = {},
): Promise<InventoryItemRecord[]> {
    const conditions = ["cafe_id = $1"]
    const values: unknown[] = [cafeId]
    const add = (condition: string, value: unknown) => {
        values.push(value)
        conditions.push(condition.replace("$?", `$${values.length}`))
    }

    if (filters.status && filters.status !== "all") {
        add("status = $?::inventory_item_status", filters.status)
    }
    if (filters.category) {
        add("category = $?", filters.category)
    }
    if (filters.lowStockOnly) {
        conditions.push("stock <= warning_threshold")
    }
    if (filters.search) {
        add(
            "(name ILIKE $? ESCAPE '\\' OR coalesce(sku, '') ILIKE $? ESCAPE '\\' OR category ILIKE $? ESCAPE '\\')",
            `%${escapeLike(filters.search)}%`,
        )
        // The search condition uses the same parameter three times.
        conditions[conditions.length - 1] = conditions[conditions.length - 1]!.replaceAll(
            "$?",
            `$${values.length}`,
        )
    }

    const result = await getPool().query(
        `SELECT id, cafe_id, name, sku, description, category, stock,
                warning_threshold, expiry_date, cost_price, last_restocked,
                link, status, created_at, updated_at
           FROM inventory_items
          WHERE ${conditions.join(" AND ")}
          ORDER BY updated_at DESC NULLS LAST, id DESC`,
        values,
    )
    return result.rows.map(mapItem)
}

export async function getInventoryItemWithOwnership(
    itemId: string,
): Promise<InventoryItemWithOwnership | null> {
    const result = await getPool().query(
        `SELECT i.id, i.cafe_id, i.name, i.sku, i.description, i.category,
                i.stock, i.warning_threshold, i.expiry_date, i.cost_price,
                i.last_restocked, i.link, i.status, i.created_at, i.updated_at,
                c.slug AS cafe_slug, c.owner_ids AS cafe_owner_ids
           FROM inventory_items i
           INNER JOIN cafes c ON c.id = i.cafe_id
          WHERE i.id = $1
          LIMIT 1`,
        [itemId],
    )
    const row = result.rows[0]
    if (!row) return null
    return {
        item: mapItem(row),
        cafeSlug: String(row.cafe_slug),
        ownerIds: mapOwnerIds(row.cafe_owner_ids),
    }
}

export async function createInventoryItem(
    cafeId: string,
    input: CreateInventoryItemInput,
): Promise<InventoryItemRecord> {
    const result = await getPool().query(
        `INSERT INTO inventory_items
            (cafe_id, name, sku, description, category, stock,
             warning_threshold, expiry_date, cost_price, link, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'active')
         RETURNING id, cafe_id, name, sku, description, category, stock,
                   warning_threshold, expiry_date, cost_price, last_restocked,
                   link, status, created_at, updated_at`,
        [
            cafeId,
            input.name,
            input.sku,
            input.description,
            input.category,
            input.stock,
            input.warningThreshold,
            input.expiryDate,
            input.costPrice,
            input.link,
        ],
    )
    return mapItem(result.rows[0]!)
}

export async function updateInventoryItem(
    itemId: string,
    input: UpdateInventoryItemInput,
): Promise<InventoryItemRecord | null> {
    const assignments: string[] = []
    const values: unknown[] = []
    const set = (column: string, value: unknown) => {
        values.push(value)
        assignments.push(`${column} = $${values.length}`)
    }

    if (input.name !== undefined) set("name", input.name)
    if (input.sku !== undefined) set("sku", input.sku)
    if (input.description !== undefined) set("description", input.description)
    if (input.category !== undefined) set("category", input.category)
    if (input.stock !== undefined) set("stock", input.stock)
    if (input.warningThreshold !== undefined) {
        set("warning_threshold", input.warningThreshold)
    }
    if (input.expiryDate !== undefined) set("expiry_date", input.expiryDate)
    if (input.costPrice !== undefined) set("cost_price", input.costPrice)
    if (input.link !== undefined) set("link", input.link)

    assignments.push("updated_at = now()")
    values.push(itemId)
    const result = await getPool().query(
        `UPDATE inventory_items
            SET ${assignments.join(", ")}
          WHERE id = $${values.length}
          RETURNING id, cafe_id, name, sku, description, category, stock,
                    warning_threshold, expiry_date, cost_price, last_restocked,
                    link, status, created_at, updated_at`,
        values,
    )
    return result.rows[0] ? mapItem(result.rows[0]) : null
}

export async function setInventoryItemStatus(
    itemId: string,
    status: InventoryItemStatus,
): Promise<InventoryItemRecord | null> {
    const result = await getPool().query(
        `UPDATE inventory_items
            SET status = $2::inventory_item_status, updated_at = now()
          WHERE id = $1
          RETURNING id, cafe_id, name, sku, description, category, stock,
                    warning_threshold, expiry_date, cost_price, last_restocked,
                    link, status, created_at, updated_at`,
        [itemId, status],
    )
    return result.rows[0] ? mapItem(result.rows[0]) : null
}

export async function deleteInventoryItem(itemId: string): Promise<boolean> {
    const result = await getPool().query(
        "DELETE FROM inventory_items WHERE id = $1 RETURNING id",
        [itemId],
    )
    return result.rows.length > 0
}

export async function listRestockHistory(
    itemId: string,
): Promise<InventoryHistoryRecord[]> {
    const result = await getPool().query(
        `SELECT id, item_id, entry_type, date, quantity, unit_cost,
                total_amount, invoice_number, proof_url, supplier_name,
                order_reference, created_at
           FROM inventory_restock_history
          WHERE item_id = $1
          ORDER BY date DESC, created_at DESC, id DESC`,
        [itemId],
    )
    return result.rows.map(mapHistory)
}

async function inTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await getPool().connect()
    try {
        await client.query("BEGIN")
        const result = await fn(client)
        await client.query("COMMIT")
        return result
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {})
        throw error
    } finally {
        client.release()
    }
}

export async function adjustInventoryStock(
    itemId: string,
    quantity: number,
): Promise<StockMutationResult> {
    return inTransaction(async (client) => {
        const current = await client.query(
            `SELECT stock FROM inventory_items WHERE id = $1 FOR UPDATE`,
            [itemId],
        )
        if (current.rows.length === 0) return { ok: false, reason: "not_found" }
        const available = Number(current.rows[0]!.stock ?? 0)
        const newStock = available + quantity
        if (newStock < 0) {
            return { ok: false, reason: "insufficient_stock", available }
        }
        const updated = await client.query(
            `UPDATE inventory_items
                SET stock = $2, updated_at = now()
              WHERE id = $1
              RETURNING id, cafe_id, name, sku, description, category, stock,
                        warning_threshold, expiry_date, cost_price, last_restocked,
                        link, status, created_at, updated_at`,
            [itemId, newStock],
        )
        const history = await client.query(
            `INSERT INTO inventory_restock_history
                (item_id, entry_type, date, quantity)
             VALUES ($1, 'adjustment', now(), $2)
             RETURNING id, item_id, entry_type, date, quantity, unit_cost,
                       total_amount, invoice_number, proof_url, supplier_name,
                       order_reference, created_at`,
            [itemId, quantity],
        )
        return {
            ok: true as const,
            item: mapItem(updated.rows[0]!),
            history: mapHistory(history.rows[0]!),
        }
    })
}

export async function restockInventoryItem(
    itemId: string,
    input: RestockInventoryInput,
): Promise<StockMutationResult> {
    return inTransaction(async (client) => {
        const current = await client.query(
            `SELECT stock, cost_price FROM inventory_items WHERE id = $1 FOR UPDATE`,
            [itemId],
        )
        if (current.rows.length === 0) return { ok: false, reason: "not_found" }
        const available = Number(current.rows[0]!.stock ?? 0)
        const newStock = available + input.quantity
        const costPrice =
            input.unitCost !== null
                ? input.unitCost
                : nullableNumber(current.rows[0]!.cost_price)
        const updated = await client.query(
            `UPDATE inventory_items
                SET stock = $2, cost_price = $3, last_restocked = now(),
                    updated_at = now()
              WHERE id = $1
              RETURNING id, cafe_id, name, sku, description, category, stock,
                        warning_threshold, expiry_date, cost_price, last_restocked,
                        link, status, created_at, updated_at`,
            [itemId, newStock, costPrice],
        )
        const history = await client.query(
            `INSERT INTO inventory_restock_history
                (item_id, entry_type, date, quantity, unit_cost, total_amount,
                 invoice_number, proof_url, supplier_name, order_reference)
             VALUES ($1, 'restock', now(), $2, $3, $4, $5, $6, $7, $8)
             RETURNING id, item_id, entry_type, date, quantity, unit_cost,
                       total_amount, invoice_number, proof_url, supplier_name,
                       order_reference, created_at`,
            [
                itemId,
                input.quantity,
                input.unitCost,
                input.totalAmount,
                input.invoiceNumber,
                input.proofUrl,
                input.supplierName,
                input.orderReference,
            ],
        )
        return {
            ok: true as const,
            item: mapItem(updated.rows[0]!),
            history: mapHistory(history.rows[0]!),
        }
    })
}

export async function getInventoryStats(
    cafeId: string,
): Promise<InventoryStatsRecord> {
    const result = await getPool().query(
        `SELECT
            count(*)::int AS total_items,
            count(*) FILTER (
                WHERE status = 'active' AND stock <= warning_threshold
            )::int AS low_stock_count,
            coalesce(
                sum(stock * cost_price) FILTER (
                    WHERE status = 'active' AND cost_price IS NOT NULL
                ),
                0
            )::float8 AS valuation
           FROM inventory_items
          WHERE cafe_id = $1`,
        [cafeId],
    )
    const row = result.rows[0] ?? {}
    return {
        totalItems: Number(row.total_items ?? 0),
        lowStockCount: Number(row.low_stock_count ?? 0),
        valuation: Number(row.valuation ?? 0),
    }
}
