import { describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import path from "node:path"
import { Client } from "pg"

const apiRoot = path.resolve(import.meta.dir, "../..")
const migrationsDir = path.resolve(apiRoot, "../drizzle/migrations")
const journal = JSON.parse(
    readFileSync(path.join(migrationsDir, "meta", "_journal.json"), "utf-8"),
) as { entries: Array<{ idx: number; when: number; tag: string }> }

function migrationTag(): string {
    const entry = journal.entries.find((candidate) =>
        candidate.tag.startsWith("0052_"),
    )
    if (!entry) throw new Error("0052 migration missing from journal")
    return entry.tag
}

const migrationSql = readFileSync(
    path.join(migrationsDir, `${migrationTag()}.sql`),
    "utf-8",
)

function migrationStatements(): string[] {
    return migrationSql
        .split("--> statement-breakpoint")
        .map((statement) => statement.trim())
        .filter((statement) => statement.length > 0)
}

function configuredDatabaseUrl(): string | null {
    const explicit = process.env.MIGRATION_TEST_DATABASE_URL
    if (explicit) return safeUrl(explicit)
    const fallback = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
    if (!fallback) return null
    try {
        const database = decodeURIComponent(
            new URL(fallback).pathname.replace(/^\//, ""),
        )
        if (database === "groundsph") return null
        if (database === "groundsph_test" || database.includes("scratch")) {
            return fallback
        }
        return null
    } catch {
        return null
    }
}

function safeUrl(url: string): string | null {
    try {
        const database = decodeURIComponent(new URL(url).pathname.replace(/^\//, ""))
        return database === "groundsph" ? null : url
    } catch {
        return null
    }
}

const databaseUrl = configuredDatabaseUrl()

const SURVIVOR_SLUG = "mimosa-cat-cafe-surigao-city-surigao-del-norte"
const DUPLICATE_SLUG = "mimoosa-cat-cafe-surigao-city-surigao-del-norte"
const SURVIVOR_NAME = "Mimoosa Cats Café"
const SURVIVOR_ADDRESS =
    "2nd floor, Laugo Animal Hospital, 86 Borromeo St, Brgy. Taft, Surigao City, 8400 Surigao del Norte"
const SURVIVOR_EMAIL = "mimoosacatscafe@gmail.com"
const DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const

async function withRollback(
    fn: (client: Client) => Promise<void>,
): Promise<void> {
    const client = new Client({ connectionString: databaseUrl! })
    await client.connect()
    try {
        await client.query("BEGIN")
        await fn(client)
    } finally {
        await client.query("ROLLBACK").catch(() => {})
        await client.end().catch(() => {})
    }
}

async function runMigration(client: Client): Promise<void> {
    for (const statement of migrationStatements()) {
        await client.query(statement)
    }
}

interface FixtureIds {
    survivorId: string
    duplicateId: string
    otherCafeId: string
    userA: string
    userB: string
    userC: string
    conflictVisitId: string
    movedVisitId: string
    conflictReportId: string
    movedReportId: string
    conflictSnapshotId: string
    movedSnapshotId: string
    collectionA: string
    collectionB: string
    crawlId: string
    crawlItemId: string
    menuItemId: string
    storyId: string
    suggestionId: string
    movedTables: Array<{ table: string; column: string; id: string }>
}

async function seed(client: Client): Promise<FixtureIds> {
    const survivorId = randomUUID()
    const duplicateId = randomUUID()
    const otherCafeId = randomUUID()
    const userA = randomUUID()
    const userB = randomUUID()
    const userC = randomUUID()
    const suffix = randomUUID().slice(0, 8)

    for (const [id, name, passport] of [
        [
            userA,
            "Merge Fixture A",
            {
                favorite_ids: [survivorId, duplicateId, otherCafeId],
                wishlist_ids: [duplicateId],
                visited_ids: [duplicateId],
                visits: [
                    { cafe_id: duplicateId, visited_at: "2026-12-01T02:00:00.000Z" },
                    { cafe_id: otherCafeId, visited_at: "2026-12-02T02:00:00.000Z" },
                ],
                keep_me: "yes",
            },
        ],
        [userB, "Merge Fixture B", { favorite_ids: [duplicateId] }],
        [userC, "Merge Fixture C", null],
    ] as const) {
        await client.query(
            `INSERT INTO "user" (id, name, email, username, passport)
             VALUES ($1, $2, $3, $4, $5::jsonb)`,
            [
                id,
                name,
                `merge-${suffix}-${id}@example.test`,
                `merge_${suffix}_${id.slice(0, 8)}`,
                passport === null ? null : JSON.stringify(passport),
            ],
        )
    }

    await client.query(
        `INSERT INTO cafes
            (id, name, slug, address_display, city_municipality, province, region,
             price_level, lat, lng, email, operating_hours, thumbnail, description, is_published)
         VALUES
            ($1, 'Mimosa Cat Cafe', $2, 'Old survivor address', 'Surigao City',
             'Surigao del Norte', 'Caraga', 'mid', 10.32192, 123.981, NULL,
             '[]'::jsonb, 'survivor-photo.jpg', 'survivor description', true),
            ($3, 'Mimoosa Cat Cafe', $4, 'Old duplicate address', 'Cebu City',
             'Cebu', 'Central Visayas', 'mid', 10.32192, 123.981, $5,
             '[]'::jsonb, 'duplicate-photo.jpg', 'duplicate description', true)`,
        [survivorId, SURVIVOR_SLUG, duplicateId, DUPLICATE_SLUG, SURVIVOR_EMAIL],
    )

    await client.query(
        `INSERT INTO cafe_rating_stats
            (cafe_id, average_rating, total_reviews, rating_distribution)
         VALUES
            ($1, 1.0, 99, '{"5": 99}'::jsonb),
            ($2, 3.0, 1, '{"3": 1}'::jsonb)`,
        [survivorId, duplicateId],
    )

    const reviews = [
        [randomUUID(), survivorId, userA, 5, "published"],
        [randomUUID(), duplicateId, userB, 3, "published"],
        [randomUUID(), duplicateId, userC, 1, "hidden"],
    ]
    for (const [id, cafeId, userId, rating, status] of reviews) {
        await client.query(
            `INSERT INTO reviews (id, cafe_id, user_id, rating, comment, status)
             VALUES ($1, $2, $3, $4, 'fixture review', $5::review_status)`,
            [id, cafeId, userId, rating, status],
        )
    }

    const conflictVisitId = randomUUID()
    const movedVisitId = randomUUID()
    await client.query(
        `INSERT INTO cafe_visits (id, user_id, cafe_id, visited_at)
         VALUES
            ($1, $3, $5, '2026-12-01T04:00:00.000Z'),
            ($2, $4, $6, '2026-12-02T04:00:00.000Z'),
            ($7, $3, $6, '2026-12-01T06:00:00.000Z'),
            ($8, $9, $5, '2026-12-02T04:00:00.000Z')`,
        [
            randomUUID(),
            movedVisitId,
            userA,
            userB,
            survivorId,
            duplicateId,
            conflictVisitId,
            randomUUID(),
            userC,
        ],
    )

    const conflictReportId = randomUUID()
    const movedReportId = randomUUID()
    await client.query(
        `INSERT INTO cafe_reports (id, cafe_id, user_id, reason)
         VALUES
            ($1, $4, $5, 'other'),
            ($2, $6, $5, 'other'),
            ($3, $6, $7, 'other')`,
        [
            randomUUID(),
            conflictReportId,
            movedReportId,
            survivorId,
            userA,
            duplicateId,
            userB,
        ],
    )

    const conflictSnapshotId = randomUUID()
    const movedSnapshotId = randomUUID()
    await client.query(
        `INSERT INTO monthly_leaderboard_snapshots
            (id, type, year_month, rank, score, cafe_id)
         VALUES
            ($1, 'cafe', '2026-11', 1, 10, $4),
            ($2, 'cafe', '2026-11', 2, 20, $5),
            ($3, 'cafe', '2026-10', 1, 10, $4)`,
        [conflictSnapshotId, randomUUID(), movedSnapshotId, duplicateId, survivorId],
    )

    const collectionA = randomUUID()
    const collectionB = randomUUID()
    const itemsA = JSON.stringify([
        { cafeId: duplicateId, note: "dup note" },
        { cafeId: survivorId, note: "survivor note" },
        { cafeId: otherCafeId, note: "other note" },
    ])
    const itemsB = JSON.stringify([{ cafeId: duplicateId, note: "only dup" }])
    await client.query(
        `INSERT INTO collections (id, user_id, title, slug, items, item_count)
         VALUES
            ($1, $3, 'Collection A', $5, $6::jsonb, 3),
            ($2, $4, 'Collection B', $7, $8::jsonb, 1)`,
        [
            collectionA,
            collectionB,
            userA,
            userB,
            `collection-a-${suffix}`,
            itemsA,
            `collection-b-${suffix}`,
            itemsB,
        ],
    )

    const crawlId = randomUUID()
    const crawlItemId = randomUUID()
    const survivorCrawlItemId = randomUUID()
    await client.query(
        `INSERT INTO cafe_crawls (id, user_id, title, slug)
         VALUES ($1, $2, 'Crawl A', $3)`,
        [crawlId, userA, `crawl-a-${suffix}`],
    )
    await client.query(
        `INSERT INTO cafe_crawl_items (id, crawl_id, cafe_id, sort_order)
         VALUES ($1, $2, $3, 0), ($4, $2, $5, 1)`,
        [crawlItemId, crawlId, duplicateId, survivorCrawlItemId, survivorId],
    )

    const menuItemId = randomUUID()
    await client.query(
        `INSERT INTO cafe_menu_items (id, cafe_id, name, category, price)
         VALUES ($1, $2, 'Latte', 'coffee', 150)`,
        [menuItemId, duplicateId],
    )
    const storyId = randomUUID()
    await client.query(
        `INSERT INTO cafe_stories (id, cafe_id, content)
         VALUES ($1, $2, 'duplicate story')`,
        [storyId, duplicateId],
    )
    const suggestionId = randomUUID()
    await client.query(
        `INSERT INTO menu_item_suggestions
            (id, cafe_id, user_id, type, suggested_data)
         VALUES ($1, $2, $3, 'add', '{}'::jsonb)`,
        [suggestionId, duplicateId, userA],
    )

    const movedTables: Array<{ table: string; column: string; id: string }> = []
    const ocrId = randomUUID()
    await client.query(
        `INSERT INTO ai_ocr_jobs (id, user_id, cafe_id, cafe_slug)
         VALUES ($1, $2, $3, $4)`,
        [ocrId, userA, duplicateId, DUPLICATE_SLUG],
    )
    movedTables.push({ table: "ai_ocr_jobs", column: "cafe_id", id: ocrId })

    const blogId = randomUUID()
    await client.query(
        `INSERT INTO blog_posts
            (id, author_id, cafe_id, title, slug, content, tagged_cafe_ids)
         VALUES ($1, $2, $3, 'Blog', $4, 'content', $5::uuid[])`,
        [blogId, userA, duplicateId, `blog-${suffix}`, [duplicateId, survivorId, otherCafeId]],
    )
    movedTables.push({ table: "blog_posts", column: "cafe_id", id: blogId })

    const claimId = randomUUID()
    await client.query(
        `INSERT INTO cafe_claims (id, cafe_id, user_id, proof_text)
         VALUES ($1, $2, $3, 'proof')`,
        [claimId, duplicateId, userA],
    )
    movedTables.push({ table: "cafe_claims", column: "cafe_id", id: claimId })

    movedTables.push({ table: "cafe_crawl_items", column: "cafe_id", id: crawlItemId })

    const editSuggestionId = randomUUID()
    await client.query(
        `INSERT INTO cafe_edit_suggestions (id, cafe_id, user_id, suggested_changes)
         VALUES ($1, $2, $3, '{}'::jsonb)`,
        [editSuggestionId, duplicateId, userA],
    )
    movedTables.push({
        table: "cafe_edit_suggestions",
        column: "cafe_id",
        id: editSuggestionId,
    })

    const pageViewId = randomUUID()
    await client.query(
        `INSERT INTO cafe_page_views (id, cafe_id) VALUES ($1, $2)`,
        [pageViewId, duplicateId],
    )
    movedTables.push({ table: "cafe_page_views", column: "cafe_id", id: pageViewId })

    const contributionId = randomUUID()
    await client.query(
        `INSERT INTO contribution_logs (id, user_id, cafe_id, action_type)
         VALUES ($1, $2, $3, 'CREATE'::contribution_action_type)`,
        [contributionId, userA, duplicateId],
    )
    movedTables.push({
        table: "contribution_logs",
        column: "cafe_id",
        id: contributionId,
    })

    const campaignId = randomUUID()
    const voucherId = randomUUID()
    await client.query(
        `INSERT INTO discount_campaigns
            (id, cafe_id, name, discount_type, discount_value, max_redemptions,
             start_date, end_date, created_by)
         VALUES ($1, $2, 'Campaign', 'percentage', 10, 5, now(), now() + interval '1 day', $3)`,
        [campaignId, duplicateId, userA],
    )
    movedTables.push({
        table: "discount_campaigns",
        column: "cafe_id",
        id: campaignId,
    })
    await client.query(
        `INSERT INTO discount_vouchers (id, campaign_id, code, redeemed_by_cafe_id)
         VALUES ($1, $2, $3, $4)`,
        [voucherId, campaignId, `VOUCHER-${suffix}`, duplicateId],
    )
    movedTables.push({
        table: "discount_vouchers",
        column: "redeemed_by_cafe_id",
        id: voucherId,
    })
    const redemptionId = randomUUID()
    await client.query(
        `INSERT INTO voucher_redemption_logs
            (id, voucher_id, campaign_id, cafe_id, redeemed_by, code,
             discount_type, discount_value, redemption_method)
         VALUES ($1, $2, $3, $4, $5, $6, 'percentage', 10, 'qr')`,
        [redemptionId, voucherId, campaignId, duplicateId, userA, `VOUCHER-${suffix}`],
    )
    movedTables.push({
        table: "voucher_redemption_logs",
        column: "cafe_id",
        id: redemptionId,
    })

    const eventId = randomUUID()
    await client.query(
        `INSERT INTO events (id, title, start_date, cafe_id)
         VALUES ($1, 'Event', now(), $2)`,
        [eventId, duplicateId],
    )
    movedTables.push({ table: "events", column: "cafe_id", id: eventId })

    const featuredId = randomUUID()
    await client.query(
        `INSERT INTO featured_schedules
            (id, cafe_id, slot_type, start_date, end_date)
         VALUES ($1, $2, 'hero'::slot_type, now(), now() + interval '1 day')`,
        [featuredId, duplicateId],
    )
    movedTables.push({
        table: "featured_schedules",
        column: "cafe_id",
        id: featuredId,
    })

    const inventoryId = randomUUID()
    await client.query(
        `INSERT INTO inventory_items (id, cafe_id, name, category)
         VALUES ($1, $2, 'Beans', 'ingredient')`,
        [inventoryId, duplicateId],
    )
    movedTables.push({
        table: "inventory_items",
        column: "cafe_id",
        id: inventoryId,
    })

    const mallVerificationId = randomUUID()
    const mallLinkedId = randomUUID()
    await client.query(
        `INSERT INTO mall_cafe_verifications
            (id, cafe_id, submitted_by, verification_type, linked_branch_id)
         VALUES
            ($1, $3, $5, 'owner', NULL),
            ($2, $6, $5, 'owner', $4)`,
        [
            mallVerificationId,
            mallLinkedId,
            duplicateId,
            duplicateId,
            userA,
            survivorId,
        ],
    )
    movedTables.push({
        table: "mall_cafe_verifications",
        column: "cafe_id",
        id: mallVerificationId,
    })
    movedTables.push({
        table: "mall_cafe_verifications",
        column: "linked_branch_id",
        id: mallLinkedId,
    })

    const ownerVerificationId = randomUUID()
    await client.query(
        `INSERT INTO owner_verification_requests (id, user_id, cafe_id, verification_type)
         VALUES ($1, $2, $3, 'owner')`,
        [ownerVerificationId, userA, duplicateId],
    )
    movedTables.push({
        table: "owner_verification_requests",
        column: "cafe_id",
        id: ownerVerificationId,
    })

    const presenceId = randomUUID()
    await client.query(
        `INSERT INTO presence_sessions (id, user_id, cafe_id, verdict, evidence)
         VALUES ($1, $2, $3, 'present', '{}'::jsonb)`,
        [presenceId, userA, duplicateId],
    )
    movedTables.push({
        table: "presence_sessions",
        column: "cafe_id",
        id: presenceId,
    })
    const visitTokenId = randomUUID()
    await client.query(
        `INSERT INTO visit_tokens
            (id, token_hash, user_id, cafe_id, presence_session_id, expires_at)
         VALUES ($1, $2, $3, $4, $5, now() + interval '1 hour')`,
        [visitTokenId, `token-${suffix}`, userA, duplicateId, presenceId],
    )
    movedTables.push({ table: "visit_tokens", column: "cafe_id", id: visitTokenId })

    return {
        survivorId,
        duplicateId,
        otherCafeId,
        userA,
        userB,
        userC,
        conflictVisitId,
        movedVisitId,
        conflictReportId,
        movedReportId,
        conflictSnapshotId,
        movedSnapshotId,
        collectionA,
        collectionB,
        crawlId,
        crawlItemId,
        menuItemId,
        storyId,
        suggestionId,
        movedTables,
    }
}

async function expectMoved(
    client: Client,
    table: string,
    column: string,
    id: string,
    survivorId: string,
): Promise<void> {
    const result = await client.query<{ value: string | null }>(
        `SELECT "${column}"::text AS value FROM "${table}" WHERE id = $1`,
        [id],
    )
    expect(result.rows[0]?.value, `${table}.${column}`).toBe(survivorId)
}

async function assertMerged(client: Client, ids: FixtureIds): Promise<void> {
    const cafes = await client.query<{
        id: string
        name: string
        slug: string
        address_display: string
        lat: number
        lng: number
        email: string | null
        operating_hours: unknown
        is_published: boolean
        thumbnail: string | null
        description: string | null
    }>(
        `SELECT id, name, slug, address_display, lat, lng, email, operating_hours,
                is_published, thumbnail, description
           FROM cafes
          WHERE id = ANY($1::uuid[])`,
        [[ids.survivorId, ids.duplicateId]],
    )
    const survivor = cafes.rows.find((row) => row.id === ids.survivorId)
    const duplicate = cafes.rows.find((row) => row.id === ids.duplicateId)
    expect(survivor).toBeDefined()
    expect(duplicate).toBeDefined()

    expect(survivor?.name).toBe(SURVIVOR_NAME)
    expect(survivor?.slug).toBe(SURVIVOR_SLUG)
    expect(survivor?.address_display).toBe(SURVIVOR_ADDRESS)
    expect(survivor?.lat).toBeCloseTo(9.789185, 5)
    expect(survivor?.lng).toBeCloseTo(125.496947, 5)
    expect(survivor?.email).toBe(SURVIVOR_EMAIL)
    expect(survivor?.is_published).toBe(true)
    expect(Array.isArray(survivor?.operating_hours)).toBe(true)
    const hours = survivor?.operating_hours as Array<Record<string, unknown>>
    expect(hours).toHaveLength(7)
    for (const day of DAY_KEYS) {
        const entry = hours.find((hour) => hour.day === day)
        expect(entry, `hours for ${day}`).toEqual({
            day,
            open: "10:00",
            close: "18:30",
            is_closed: false,
            is_24_hours: false,
        })
    }

    expect(duplicate?.slug).toBe(DUPLICATE_SLUG)
    expect(duplicate?.is_published).toBe(false)
    expect(duplicate?.thumbnail).toBe("duplicate-photo.jpg")
    expect(duplicate?.description).toBe("duplicate description")
    expect(duplicate?.address_display).toBe("Old duplicate address")

    const cafeCount = await client.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM cafes`,
    )
    expect(Number(cafeCount.rows[0]?.count)).toBeGreaterThanOrEqual(2)

    const reviewRows = await client.query<{
        cafe_id: string
        rating: number
        status: string
    }>(
        `SELECT cafe_id, rating, status
           FROM reviews
          WHERE cafe_id = ANY($1::uuid[])
          ORDER BY rating DESC`,
        [[ids.survivorId, ids.duplicateId]],
    )
    expect(reviewRows.rows).toHaveLength(3)
    expect(reviewRows.rows.every((row) => row.cafe_id === ids.survivorId)).toBe(
        true,
    )

    const survivorStats = await client.query<{
        average_rating: number | null
        total_reviews: number
        rating_distribution: Record<string, number> | null
    }>(
        `SELECT average_rating, total_reviews, rating_distribution
           FROM cafe_rating_stats
          WHERE cafe_id = $1`,
        [ids.survivorId],
    )
    expect(survivorStats.rows[0]?.average_rating).toBeCloseTo(4.0, 5)
    expect(survivorStats.rows[0]?.total_reviews).toBe(2)
    expect(survivorStats.rows[0]?.rating_distribution).toEqual({
        "1": 0,
        "2": 0,
        "3": 1,
        "4": 0,
        "5": 1,
    })

    const duplicateStats = await client.query<{
        average_rating: number | null
        total_reviews: number
        rating_distribution: Record<string, number> | null
    }>(
        `SELECT average_rating, total_reviews, rating_distribution
           FROM cafe_rating_stats
          WHERE cafe_id = $1`,
        [ids.duplicateId],
    )
    expect(duplicateStats.rows[0]?.average_rating).toBeNull()
    expect(duplicateStats.rows[0]?.total_reviews).toBe(0)
    expect(duplicateStats.rows[0]?.rating_distribution).toEqual({
        "1": 0,
        "2": 0,
        "3": 0,
        "4": 0,
        "5": 0,
    })

    const movedVisit = await client.query<{ cafe_id: string }>(
        `SELECT cafe_id FROM cafe_visits WHERE id = $1`,
        [ids.movedVisitId],
    )
    const conflictVisit = await client.query<{ cafe_id: string }>(
        `SELECT cafe_id FROM cafe_visits WHERE id = $1`,
        [ids.conflictVisitId],
    )
    expect(movedVisit.rows[0]?.cafe_id).toBe(ids.survivorId)
    expect(conflictVisit.rows[0]?.cafe_id).toBe(ids.duplicateId)
    const visitCount = await client.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM cafe_visits WHERE id = ANY($1::uuid[])`,
        [[ids.movedVisitId, ids.conflictVisitId]],
    )
    expect(Number(visitCount.rows[0]?.count)).toBe(2)

    const movedReport = await client.query<{ cafe_id: string }>(
        `SELECT cafe_id FROM cafe_reports WHERE id = $1`,
        [ids.movedReportId],
    )
    const conflictReport = await client.query<{ cafe_id: string }>(
        `SELECT cafe_id FROM cafe_reports WHERE id = $1`,
        [ids.conflictReportId],
    )
    expect(movedReport.rows[0]?.cafe_id).toBe(ids.survivorId)
    expect(conflictReport.rows[0]?.cafe_id).toBe(ids.duplicateId)

    const movedSnapshot = await client.query<{ cafe_id: string }>(
        `SELECT cafe_id FROM monthly_leaderboard_snapshots WHERE id = $1`,
        [ids.movedSnapshotId],
    )
    const conflictSnapshot = await client.query<{ cafe_id: string }>(
        `SELECT cafe_id FROM monthly_leaderboard_snapshots WHERE id = $1`,
        [ids.conflictSnapshotId],
    )
    expect(movedSnapshot.rows[0]?.cafe_id).toBe(ids.survivorId)
    expect(conflictSnapshot.rows[0]?.cafe_id).toBe(ids.duplicateId)

    const passportA = await client.query<{ passport: Record<string, unknown> }>(
        `SELECT passport FROM "user" WHERE id = $1`,
        [ids.userA],
    )
    const passport = passportA.rows[0]?.passport
    expect(passport).toBeDefined()
    expect(passport?.favorite_ids).toEqual(
        expect.arrayContaining([ids.survivorId, ids.otherCafeId]),
    )
    expect(passport?.favorite_ids).not.toContain(ids.duplicateId)
    expect(passport?.wishlist_ids).toEqual([ids.survivorId])
    expect(passport?.visited_ids).toEqual([ids.survivorId])
    expect(passport?.keep_me).toBe("yes")
    const visits = passport?.visits as Array<{ cafe_id: string }>
    expect(visits.map((visit) => visit.cafe_id)).toEqual([
        ids.survivorId,
        ids.otherCafeId,
    ])

    const passportB = await client.query<{ passport: Record<string, unknown> }>(
        `SELECT passport FROM "user" WHERE id = $1`,
        [ids.userB],
    )
    expect(passportB.rows[0]?.passport?.favorite_ids).toEqual([ids.survivorId])

    const collectionA = await client.query<{
        items: Array<{ cafeId: string; note?: string }>
        item_count: number
    }>(
        `SELECT items, item_count FROM collections WHERE id = $1`,
        [ids.collectionA],
    )
    expect(collectionA.rows[0]?.item_count).toBe(2)
    expect(collectionA.rows[0]?.items).toHaveLength(2)
    expect(collectionA.rows[0]?.items).toEqual(
        expect.arrayContaining([
            { cafeId: ids.survivorId, note: "survivor note" },
            { cafeId: ids.otherCafeId, note: "other note" },
        ]),
    )
    expect(
        collectionA.rows[0]?.items.some((item) => item.cafeId === ids.duplicateId),
    ).toBe(false)

    const collectionB = await client.query<{
        items: Array<{ cafeId: string; note?: string }>
        item_count: number
    }>(
        `SELECT items, item_count FROM collections WHERE id = $1`,
        [ids.collectionB],
    )
    expect(collectionB.rows[0]?.item_count).toBe(1)
    expect(collectionB.rows[0]?.items).toEqual([
        { cafeId: ids.survivorId, note: "only dup" },
    ])

    const crawlItems = await client.query<{ cafe_id: string }>(
        `SELECT cafe_id FROM cafe_crawl_items WHERE crawl_id = $1 ORDER BY sort_order`,
        [ids.crawlId],
    )
    expect(crawlItems.rows).toEqual([
        { cafe_id: ids.survivorId },
        { cafe_id: ids.survivorId },
    ])

    for (const entry of ids.movedTables) {
        if (entry.table === "ai_ocr_jobs") {
            const ocr = await client.query<{ cafe_slug: string | null }>(
                `SELECT cafe_slug FROM ai_ocr_jobs WHERE id = $1`,
                [entry.id],
            )
            expect(ocr.rows[0]?.cafe_slug).toBe(SURVIVOR_SLUG)
        }
        if (entry.table === "blog_posts") {
            const tagged = await client.query<{ tagged_cafe_ids: string[] }>(
                `SELECT tagged_cafe_ids FROM blog_posts WHERE id = $1`,
                [entry.id],
            )
            expect(tagged.rows[0]?.tagged_cafe_ids).toHaveLength(2)
            expect(tagged.rows[0]?.tagged_cafe_ids).toEqual(
                expect.arrayContaining([ids.survivorId, ids.otherCafeId]),
            )
            expect(tagged.rows[0]?.tagged_cafe_ids).not.toContain(ids.duplicateId)
        }
        await expectMoved(
            client,
            entry.table,
            entry.column,
            entry.id,
            ids.survivorId,
        )
    }

    for (const [table, id] of [
        ["cafe_menu_items", ids.menuItemId],
        ["cafe_stories", ids.storyId],
        ["menu_item_suggestions", ids.suggestionId],
    ] as const) {
        const result = await client.query<{ cafe_id: string }>(
            `SELECT cafe_id FROM "${table}" WHERE id = $1`,
            [id],
        )
        expect(result.rows[0]?.cafe_id, table).toBe(ids.duplicateId)
    }
}

describe("Mimoosa duplicate cafe merge migration", () => {
    test("is journaled after 0051 and contains no destructive SQL", () => {
        expect(migrationTag()).toStartWith("0052_")
        expect(migrationSql).not.toMatch(/\bDELETE\b/i)
        expect(migrationSql).not.toMatch(/\bDROP\b/i)
        expect(migrationSql).not.toMatch(/\bTRUNCATE\b/i)
        expect(migrationSql).toContain(SURVIVOR_SLUG)
        expect(migrationSql).toContain(DUPLICATE_SLUG)
        expect(migrationSql).toContain(SURVIVOR_NAME)
        expect(migrationSql).toContain(SURVIVOR_ADDRESS)
        expect(migrationSql).toContain(SURVIVOR_EMAIL)
    })

    test.skipIf(databaseUrl === null)(
        "moves every planned association, resolves unique conflicts and unpublishes the duplicate",
        async () => {
            await withRollback(async (client) => {
                const ids = await seed(client)
                await runMigration(client)
                await assertMerged(client, ids)

                await runMigration(client)
                await assertMerged(client, ids)
            })
        },
    )

    test.skipIf(databaseUrl === null)(
        "changes nothing when either slug is absent",
        async () => {
            for (const present of ["survivor", "duplicate"] as const) {
                await withRollback(async (client) => {
                    const survivorId = randomUUID()
                    const duplicateId = randomUUID()
                    const userId = randomUUID()
                    const suffix = randomUUID().slice(0, 8)
                    await client.query(
                        `INSERT INTO "user" (id, name, email)
                         VALUES ($1, 'Absent fixture', $2)`,
                        [userId, `absent-${suffix}@example.test`],
                    )
                    const rows: Array<[string, string, string]> = [
                        [
                            survivorId,
                            SURVIVOR_SLUG,
                            "Mimosa Cat Cafe",
                        ],
                        [
                            duplicateId,
                            DUPLICATE_SLUG,
                            "Mimoosa Cat Cafe",
                        ],
                    ]
                    const included =
                        present === "survivor" ? rows[0] : rows[1]
                    await client.query(
                        `INSERT INTO cafes
                            (id, name, slug, address_display, city_municipality,
                             province, region, price_level, lat, lng, is_published)
                         VALUES ($1, $2, $3, 'Original address', 'Surigao City',
                                 'Surigao del Norte', 'Caraga', 'mid', 10.0, 124.0, true)`,
                        included,
                    )
                    const reviewId = randomUUID()
                    await client.query(
                        `INSERT INTO reviews (id, cafe_id, user_id, rating, comment)
                         VALUES ($1, $2, $3, 4, 'absent review')`,
                        [reviewId, included[0], userId],
                    )
                    const before = await client.query<{
                        id: string
                        name: string
                        address_display: string
                        is_published: boolean
                    }>(
                        `SELECT id, name, address_display, is_published
                           FROM cafes WHERE id = $1`,
                        [included[0]],
                    )

                    await runMigration(client)

                    const after = await client.query<{
                        id: string
                        name: string
                        address_display: string
                        is_published: boolean
                    }>(
                        `SELECT id, name, address_display, is_published
                           FROM cafes WHERE id = $1`,
                        [included[0]],
                    )
                    expect(after.rows).toEqual(before.rows)
                    const review = await client.query<{ cafe_id: string }>(
                        `SELECT cafe_id FROM reviews WHERE id = $1`,
                        [reviewId],
                    )
                    expect(review.rows[0]?.cafe_id).toBe(included[0])
                    const cafeCount = await client.query<{ count: string }>(
                        `SELECT count(*)::text AS count FROM cafes WHERE id = ANY($1::uuid[])`,
                        [[survivorId, duplicateId]],
                    )
                    expect(Number(cafeCount.rows[0]?.count)).toBe(1)
                })
            }
        },
    )
})
