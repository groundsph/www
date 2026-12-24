import { randomUUID } from "node:crypto"
import { Client } from "pg"

export interface CafeFixture {
    id: string
    slug: string
    name: string
}

export interface ToolsFixture {
    suffix: string
    active: CafeFixture
    second: CafeFixture
    third: CafeFixture
    testCafe: CafeFixture
    draftCafe: CafeFixture
    inactiveCafe: CafeFixture
    oversizedCafe: CafeFixture
    limitCafes: CafeFixture[]
    menuMarker: CafeFixture
    blogAuthorId: string
    blogAuthorUsername: string
    blogWithCafe: string
    blogWithNullCafe: string
    blogTestCafe: string
    blogDraft: string
    blogTieA: string
    blogTieB: string
    blogCap: string
    hoursCafe: CafeFixture
    hiddenGemCafe: CafeFixture
    notHiddenGemCafe: CafeFixture
    testHiddenGemCafe: CafeFixture
    featureCafe: CafeFixture
    featureWifiOnlyCafe: CafeFixture
    featureNoWifiCafe: CafeFixture
    featureTagOnlyCafe: CafeFixture
    topCafes: {
        low: CafeFixture
        mid: CafeFixture
        high: CafeFixture
        test: CafeFixture
    }
    events: {
        upcomingA: string
        upcomingB: string
        otherCity: string
        testCafe: string
        draft: string
        past: string
    }
    menuItemIds: {
        activeLatte: string
        activeCroissant: string
        activeHidden: string
        menuMarkerLatte: string
        testCafeItem: string
    }
    cities: {
        features: string
        gems: string
        top: string
        stats: string
        events: string
        testOnly: string
    }
    reviewAuthorId: string
    reviewAuthorUsername: string
    reviewAuthorName: string
    reviewIds: {
        newest: string
        older: string
        pending: string
    }
}

const OPEN_24_HOURS = [
    "mon",
    "tue",
    "wed",
    "thu",
    "fri",
    "sat",
    "sun",
].map((day) => ({
    day,
    open: "00:00",
    close: "23:59",
    is_24_hours: true,
}))

function slug(prefix: string, suffix: string, index?: number): string {
    return `tool-${prefix}-${suffix}${index === undefined ? "" : `-${String(index).padStart(2, "0")}`}`
}

async function insertCafe(
    client: Client,
    values: {
        name: string
        slug: string
        lat?: number | null
        lng?: number | null
        isTest?: boolean
        isPublished?: boolean
        isActive?: boolean
        city?: string
        province?: string
        region?: string
        priceLevel?: string
        address?: string
        description?: string | null
        tags?: string[] | null
        operatingHours?: unknown
        rating?: number | null
        reviews?: number | null
        coffeeStyle?: string | null
        isHiddenGem?: boolean
        findingHint?: string | null
        hasWifi?: boolean | null
        hasSockets?: boolean | null
        hasAircon?: boolean | null
        hasParking?: boolean | null
        hasOutdoorSeating?: boolean | null
        isPetFriendly?: boolean | null
        isWorkFriendly?: boolean | null
        servesFood?: boolean | null
        isHalalCertified?: boolean | null
        hasDecaf?: boolean | null
        hasNonDairy?: boolean | null
        hasSmoking?: boolean | null
    },
): Promise<string> {
    const id = randomUUID()
    await client.query(
        `INSERT INTO cafes
            (id, name, slug, address_display, city_municipality, province, region,
             price_level, lat, lng, is_test, is_published, is_active, tags,
             description, operating_hours, is_verified,
             coffee_style, is_hidden_gem, finding_hint,
             has_wifi, has_sockets, has_aircon, has_parking, has_outdoor_seating,
             is_pet_friendly, is_work_friendly, serves_food, is_halal_certified,
             has_decaf, has_non_dairy, has_smoking)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17,
             $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32)`,
        [
            id,
            values.name,
            values.slug,
            values.address ?? "123 Tool Street",
            values.city ?? "Manila",
            values.province ?? "Metro Manila",
            values.region ?? "NCR",
            values.priceLevel ?? "mid",
            values.lat === undefined ? 0.5 : values.lat,
            values.lng === undefined ? 0.5 : values.lng,
            values.isTest ?? false,
            values.isPublished ?? true,
            values.isActive ?? true,
            values.tags ?? ["coffee"],
            values.description ?? null,
            values.operatingHours === undefined
                ? JSON.stringify(OPEN_24_HOURS)
                : values.operatingHours === null
                  ? null
                  : JSON.stringify(values.operatingHours),
            false,
            values.coffeeStyle ?? null,
            values.isHiddenGem ?? false,
            values.findingHint ?? null,
            values.hasWifi ?? null,
            values.hasSockets ?? null,
            values.hasAircon ?? null,
            values.hasParking ?? null,
            values.hasOutdoorSeating ?? null,
            values.isPetFriendly ?? null,
            values.isWorkFriendly ?? null,
            values.servesFood ?? null,
            values.isHalalCertified ?? null,
            values.hasDecaf ?? null,
            values.hasNonDairy ?? null,
            values.hasSmoking ?? null,
        ],
    )
    if (values.rating !== undefined || values.reviews !== undefined) {
        await client.query(
            `INSERT INTO cafe_rating_stats (cafe_id, average_rating, total_reviews)
             VALUES ($1, $2, $3)
             ON CONFLICT (cafe_id) DO UPDATE
                SET average_rating = EXCLUDED.average_rating,
                    total_reviews = EXCLUDED.total_reviews`,
            [id, values.rating ?? null, values.reviews ?? 0],
        )
    }
    return id
}

async function insertMenuItem(
    client: Client,
    values: {
        cafeId: string
        name: string
        price: number
        category?: string
        isAvailable?: boolean
        description?: string | null
    },
): Promise<string> {
    const id = randomUUID()
    await client.query(
        `INSERT INTO cafe_menu_items
            (id, cafe_id, name, category, price, is_available, description)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
            id,
            values.cafeId,
            values.name,
            values.category ?? "Coffee",
            values.price,
            values.isAvailable ?? true,
            values.description ?? null,
        ],
    )
    return id
}

async function insertBlog(
    client: Client,
    values: {
        authorId: string
        cafeId: string | null
        title: string
        slug: string
        status: string
        publishedAt: string | null
        excerpt: string | null
        content: string
    },
): Promise<string> {
    const id = randomUUID()
    await client.query(
        `INSERT INTO blog_posts
            (id, author_id, cafe_id, title, slug, content, excerpt, status, published_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
            id,
            values.authorId,
            values.cafeId,
            values.title,
            values.slug,
            values.content,
            values.excerpt,
            values.status,
            values.publishedAt,
        ],
    )
    return id
}

async function insertReview(
    client: Client,
    values: {
        cafeId: string
        userId: string
        rating: number
        comment: string
        status?: string
        createdAt: string
        isVerifiedVisit?: boolean
    },
): Promise<string> {
    const id = randomUUID()
    await client.query(
        `INSERT INTO reviews
            (id, cafe_id, user_id, rating, comment, status, created_at, is_verified_visit)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
            id,
            values.cafeId,
            values.userId,
            values.rating,
            values.comment,
            values.status ?? "published",
            values.createdAt,
            values.isVerifiedVisit ?? false,
        ],
    )
    return id
}

async function insertEvent(
    client: Client,
    values: {
        title: string
        startDate: string
        city?: string | null
        status?: string
        cafeId?: string | null
        description?: string | null
        locationName?: string | null
        ticketLink?: string | null
    },
): Promise<string> {
    const id = randomUUID()
    await client.query(
        `INSERT INTO events
            (id, title, description, start_date, city, status, cafe_id,
             location_name, ticket_link)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
            id,
            values.title,
            values.description ?? null,
            values.startDate,
            values.city ?? null,
            values.status ?? "published",
            values.cafeId ?? null,
            values.locationName ?? null,
            values.ticketLink ?? null,
        ],
    )
    return id
}

export interface ToolsFixtureHandle {
    fixture: ToolsFixture
    cleanup: () => Promise<void>
}

export async function createToolsFixture(databaseUrl: string): Promise<ToolsFixtureHandle> {
    const suffix = randomUUID().slice(0, 8)
    const client = new Client({ connectionString: databaseUrl })
    await client.connect()
    const cafeIds: string[] = []
    const blogIds: string[] = []
    const userIds: string[] = []
    const eventIds: string[] = []
    const cities = {
        features: `FeaturesCity-${suffix}`,
        gems: `GemsCity-${suffix}`,
        top: `TopCity-${suffix}`,
        stats: `StatsCity-${suffix}`,
        events: `EventsCity-${suffix}`,
        testOnly: `TestOnlyCity-${suffix}`,
    }

    const cleanup = async () => {
        const cleanupClient = new Client({ connectionString: databaseUrl })
        await cleanupClient.connect()
        try {
            if (eventIds.length > 0) {
                await cleanupClient.query(
                    "DELETE FROM events WHERE id = ANY($1::uuid[])",
                    [eventIds],
                )
            }
            if (blogIds.length > 0) {
                await cleanupClient.query(
                    "DELETE FROM blog_posts WHERE id = ANY($1::uuid[])",
                    [blogIds],
                )
            }
            if (cafeIds.length > 0) {
                await cleanupClient.query(
                    "DELETE FROM cafes WHERE id = ANY($1::uuid[])",
                    [cafeIds],
                )
            }
            if (userIds.length > 0) {
                await cleanupClient.query(
                    "DELETE FROM \"user\" WHERE id = ANY($1::uuid[])",
                    [userIds],
                )
            }
        } finally {
            await cleanupClient.end()
        }
    }

    try {
        const active = {
            id: await insertCafe(client, {
                name: "Tool Active Cafe",
                slug: slug("active", suffix),
                rating: 4.5,
                reviews: 12,
                tags: ["wifi", "<b>tag</b>", "**bold**"],
                address: "<b>123</b> Tool Street",
            }),
            slug: slug("active", suffix),
            name: "Tool Active Cafe",
        }
        cafeIds.push(active.id)

        const second = {
            id: await insertCafe(client, {
                name: "Tool Second Cafe",
                slug: slug("second", suffix),
                rating: 4.5,
                reviews: 5,
            }),
            slug: slug("second", suffix),
            name: "Tool Second Cafe",
        }
        cafeIds.push(second.id)

        const third = {
            id: await insertCafe(client, {
                name: "Tool Third Cafe",
                slug: slug("third", suffix),
                rating: 4.2,
                reviews: 8,
                lat: 0.505,
                lng: 0.505,
            }),
            slug: slug("third", suffix),
            name: "Tool Third Cafe",
        }
        cafeIds.push(third.id)

        const testCafe = {
            id: await insertCafe(client, {
                name: "Tool Test Cafe Marker",
                slug: slug("testcafe", suffix),
                isTest: true,
                rating: 5,
                reviews: 99,
            }),
            slug: slug("testcafe", suffix),
            name: "Tool Test Cafe Marker",
        }
        cafeIds.push(testCafe.id)

        const draftCafe = {
            id: await insertCafe(client, {
                name: "Tool Draft Cafe Marker",
                slug: slug("draft", suffix),
                isPublished: false,
            }),
            slug: slug("draft", suffix),
            name: "Tool Draft Cafe Marker",
        }
        cafeIds.push(draftCafe.id)

        const inactiveCafe = {
            id: await insertCafe(client, {
                name: "Tool Inactive Cafe Marker",
                slug: slug("inactive", suffix),
                isActive: false,
            }),
            slug: slug("inactive", suffix),
            name: "Tool Inactive Cafe Marker",
        }
        cafeIds.push(inactiveCafe.id)

        const oversizedSlug = slug("oversized", suffix)
        const oversizedCafe = {
            id: await insertCafe(client, {
                name: "Overflowing " + "Cafe Name ".repeat(25),
                slug: oversizedSlug,
                address: "123 " + "Very Long Address Street ".repeat(20),
                description: "Description " + "with a great many words ".repeat(30),
                tags: Array.from({ length: 12 }, (_, index) =>
                    `tag-${index}-${"long".repeat(8)}`,
                ),
                lat: null,
                lng: null,
                rating: 4.8,
                reviews: 431,
            }),
            slug: oversizedSlug,
            name: "Overflowing " + "Cafe Name ".repeat(25),
        }
        cafeIds.push(oversizedCafe.id)

        const limitCafes: CafeFixture[] = []
        for (let index = 1; index <= 12; index += 1) {
            const limitSlug = slug("limit", suffix, index)
            const name = `LimitCap Cafe ${String(index).padStart(2, "0")}`
            const id = await insertCafe(client, {
                name,
                slug: limitSlug,
                lat: null,
                lng: null,
                city: cities.features,
                priceLevel: "budget",
                coffeeStyle: "classic",
                hasWifi: true,
                rating: 4 + index / 100,
                reviews: index,
            })
            cafeIds.push(id)
            limitCafes.push({ id, slug: limitSlug, name })
        }

        const menuMarkerSlug = slug("menumarker", suffix)
        const menuMarker = {
            id: await insertCafe(client, {
                name: "Tool Menu Marker Cafe",
                slug: menuMarkerSlug,
                lat: null,
                lng: null,
            }),
            slug: menuMarkerSlug,
            name: "Tool Menu Marker Cafe",
        }
        cafeIds.push(menuMarker.id)
        const menuMarkerLatteId = await insertMenuItem(client, {
            cafeId: menuMarker.id,
            name: "MarkTool <b>Latte</b> **bold**",
            price: 180,
        })
        await insertMenuItem(client, {
            cafeId: menuMarker.id,
            name: "MarkTool Hidden",
            price: 999,
            isAvailable: false,
        })
        const testCafeItemId = await insertMenuItem(client, {
            cafeId: testCafe.id,
            name: "MarkTool Test Cafe",
            price: 100,
        })
        await insertMenuItem(client, {
            cafeId: draftCafe.id,
            name: "MarkTool Draft Cafe",
            price: 110,
        })
        await insertMenuItem(client, {
            cafeId: inactiveCafe.id,
            name: "MarkTool Inactive Cafe",
            price: 120,
        })
        await insertMenuItem(client, {
            cafeId: active.id,
            name: "MarkTool Espresso",
            price: 120,
        })
        const activeLatteId = await insertMenuItem(client, {
            cafeId: active.id,
            name: "Tool House <b>Latte</b>",
            price: 150,
            category: "Coffee",
            description: "**Steamed** milk and espresso",
        })
        const activeCroissantId = await insertMenuItem(client, {
            cafeId: active.id,
            name: "Tool Butter Croissant",
            price: 90,
            category: "Pastry",
            description: "Flaky <i>pastry</i>",
        })
        const activeHiddenId = await insertMenuItem(client, {
            cafeId: active.id,
            name: "Tool Retired Mocha",
            price: 140,
            category: "Coffee",
            isAvailable: false,
        })
        for (let index = 1; index <= 11; index += 1) {
            await insertMenuItem(client, {
                cafeId: menuMarker.id,
                name: `MenuCap Item ${String(index).padStart(2, "0")}`,
                price: 150 + index,
            })
        }

        const hoursCafe = {
            id: await insertCafe(client, {
                name: "Tool Hours Cafe",
                slug: slug("hours", suffix),
                lat: null,
                lng: null,
                city: `HoursCity-${suffix}`,
                operatingHours: [
                    { day: "mon", open: "08:00", close: "18:00", is_24_hours: false },
                    { day: "tue", open: "00:00", close: "00:00", is_closed: true },
                    { day: "wed", open: "20:00", close: "02:00", is_24_hours: false },
                    { day: "thu", open: "00:00", close: "23:59", is_24_hours: true },
                    { day: "fri", open: "09:00", close: "17:00", is_24_hours: false },
                    { day: "sat", open: "10:00", close: "16:00", is_24_hours: false },
                    { day: "sun", open: "00:00", close: "00:00", is_closed: true },
                ],
            }),
            slug: slug("hours", suffix),
            name: "Tool Hours Cafe",
        }
        cafeIds.push(hoursCafe.id)

        const hiddenGemCafe = {
            id: await insertCafe(client, {
                name: "Tool Hidden Gem Cafe",
                slug: slug("hiddengem", suffix),
                lat: null,
                lng: null,
                city: cities.gems,
                isHiddenGem: true,
                findingHint: "**Behind** the <b>bakery</b>",
                rating: 4.1,
                reviews: 4,
            }),
            slug: slug("hiddengem", suffix),
            name: "Tool Hidden Gem Cafe",
        }
        cafeIds.push(hiddenGemCafe.id)

        const notHiddenGemCafe = {
            id: await insertCafe(client, {
                name: "Tool Not Gem Cafe",
                slug: slug("notgem", suffix),
                lat: null,
                lng: null,
                city: cities.gems,
                isHiddenGem: false,
                tags: ["hidden gem", "highly rated"],
                rating: 5,
                reviews: 500,
            }),
            slug: slug("notgem", suffix),
            name: "Tool Not Gem Cafe",
        }
        cafeIds.push(notHiddenGemCafe.id)

        const testHiddenGemCafe = {
            id: await insertCafe(client, {
                name: "Tool Test Hidden Gem Marker",
                slug: slug("testgem", suffix),
                lat: null,
                lng: null,
                city: cities.gems,
                isTest: true,
                isHiddenGem: true,
                rating: 5,
                reviews: 99,
            }),
            slug: slug("testgem", suffix),
            name: "Tool Test Hidden Gem Marker",
        }
        cafeIds.push(testHiddenGemCafe.id)

        const featureCafe = {
            id: await insertCafe(client, {
                name: "Tool Feature Full Cafe",
                slug: slug("feature", suffix),
                lat: null,
                lng: null,
                city: cities.features,
                priceLevel: "premium",
                coffeeStyle: "artisan",
                hasWifi: true,
                hasSockets: true,
                hasAircon: true,
                isWorkFriendly: true,
                rating: 4.4,
                reviews: 10,
            }),
            slug: slug("feature", suffix),
            name: "Tool Feature Full Cafe",
        }
        cafeIds.push(featureCafe.id)

        const featureWifiOnlyCafe = {
            id: await insertCafe(client, {
                name: "Tool Feature Wifi Only Cafe",
                slug: slug("feature-wifi", suffix),
                lat: null,
                lng: null,
                city: cities.features,
                priceLevel: "budget",
                coffeeStyle: "classic",
                hasWifi: true,
                hasSockets: false,
                rating: 4.8,
                reviews: 8,
            }),
            slug: slug("feature-wifi", suffix),
            name: "Tool Feature Wifi Only Cafe",
        }
        cafeIds.push(featureWifiOnlyCafe.id)

        const featureNoWifiCafe = {
            id: await insertCafe(client, {
                name: "Tool Feature No Wifi Cafe",
                slug: slug("feature-nowifi", suffix),
                lat: null,
                lng: null,
                city: cities.features,
                priceLevel: "luxury",
                coffeeStyle: "artisan",
                hasWifi: false,
                hasSockets: true,
                rating: 5,
                reviews: 50,
            }),
            slug: slug("feature-nowifi", suffix),
            name: "Tool Feature No Wifi Cafe",
        }
        cafeIds.push(featureNoWifiCafe.id)

        const featureTagOnlyCafe = {
            id: await insertCafe(client, {
                name: "Tool Feature Tag Only Cafe",
                slug: slug("feature-tagonly", suffix),
                lat: null,
                lng: null,
                city: cities.features,
                priceLevel: "mid",
                coffeeStyle: "classic",
                tags: ["wifi", "sockets", "work friendly"],
                hasWifi: false,
                hasSockets: false,
                isWorkFriendly: false,
                rating: 4.9,
                reviews: 20,
            }),
            slug: slug("feature-tagonly", suffix),
            name: "Tool Feature Tag Only Cafe",
        }
        cafeIds.push(featureTagOnlyCafe.id)

        await insertCafe(client, {
            name: "Tool Test Feature Marker",
            slug: slug("testfeature", suffix),
            lat: null,
            lng: null,
            city: cities.features,
            isTest: true,
            priceLevel: "premium",
            coffeeStyle: "artisan",
            hasWifi: true,
            hasSockets: true,
            rating: 5,
            reviews: 100,
        }).then((id) => cafeIds.push(id))

        const topLow = {
            id: await insertCafe(client, {
                name: "Tool Top Low Cafe",
                slug: slug("top-low", suffix),
                lat: null,
                lng: null,
                city: cities.top,
                rating: 4,
                reviews: 3,
            }),
            slug: slug("top-low", suffix),
            name: "Tool Top Low Cafe",
        }
        cafeIds.push(topLow.id)
        const topMid = {
            id: await insertCafe(client, {
                name: "Tool Top Mid Cafe",
                slug: slug("top-mid", suffix),
                lat: null,
                lng: null,
                city: cities.top,
                rating: 4.5,
                reviews: 5,
            }),
            slug: slug("top-mid", suffix),
            name: "Tool Top Mid Cafe",
        }
        cafeIds.push(topMid.id)
        const topHigh = {
            id: await insertCafe(client, {
                name: "Tool Top High Cafe",
                slug: slug("top-high", suffix),
                lat: null,
                lng: null,
                city: cities.top,
                rating: 4.9,
                reviews: 9,
            }),
            slug: slug("top-high", suffix),
            name: "Tool Top High Cafe",
        }
        cafeIds.push(topHigh.id)
        const topTest = {
            id: await insertCafe(client, {
                name: "Tool Top Test Marker",
                slug: slug("top-test", suffix),
                lat: null,
                lng: null,
                city: cities.top,
                isTest: true,
                rating: 5,
                reviews: 99,
            }),
            slug: slug("top-test", suffix),
            name: "Tool Top Test Marker",
        }
        cafeIds.push(topTest.id)

        await insertCafe(client, {
            name: "Tool Stats Public A",
            slug: slug("stats-a", suffix),
            lat: null,
            lng: null,
            city: cities.stats,
            hasWifi: true,
            rating: 4,
            reviews: 2,
        }).then((id) => cafeIds.push(id))
        const statsBId = await insertCafe(client, {
            name: "Tool Stats Public B",
            slug: slug("stats-b", suffix),
            lat: null,
            lng: null,
            city: cities.stats,
            isHiddenGem: true,
            rating: 5,
            reviews: 2,
        })
        cafeIds.push(statsBId)
        await insertCafe(client, {
            name: "Tool Stats Test Marker",
            slug: slug("stats-test", suffix),
            lat: null,
            lng: null,
            city: cities.stats,
            isTest: true,
            hasWifi: true,
            rating: 1,
            reviews: 1,
        }).then((id) => cafeIds.push(id))
        await insertCafe(client, {
            name: "Tool Test Only City Marker",
            slug: slug("testonlycity", suffix),
            lat: null,
            lng: null,
            city: cities.testOnly,
            isTest: true,
        }).then((id) => cafeIds.push(id))

        const blogAuthorId = randomUUID()
        const blogAuthorUsername = `tool_private_${suffix}`
        userIds.push(blogAuthorId)
        await client.query(
            `INSERT INTO "user" (id, name, email, username, is_private)
             VALUES ($1, $2, $3, $4, true)`,
            [
                blogAuthorId,
                "Private Tool Author",
                `${blogAuthorId}@example.test`,
                blogAuthorUsername,
            ],
        )

        const reviewAuthorId = randomUUID()
        const reviewAuthorUsername = `tool_reviewer_${suffix}`
        const reviewAuthorName = "Tool Public Reviewer"
        userIds.push(reviewAuthorId)
        await client.query(
            `INSERT INTO "user" (id, name, email, username, is_private)
             VALUES ($1, $2, $3, $4, false)`,
            [
                reviewAuthorId,
                reviewAuthorName,
                `${reviewAuthorId}@example.test`,
                reviewAuthorUsername,
            ],
        )
        const reviewNewestId = await insertReview(client, {
            cafeId: active.id,
            userId: reviewAuthorId,
            rating: 5,
            comment: "**Great** <b>coffee</b> spot",
            createdAt: "2026-12-02T10:00:00.000Z",
            isVerifiedVisit: true,
        })
        const reviewOlderId = await insertReview(client, {
            cafeId: active.id,
            userId: blogAuthorId,
            rating: 4,
            comment: "Private writer review",
            createdAt: "2026-12-01T10:00:00.000Z",
        })
        const reviewPendingId = await insertReview(client, {
            cafeId: active.id,
            userId: reviewAuthorId,
            rating: 1,
            comment: "Pending review hidden",
            status: "hidden",
            createdAt: "2026-12-03T10:00:00.000Z",
        })

        const eventUpcomingA = await insertEvent(client, {
            title: "Tool Upcoming Coffee Fest",
            description: "**Pour** over <b>event</b>",
            startDate: "2099-01-01T02:00:00.000Z",
            city: cities.events,
            cafeId: active.id,
            locationName: "Tool Festival Hall",
            ticketLink: "https://grounds.ph/events/tool-fest",
        })
        eventIds.push(eventUpcomingA)
        const eventUpcomingB = await insertEvent(client, {
            title: "Tool Upcoming Cupping",
            startDate: "2099-02-01T02:00:00.000Z",
            city: cities.events,
        })
        eventIds.push(eventUpcomingB)
        const eventOtherCity = await insertEvent(client, {
            title: "Tool Other City Event",
            startDate: "2099-01-15T02:00:00.000Z",
            city: `OtherEventsCity-${suffix}`,
        })
        eventIds.push(eventOtherCity)
        const eventTestCafe = await insertEvent(client, {
            title: "Tool Test Cafe Event",
            startDate: "2099-01-05T02:00:00.000Z",
            city: cities.events,
            cafeId: testCafe.id,
        })
        eventIds.push(eventTestCafe)
        const eventDraft = await insertEvent(client, {
            title: "Tool Draft Event",
            startDate: "2099-01-03T02:00:00.000Z",
            city: cities.events,
            status: "draft",
        })
        eventIds.push(eventDraft)
        const eventPast = await insertEvent(client, {
            title: "Tool Past Event",
            startDate: "2000-01-01T02:00:00.000Z",
            city: cities.events,
        })
        eventIds.push(eventPast)

        const blogPublishedAt = "2026-11-01T00:00:00.000Z"
        const blogWithCafeSlug = slug("blog-with-cafe", suffix)
        blogIds.push(
            await insertBlog(client, {
                authorId: blogAuthorId,
                cafeId: active.id,
                title: "MarkBlog Guide <b>bold</b>",
                slug: blogWithCafeSlug,
                status: "published",
                publishedAt: blogPublishedAt,
                excerpt:
                    "**Strong** excerpt <script>alert(1)</script> [site](https://example.com/path)",
                content: "Body html <div>content</div>",
            }),
        )

        const blogWithNullSlug = slug("blog-with-null", suffix)
        blogIds.push(
            await insertBlog(client, {
                authorId: blogAuthorId,
                cafeId: null,
                title: "MarkBlog Notebook",
                slug: blogWithNullSlug,
                status: "published",
                publishedAt: blogPublishedAt,
                excerpt: "Plain excerpt for the null cafe post",
                content: "Plain content",
            }),
        )

        const blogTestCafeSlug = slug("blog-testcafe", suffix)
        blogIds.push(
            await insertBlog(client, {
                authorId: blogAuthorId,
                cafeId: testCafe.id,
                title: "MarkBlog Test Cafe Post",
                slug: blogTestCafeSlug,
                status: "published",
                publishedAt: blogPublishedAt,
                excerpt: "Should never be visible",
                content: "Hidden because the cafe is a test cafe",
            }),
        )

        const blogDraftSlug = slug("blog-draft", suffix)
        blogIds.push(
            await insertBlog(client, {
                authorId: blogAuthorId,
                cafeId: null,
                title: "MarkBlog Draft Post",
                slug: blogDraftSlug,
                status: "draft",
                publishedAt: blogPublishedAt,
                excerpt: "Draft post should not be visible",
                content: "Draft content",
            }),
        )

        const blogTieASlug = slug("blog-tie-a", suffix)
        const blogTieBSlug = slug("blog-tie-b", suffix)
        blogIds.push(
            await insertBlog(client, {
                authorId: blogAuthorId,
                cafeId: null,
                title: "MarkBlog Tie A",
                slug: blogTieASlug,
                status: "published",
                publishedAt: "2026-10-01T00:00:00.000Z",
                excerpt: "Tie post A",
                content: "Tie post A content",
            }),
        )
        blogIds.push(
            await insertBlog(client, {
                authorId: blogAuthorId,
                cafeId: null,
                title: "MarkBlog Tie B",
                slug: blogTieBSlug,
                status: "published",
                publishedAt: "2026-10-01T00:00:00.000Z",
                excerpt: "Tie post B",
                content: "Tie post B content",
            }),
        )

        const blogCapSlug = slug("blog-cap", suffix)
        for (let index = 1; index <= 11; index += 1) {
            const entrySlug = `${blogCapSlug}-${String(index).padStart(2, "0")}`
            blogIds.push(
                await insertBlog(client, {
                    authorId: blogAuthorId,
                    cafeId: null,
                    title: `CapBlog Entry ${String(index).padStart(2, "0")}`,
                    slug: entrySlug,
                    status: "published",
                    publishedAt: `2026-09-${String(index).padStart(2, "0")}T00:00:00.000Z`,
                    excerpt: `Cap blog excerpt ${index}`,
                    content: `Cap blog content ${index}`,
                }),
            )
        }

        await client.end()
        return {
            fixture: {
                suffix,
                active,
                second,
                third,
                testCafe,
                draftCafe,
                inactiveCafe,
                oversizedCafe,
                limitCafes,
                menuMarker,
                blogAuthorId,
                blogAuthorUsername,
                blogWithCafe: blogWithCafeSlug,
                blogWithNullCafe: blogWithNullSlug,
                blogTestCafe: blogTestCafeSlug,
                blogDraft: blogDraftSlug,
                blogTieA: blogTieASlug,
                blogTieB: blogTieBSlug,
                blogCap: blogCapSlug,
                hoursCafe,
                hiddenGemCafe,
                notHiddenGemCafe,
                testHiddenGemCafe,
                featureCafe,
                featureWifiOnlyCafe,
                featureNoWifiCafe,
                featureTagOnlyCafe,
                topCafes: {
                    low: topLow,
                    mid: topMid,
                    high: topHigh,
                    test: topTest,
                },
                events: {
                    upcomingA: eventUpcomingA,
                    upcomingB: eventUpcomingB,
                    otherCity: eventOtherCity,
                    testCafe: eventTestCafe,
                    draft: eventDraft,
                    past: eventPast,
                },
                menuItemIds: {
                    activeLatte: activeLatteId,
                    activeCroissant: activeCroissantId,
                    activeHidden: activeHiddenId,
                    menuMarkerLatte: menuMarkerLatteId,
                    testCafeItem: testCafeItemId,
                },
                cities,
                reviewAuthorId,
                reviewAuthorUsername,
                reviewAuthorName,
                reviewIds: {
                    newest: reviewNewestId,
                    older: reviewOlderId,
                    pending: reviewPendingId,
                },
            },
            cleanup,
        }
    } catch (error) {
        await client.end().catch(() => undefined)
        await cleanup().catch(() => undefined)
        throw error
    }
}
