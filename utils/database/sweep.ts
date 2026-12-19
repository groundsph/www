import type { Client } from "pg"
import { ALLERGENS } from "@/utils/allergens"

type Queryable = Pick<Client, "query">

export const MAX_CAFE_GALLERY = 12

/**
 * The rough bounding box of the Philippines used by the location parser in
 * `app/api/actions/location.ts`. Anything outside it is not a Philippine cafe.
 */
export const PHILIPPINES_BOUNDS = {
    minLat: 4,
    maxLat: 22,
    minLng: 116,
    maxLng: 128,
} as const

const ALLERGEN_SQL = ALLERGENS.map((token) => `'${token}'`).join(", ")

export interface DataSweepRow {
    key: string
    details: Record<string, unknown>
}

export interface DataSweepRuleResult {
    id: string
    description: string
    count: number
    rows: DataSweepRow[]
}

export interface DataSweepReport {
    format: 1
    database: string
    totalViolations: number
    rules: DataSweepRuleResult[]
}

export interface DataSweepRuleDefinition {
    id: string
    description: string
    sql: string
}

/**
 * Every query returns a stable `row_key` plus a JSON `details` object. Each is
 * ordered by its key so the same database state always produces the same
 * report, byte for byte.
 */
export const DATA_SWEEP_RULES: DataSweepRuleDefinition[] = [
    {
        id: "user_role_invalid",
        description:
            "user.role is null or outside the four roles (user, writer, moderator, admin)",
        sql: `
            SELECT u.id::text AS row_key,
                   jsonb_build_object('role', u.role) AS details
              FROM "user" u
             WHERE u.role IS NULL
                OR u.role NOT IN ('user', 'writer', 'moderator', 'admin')
             ORDER BY 1
        `,
    },
    {
        id: "review_rating_out_of_range",
        description: "reviews.rating is outside the accepted 1..5 range",
        sql: `
            SELECT r.id::text AS row_key,
                   jsonb_build_object('rating', r.rating) AS details
              FROM reviews r
             WHERE r.rating < 1 OR r.rating > 5
             ORDER BY 1
        `,
    },
    {
        id: "menu_item_price_negative",
        description: "cafe_menu_items.price is null or negative",
        sql: `
            SELECT m.id::text AS row_key,
                   jsonb_build_object('price', m.price) AS details
              FROM cafe_menu_items m
             WHERE m.price IS NULL OR m.price < 0
             ORDER BY 1
        `,
    },
    {
        id: "menu_item_allergen_invalid",
        description:
            "cafe_menu_items.allergens contains a token outside the closed Big 9 vocabulary",
        sql: `
            SELECT m.id::text AS row_key,
                   jsonb_build_object(
                       'allergens', to_jsonb(m.allergens),
                       'invalid_allergens', (
                           SELECT jsonb_agg(DISTINCT a)
                             FROM unnest(m.allergens) a
                            WHERE a NOT IN (${ALLERGEN_SQL})
                       )
                   ) AS details
              FROM cafe_menu_items m
             WHERE m.allergens IS NOT NULL
               AND EXISTS (
                   SELECT 1
                     FROM unnest(m.allergens) a
                    WHERE a NOT IN (${ALLERGEN_SQL})
               )
             ORDER BY 1
        `,
    },
    {
        id: "profile_dietary_allergen_invalid",
        description:
            "profiles.dietary_allergens contains a token outside the closed Big 9 vocabulary",
        sql: `
            SELECT p.id::text AS row_key,
                   jsonb_build_object(
                       'dietary_allergens', to_jsonb(p.dietary_allergens),
                       'invalid_allergens', (
                           SELECT jsonb_agg(DISTINCT a)
                             FROM unnest(p.dietary_allergens) a
                            WHERE a NOT IN (${ALLERGEN_SQL})
                       )
                   ) AS details
              FROM profiles p
             WHERE p.dietary_allergens IS NOT NULL
               AND EXISTS (
                   SELECT 1
                     FROM unnest(p.dietary_allergens) a
                    WHERE a NOT IN (${ALLERGEN_SQL})
               )
             ORDER BY 1
        `,
    },
    {
        id: "cafe_gallery_too_large",
        description: `cafes.gallery carries more than ${MAX_CAFE_GALLERY} images`,
        sql: `
            SELECT c.id::text AS row_key,
                   jsonb_build_object(
                       'gallery_count', cardinality(c.gallery),
                       'max_gallery', ${MAX_CAFE_GALLERY}
                   ) AS details
              FROM cafes c
             WHERE c.gallery IS NOT NULL
               AND cardinality(c.gallery) > ${MAX_CAFE_GALLERY}
             ORDER BY 1
        `,
    },
    {
        id: "cafe_coordinates_outside_philippines",
        description: "cafes.lat/lng fall outside the Philippines bounding box",
        sql: `
            SELECT c.id::text AS row_key,
                   jsonb_build_object('lat', c.lat, 'lng', c.lng) AS details
              FROM cafes c
             WHERE c.lat IS NOT NULL
               AND c.lng IS NOT NULL
               AND (
                   c.lat NOT BETWEEN ${PHILIPPINES_BOUNDS.minLat} AND ${PHILIPPINES_BOUNDS.maxLat}
                   OR c.lng NOT BETWEEN ${PHILIPPINES_BOUNDS.minLng} AND ${PHILIPPINES_BOUNDS.maxLng}
               )
             ORDER BY 1
        `,
    },
    {
        id: "cafe_required_location_missing",
        description:
            "a non-hidden-gem cafe is missing coordinates or an address",
        sql: `
            SELECT c.id::text AS row_key,
                   jsonb_build_object(
                       'lat', c.lat,
                       'lng', c.lng,
                       'address_display', c.address_display,
                       'is_hidden_gem', c.is_hidden_gem
                   ) AS details
              FROM cafes c
             WHERE c.is_hidden_gem IS NOT TRUE
               AND (
                   c.lat IS NULL
                   OR c.lng IS NULL
                   OR btrim(coalesce(c.address_display, '')) = ''
               )
             ORDER BY 1
        `,
    },
    {
        id: "cafe_owner_orphan",
        description: "cafes.owner_ids names a profile that does not exist",
        sql: `
            SELECT c.id::text AS row_key,
                   jsonb_build_object(
                       'owner_ids', to_jsonb(c.owner_ids),
                       'missing_owner_ids', (
                           SELECT jsonb_agg(DISTINCT oid)
                             FROM unnest(c.owner_ids) oid
                            WHERE NOT EXISTS (
                                SELECT 1 FROM profiles p WHERE p.id = oid
                            )
                       )
                   ) AS details
              FROM cafes c
             WHERE c.owner_ids IS NOT NULL
               AND EXISTS (
                   SELECT 1
                     FROM unnest(c.owner_ids) oid
                    WHERE NOT EXISTS (
                        SELECT 1 FROM profiles p WHERE p.id = oid
                    )
               )
             ORDER BY 1
        `,
    },
    {
        id: "cafe_price_level_drift",
        description:
            "cafes.price_level disagrees with the average of its available menu items (>= 5 items)",
        sql: `
            SELECT c.id::text AS row_key,
                   jsonb_build_object(
                       'stored', c.price_level::text,
                       'expected', x.expected_level,
                       'available_items', s.item_count,
                       'average_price', s.average_price
                   ) AS details
              FROM cafes c
             CROSS JOIN LATERAL (
                 SELECT count(*)::int AS item_count,
                        avg(i.price::double precision) AS average_price
                   FROM cafe_menu_items i
                  WHERE i.cafe_id = c.id
                    AND i.is_available IS TRUE
             ) s
             CROSS JOIN LATERAL (
                 SELECT CASE
                     WHEN s.average_price >= 400 THEN 'luxury'
                     WHEN s.average_price >= 250 THEN 'premium'
                     WHEN s.average_price >= 150 THEN 'mid'
                     WHEN s.average_price >= 0 THEN 'budget'
                     ELSE 'luxury'
                 END AS expected_level
             ) x
             WHERE s.item_count >= 5
               AND c.price_level::text IS DISTINCT FROM x.expected_level
             ORDER BY 1
        `,
    },
    {
        id: "menu_suggestion_target_orphan",
        description:
            "menu_item_suggestions.target_item_id points at a menu item that does not exist",
        sql: `
            SELECT s.id::text AS row_key,
                   jsonb_build_object('target_item_id', s.target_item_id) AS details
              FROM menu_item_suggestions s
             WHERE s.target_item_id IS NOT NULL
               AND NOT EXISTS (
                   SELECT 1 FROM cafe_menu_items i WHERE i.id = s.target_item_id
               )
             ORDER BY 1
        `,
    },
    {
        id: "visit_too_many_companions",
        description: "cafe_visits.companions carries more than 5 people",
        sql: `
            SELECT v.id::text AS row_key,
                   jsonb_build_object(
                       'companion_count', cardinality(v.companions),
                       'companions', to_jsonb(v.companions)
                   ) AS details
              FROM cafe_visits v
             WHERE v.companions IS NOT NULL
               AND cardinality(v.companions) > 5
             ORDER BY 1
        `,
    },
    {
        id: "visit_companion_is_self",
        description: "cafe_visits.companions includes the visiting user",
        sql: `
            SELECT v.id::text AS row_key,
                   jsonb_build_object(
                       'user_id', v.user_id,
                       'companions', to_jsonb(v.companions)
                   ) AS details
              FROM cafe_visits v
             WHERE v.companions IS NOT NULL
               AND v.user_id = ANY(v.companions)
             ORDER BY 1
        `,
    },
    {
        id: "visit_companion_unknown",
        description: "cafe_visits.companions names a profile that does not exist",
        sql: `
            SELECT v.id::text AS row_key,
                   jsonb_build_object(
                       'companions', to_jsonb(v.companions),
                       'missing_companion_ids', (
                           SELECT jsonb_agg(DISTINCT cid)
                             FROM unnest(v.companions) cid
                            WHERE NOT EXISTS (
                                SELECT 1 FROM profiles p WHERE p.id = cid
                            )
                       )
                   ) AS details
              FROM cafe_visits v
             WHERE v.companions IS NOT NULL
               AND EXISTS (
                   SELECT 1
                     FROM unnest(v.companions) cid
                    WHERE NOT EXISTS (
                        SELECT 1 FROM profiles p WHERE p.id = cid
                    )
               )
             ORDER BY 1
        `,
    },
    {
        id: "discount_campaign_invalid",
        description:
            "discount_campaigns has an invalid redemption cap, per-user cap, discount value or date range",
        sql: `
            SELECT c.id::text AS row_key,
                   jsonb_build_object(
                       'discount_type', c.discount_type,
                       'discount_value', c.discount_value,
                       'max_redemptions', c.max_redemptions,
                       'max_per_user', c.max_per_user,
                       'start_date', c.start_date,
                       'end_date', c.end_date
                   ) AS details
              FROM discount_campaigns c
             WHERE c.max_redemptions < 1
                OR c.max_per_user IS NULL
                OR c.max_per_user < 1
                OR c.discount_value < 0
                OR (
                    c.discount_type = 'percentage'
                    AND (c.discount_value <= 0 OR c.discount_value > 100)
                )
                OR c.end_date <= c.start_date
             ORDER BY 1
        `,
    },
    {
        id: "discount_campaign_redemptions_drift",
        description:
            "discount_campaigns.current_redemptions disagrees with its redemption log count",
        sql: `
            SELECT c.id::text AS row_key,
                   jsonb_build_object(
                       'stored', c.current_redemptions,
                       'actual', x.actual
                   ) AS details
              FROM discount_campaigns c
             CROSS JOIN LATERAL (
                 SELECT count(*)::int AS actual
                   FROM voucher_redemption_logs l
                  WHERE l.campaign_id = c.id
             ) x
             WHERE coalesce(c.current_redemptions, 0) <> x.actual
             ORDER BY 1
        `,
    },
    {
        id: "discount_campaign_oversold",
        description:
            "discount_campaigns has more redemptions than max_redemptions",
        sql: `
            SELECT c.id::text AS row_key,
                   jsonb_build_object(
                       'redemptions', x.actual,
                       'stored', c.current_redemptions,
                       'max_redemptions', c.max_redemptions
                   ) AS details
              FROM discount_campaigns c
             CROSS JOIN LATERAL (
                 SELECT count(*)::int AS actual
                   FROM voucher_redemption_logs l
                  WHERE l.campaign_id = c.id
             ) x
             WHERE x.actual > c.max_redemptions
                OR coalesce(c.current_redemptions, 0) > c.max_redemptions
             ORDER BY 1
        `,
    },
    {
        id: "discount_voucher_redeemed_twice",
        description: "a discount voucher has more than one redemption log",
        sql: `
            SELECT l.voucher_id::text AS row_key,
                   jsonb_build_object(
                       'redemption_count', count(*),
                       'log_ids', jsonb_agg(l.id::text ORDER BY l.id)
                   ) AS details
              FROM voucher_redemption_logs l
             GROUP BY l.voucher_id
            HAVING count(*) > 1
             ORDER BY 1
        `,
    },
    {
        id: "discount_max_per_user_exceeded",
        description:
            "a user holds more claimed/redeemed vouchers than the campaign's max_per_user",
        sql: `
            SELECT (v.campaign_id::text || ':' || v.user_id::text) AS row_key,
                   jsonb_build_object(
                       'campaign_id', v.campaign_id,
                       'user_id', v.user_id,
                       'vouchers', count(*),
                       'max_per_user', c.max_per_user
                   ) AS details
              FROM discount_vouchers v
              JOIN discount_campaigns c ON c.id = v.campaign_id
             WHERE v.user_id IS NOT NULL
               AND v.status IN ('claimed', 'redeemed')
             GROUP BY v.campaign_id, v.user_id, c.max_per_user
            HAVING count(*) > c.max_per_user
             ORDER BY 1
        `,
    },
    {
        id: "review_likes_count_drift",
        description:
            "reviews.likes_count disagrees with the like rows in review_interactions",
        sql: `
            SELECT r.id::text AS row_key,
                   jsonb_build_object(
                       'stored', r.likes_count,
                       'actual', x.actual
                   ) AS details
              FROM reviews r
             CROSS JOIN LATERAL (
                 SELECT count(*)::int AS actual
                   FROM review_interactions i
                  WHERE i.review_id = r.id
                    AND i.interaction_type = 'like'
             ) x
             WHERE coalesce(r.likes_count, 0) <> x.actual
             ORDER BY 1
        `,
    },
    {
        id: "review_duplicate_like",
        description: "a user has more than one like row on the same review",
        sql: `
            SELECT (i.review_id::text || ':' || i.user_id::text) AS row_key,
                   jsonb_build_object(
                       'review_id', i.review_id,
                       'user_id', i.user_id,
                       'like_rows', count(*),
                       'interaction_ids', jsonb_agg(i.id::text ORDER BY i.id)
                   ) AS details
              FROM review_interactions i
             WHERE i.interaction_type = 'like'
             GROUP BY i.review_id, i.user_id
            HAVING count(*) > 1
             ORDER BY 1
        `,
    },
    {
        id: "collection_likes_count_drift",
        description:
            "collections.likes_count disagrees with its collection_likes rows",
        sql: `
            SELECT c.id::text AS row_key,
                   jsonb_build_object(
                       'stored', c.likes_count,
                       'actual', x.actual
                   ) AS details
              FROM collections c
             CROSS JOIN LATERAL (
                 SELECT count(*)::int AS actual
                   FROM collection_likes l
                  WHERE l.collection_id = c.id
             ) x
             WHERE coalesce(c.likes_count, 0) <> x.actual
             ORDER BY 1
        `,
    },
    {
        id: "collection_item_count_drift",
        description:
            "collections.item_count disagrees with the length of items",
        sql: `
            SELECT c.id::text AS row_key,
                   jsonb_build_object(
                       'stored', c.item_count,
                       'actual', CASE
                           WHEN jsonb_typeof(c.items) = 'array' THEN jsonb_array_length(c.items)
                           ELSE 0
                       END
                   ) AS details
              FROM collections c
             WHERE coalesce(c.item_count, 0) <> CASE
                 WHEN jsonb_typeof(c.items) = 'array' THEN jsonb_array_length(c.items)
                 ELSE 0
             END
             ORDER BY 1
        `,
    },
    {
        id: "collection_saves_count_drift",
        description:
            "collections.saves_count disagrees with its collection_saves rows",
        sql: `
            SELECT c.id::text AS row_key,
                   jsonb_build_object(
                       'stored', c.saves_count,
                       'actual', x.actual
                   ) AS details
              FROM collections c
             CROSS JOIN LATERAL (
                 SELECT count(*)::int AS actual
                   FROM collection_saves s
                  WHERE s.collection_id = c.id
             ) x
             WHERE coalesce(c.saves_count, 0) <> x.actual
             ORDER BY 1
        `,
    },
    {
        id: "cafe_crawl_likes_count_drift",
        description:
            "cafe_crawls.likes_count disagrees with its cafe_crawl_likes rows",
        sql: `
            SELECT c.id::text AS row_key,
                   jsonb_build_object(
                       'stored', c.likes_count,
                       'actual', x.actual
                   ) AS details
              FROM cafe_crawls c
             CROSS JOIN LATERAL (
                 SELECT count(*)::int AS actual
                   FROM cafe_crawl_likes l
                  WHERE l.crawl_id = c.id
             ) x
             WHERE coalesce(c.likes_count, 0) <> x.actual
             ORDER BY 1
        `,
    },
    {
        id: "cafe_crawl_item_count_drift",
        description:
            "cafe_crawls.item_count disagrees with its cafe_crawl_items rows",
        sql: `
            SELECT c.id::text AS row_key,
                   jsonb_build_object(
                       'stored', c.item_count,
                       'actual', x.actual
                   ) AS details
              FROM cafe_crawls c
             CROSS JOIN LATERAL (
                 SELECT count(*)::int AS actual
                   FROM cafe_crawl_items i
                  WHERE i.crawl_id = c.id
             ) x
             WHERE coalesce(c.item_count, 0) <> x.actual
             ORDER BY 1
        `,
    },
    {
        id: "cafe_crawl_saves_count_drift",
        description:
            "cafe_crawls.saves_count disagrees with its cafe_crawl_saves rows",
        sql: `
            SELECT c.id::text AS row_key,
                   jsonb_build_object(
                       'stored', c.saves_count,
                       'actual', x.actual
                   ) AS details
              FROM cafe_crawls c
             CROSS JOIN LATERAL (
                 SELECT count(*)::int AS actual
                   FROM cafe_crawl_saves s
                  WHERE s.crawl_id = c.id
             ) x
             WHERE coalesce(c.saves_count, 0) <> x.actual
             ORDER BY 1
        `,
    },
    {
        id: "cafe_multiple_showcase_items",
        description:
            "a cafe has more than one menu item marked as the single showcase item",
        sql: `
            SELECT i.cafe_id::text AS row_key,
                   jsonb_build_object(
                       'cafe_id', i.cafe_id,
                       'showcase_count', count(*),
                       'item_ids', jsonb_agg(i.id::text ORDER BY i.id)
                   ) AS details
              FROM cafe_menu_items i
             WHERE i.is_showcased IS TRUE
             GROUP BY i.cafe_id
            HAVING count(*) > 1
             ORDER BY 1
        `,
    },
]

export async function readDatabaseName(client: Queryable): Promise<string> {
    const result = await client.query<{ database: string }>(
        "SELECT current_database() AS database"
    )
    return result.rows[0]?.database ?? "unknown"
}

export async function runDataSweep(
    client: Queryable
): Promise<DataSweepReport> {
    const database = await readDatabaseName(client)
    const rules: DataSweepRuleResult[] = []

    for (const rule of DATA_SWEEP_RULES) {
        const result = await client.query<{
            row_key: string
            details: Record<string, unknown>
        }>(rule.sql)
        const rows = result.rows
            .map((row) => ({
                key: String(row.row_key),
                details: (row.details ?? {}) as Record<string, unknown>,
            }))
            .sort((a, b) => a.key.localeCompare(b.key))
        rules.push({
            id: rule.id,
            description: rule.description,
            count: rows.length,
            rows,
        })
    }

    return {
        format: 1,
        database,
        totalViolations: rules.reduce((sum, rule) => sum + rule.count, 0),
        rules,
    }
}

function stableValue(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(stableValue)
    if (value && typeof value === "object") {
        const record = value as Record<string, unknown>
        const sorted: Record<string, unknown> = {}
        for (const key of Object.keys(record).sort()) {
            sorted[key] = stableValue(record[key])
        }
        return sorted
    }
    return value
}

export function serializeDataSweepReport(report: DataSweepReport): string {
    return `${JSON.stringify(stableValue(report), null, 2)}\n`
}

export interface DataSweepArtefact {
    label: string
    path?: string
    sha256?: string
    manifestPath?: string
}

export function formatDataSweepMarkdown(
    report: DataSweepReport,
    options: { artefact?: DataSweepArtefact } = {}
): string {
    const lines: string[] = [
        "# Shared-invariants data sweep",
        "",
        `- Database: \`${report.database}\``,
        `- Rules evaluated: ${report.rules.length}`,
        `- Total findings: ${report.totalViolations}`,
    ]

    if (options.artefact) {
        lines.push(`- Restored-copy artefact: \`${options.artefact.label}\``)
        if (options.artefact.path) {
            lines.push(`- Artefact path: \`${options.artefact.path}\``)
        }
        if (options.artefact.sha256) {
            lines.push(`- Artefact SHA-256: \`${options.artefact.sha256}\``)
        }
        if (options.artefact.manifestPath) {
            lines.push(`- Backup manifest: \`${options.artefact.manifestPath}\``)
        }
    }

    lines.push(
        "",
        "Reproducible: running the same sweep against the same database state produces",
        "the same counts, rows and details, in the same order.",
        "",
        "## Rule summary",
        "",
        "| Rule | Findings | Description |",
        "| :--- | ---: | :--- |"
    )
    for (const rule of report.rules) {
        lines.push(`| \`${rule.id}\` | ${rule.count} | ${rule.description} |`)
    }

    lines.push("", "## Findings", "")
    const findings = report.rules.filter((rule) => rule.count > 0)
    if (findings.length === 0) {
        lines.push("No stored row violates any rule.")
    } else {
        for (const rule of findings) {
            lines.push(`### \`${rule.id}\` — ${rule.count}`, "")
            for (const row of rule.rows) {
                lines.push(
                    `- \`${row.key}\`: \`${JSON.stringify(stableValue(row.details))}\``
                )
            }
            lines.push("")
        }
    }

    return `${lines.join("\n").trimEnd()}\n`
}
