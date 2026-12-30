import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { Client } from "pg"
import { createApp } from "../../app"
import { reachableDatabaseUrl } from "../../__tests__/support"

async function testDatabaseUrl(): Promise<string | null> {
    const candidate = await reachableDatabaseUrl()
    if (!candidate) return null
    try {
        const database = new URL(candidate).pathname.replace(/^\//, "")
        if (database === "groundsph") return null
    } catch {
        return null
    }
    return candidate
}

const databaseUrl = await testDatabaseUrl()
const NOW = new Date("2099-12-11T05:00:00.000Z")

const GOOGLE_PHOTO =
    "https://lh3.googleusercontent.com/a/ACg8laGooglePhoto=s96-c"
const CDN_PATH = "/avatars/widget-activity-photo.webp"

interface Fixture {
    client: Client
    viewerId: string
    viewerUsername: string
    cafeId: string
    cafeThumbnail: string
    actors: {
        google: { id: string; username: string; visitId: string }
        cdn: { id: string; username: string; visitId: string }
        missing: { id: string; username: string; visitId: string }
        broken: { id: string; username: string; visitId: string }
        http: { id: string; username: string; visitId: string }
    }
}

let fixture: Fixture | null = null

async function cleanup(client: Client, fixture: Fixture): Promise<void> {
    const userIds = [
        fixture.viewerId,
        ...Object.values(fixture.actors).map((actor) => actor.id),
    ]
    await client
        .query("DELETE FROM widget_snapshots WHERE user_id = ANY($1::uuid[])", [
            userIds,
        ])
        .catch(() => {})
    await client.query(
        "DELETE FROM cafe_visits WHERE user_id = ANY($1::uuid[])",
        [userIds],
    )
    await client.query(
        "DELETE FROM cafe_rating_stats WHERE cafe_id = ANY($1::uuid[])",
        [[fixture.cafeId]],
    )
    await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [
        [fixture.cafeId],
    ])
    await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [
        userIds,
    ])
}

async function insertUser(
    client: Client,
    input: {
        label: string
        image: string | null
        isSupporter: boolean
        supporterExpiresAt: Date | null
    },
): Promise<{ id: string; username: string }> {
    const id = randomUUID()
    const username = `wa_${input.label}_${id.slice(0, 8)}`
    await client.query(
        `INSERT INTO "user"
            (id, name, email, email_verified, role, username, is_private,
             profile_completed, deleted_at, image, is_supporter,
             support_since, supporter_expires_at)
         VALUES ($1, $2, $3, true, 'user', $4, false, true, NULL, $5, $6, $7, $8)`,
        [
            id,
            `Widget Photo ${input.label}`,
            `${username}@example.test`,
            username,
            input.image,
            input.isSupporter,
            input.isSupporter ? new Date(NOW.getTime() - 30 * 86_400_000) : null,
            input.supporterExpiresAt,
        ],
    )
    return { id, username }
}

async function insertVisit(
    client: Client,
    userId: string,
    cafeId: string,
    visitedAt: Date,
): Promise<string> {
    const id = randomUUID()
    await client.query(
        `INSERT INTO cafe_visits (id, user_id, cafe_id, visited_at)
         VALUES ($1, $2, $3, $4)`,
        [id, userId, cafeId, visitedAt],
    )
    return id
}

async function createFixture(client: Client): Promise<Fixture> {
    const viewer = await insertUser(client, {
        label: "viewer",
        image: null,
        isSupporter: false,
        supporterExpiresAt: null,
    })
    const cafeId = randomUUID()
    const cafeThumbnail = `https://cdn.grounds.ph/cafes/${cafeId}/cover.webp`
    await client.query(
        `INSERT INTO cafes (
            id, name, slug, thumbnail, description, address_display,
            city_municipality, province, region, lat, lng, price_level,
            is_test, is_published, is_active, is_hidden_gem, is_chain
         ) VALUES (
            $1, 'Widget Photo Cafe', $2, $3, 'Widget activity photo fixture',
            '1 Photo Street', 'Makati', 'Metro Manila', 'NCR', 14.55, 121.02,
            'mid'::price_level, false, true, true, false, false
         )`,
        [cafeId, `widget-photo-cafe-${cafeId.slice(0, 8)}`, cafeThumbnail],
    )

    const future = new Date(NOW.getTime() + 30 * 86_400_000)
    const past = new Date(NOW.getTime() - 86_400_000)
    const google = await insertUser(client, {
        label: "google",
        image: GOOGLE_PHOTO,
        isSupporter: true,
        supporterExpiresAt: future,
    })
    const cdn = await insertUser(client, {
        label: "cdn",
        image: `https://cdn.grounds.ph${CDN_PATH}`,
        isSupporter: true,
        supporterExpiresAt: null,
    })
    const missing = await insertUser(client, {
        label: "missing",
        image: null,
        isSupporter: true,
        supporterExpiresAt: past,
    })
    const broken = await insertUser(client, {
        label: "broken",
        image: "not a url",
        isSupporter: false,
        supporterExpiresAt: null,
    })
    const http = await insertUser(client, {
        label: "http",
        image: "http://example.com/avatar.jpg",
        isSupporter: false,
        supporterExpiresAt: null,
    })

    const visits = {
        google: await insertVisit(
            client,
            google.id,
            cafeId,
            new Date(NOW.getTime() - 1000),
        ),
        cdn: await insertVisit(
            client,
            cdn.id,
            cafeId,
            new Date(NOW.getTime() - 2000),
        ),
        missing: await insertVisit(
            client,
            missing.id,
            cafeId,
            new Date(NOW.getTime() - 3000),
        ),
        broken: await insertVisit(
            client,
            broken.id,
            cafeId,
            new Date(NOW.getTime() - 10_000),
        ),
        http: await insertVisit(
            client,
            http.id,
            cafeId,
            new Date(NOW.getTime() - 11_000),
        ),
    }

    return {
        client,
        viewerId: viewer.id,
        viewerUsername: viewer.username,
        cafeId,
        cafeThumbnail,
        actors: {
            google: { ...google, visitId: visits.google },
            cdn: { ...cdn, visitId: visits.cdn },
            missing: { ...missing, visitId: visits.missing },
            broken: { ...broken, visitId: visits.broken },
            http: { ...http, visitId: visits.http },
        },
    }
}

function createWidgetApp(identity: { id: string; username: string }) {
    return createApp({
        databaseUrl: databaseUrl!,
        widgets: { now: () => NOW },
        identity: {
            resolveSession: async (request: Request) => {
                const cookie = request.headers.get("cookie") ?? ""
                const match = cookie.match(
                    /(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=([^;]+)/,
                )
                if (!match || match[1] !== `token-${identity.id}`) return null
                return {
                    id: `session-${identity.id}`,
                    userId: identity.id,
                    expiresAt: new Date(Date.now() + 3_600_000),
                    user: {
                        id: identity.id,
                        email: `${identity.username}@example.test`,
                        name: identity.username,
                        image: null,
                    },
                }
            },
            loadProfile: async (id: string) =>
                id === identity.id
                    ? {
                          id,
                          username: identity.username,
                          role: "user" as const,
                          isPrivate: false,
                          profileCompleted: true,
                          moderatorRegions: [],
                      }
                    : null,
        },
    })
}

test("the committed API document keeps is_supporter optional beside widget activity photos", async () => {
    const document = JSON.parse(
        await readFile(path.resolve(import.meta.dir, "../../../openapi.json"), "utf8"),
    ) as {
        paths: Record<
            string,
            Record<
                string,
                {
                    responses?: Record<
                        string,
                        {
                            content?: Record<
                                string,
                                {
                                    schema?: {
                                        properties?: Record<string, {
                                            items?: {
                                                properties?: Record<string, unknown>
                                            }
                                        }>
                                    }
                                }
                            >
                        }
                    >
                }
            >
        >
    }

    const activityResponse = document.paths["/v1/widgets/activity"].get.responses![
        "200"
    ].content!["application/json"].schema!
    for (const alias of ["activity", "items", "data"]) {
        const user = activityResponse.properties![alias].items!.properties!.user as {
            required?: string[]
            properties?: Record<string, unknown>
        }
        expect(user.required ?? [], `${alias} user`).not.toContain("is_supporter")
        expect(user.properties?.is_supporter, `${alias} user`).toEqual({
            type: "boolean",
        })
    }
})

describe.skipIf(databaseUrl === null)("widget activity photos and Supporter flags", () => {
    beforeAll(async () => {
        if (!databaseUrl) return
        const client = new Client({ connectionString: databaseUrl })
        await client.connect()
        fixture = await createFixture(client)
    })

    afterAll(async () => {
        if (fixture) {
            await cleanup(fixture.client, fixture)
            await fixture.client.end().catch(() => {})
        }
    })

    test("returns Google-hosted photos unchanged, resizes GroundsPH photos and drops unusable photos, with is_supporter on each person", async () => {
        const app = createWidgetApp({
            id: fixture!.viewerId,
            username: fixture!.viewerUsername,
        })
        const headers = {
            cookie: `better-auth.session_token=token-${fixture!.viewerId}`,
        }
        const getActivity = async () => {
            await fixture!.client.query(
                "DELETE FROM widget_snapshots WHERE user_id = $1",
                [fixture!.viewerId],
            )
            const response = await app.handle(
                new Request("http://localhost/v1/widgets/activity", { headers }),
            )
            expect(response.status).toBe(200)
            return (await response.json()) as {
                activity: Array<{
                    action: string
                    user: {
                        username: string
                        avatar_url?: string | null
                        is_supporter?: boolean
                    }
                    cafe: { slug: string; thumbnail_url?: string | null }
                }>
            }
        }

        const first = await getActivity()
        expect(first.activity).toHaveLength(3)
        const byUsername = new Map(
            first.activity.map((item) => [item.user.username, item]),
        )
        const googleItem = byUsername.get(fixture!.actors.google.username)
        expect(googleItem, "Google actor activity").toBeDefined()
        expect(googleItem!.user.avatar_url).toBe(GOOGLE_PHOTO)
        expect(googleItem!.user.is_supporter).toBe(true)

        const cdnItem = byUsername.get(fixture!.actors.cdn.username)
        expect(cdnItem, "CDN actor activity").toBeDefined()
        expect(cdnItem!.user.avatar_url).toBe(
            `https://cdn.grounds.ph/cdn-cgi/image/width=128,format=auto${CDN_PATH}`,
        )
        expect(cdnItem!.user.is_supporter).toBe(true)

        const missingItem = byUsername.get(fixture!.actors.missing.username)
        expect(missingItem, "missing photo actor activity").toBeDefined()
        expect(missingItem!.user.avatar_url).toBeNull()
        expect(missingItem!.user.is_supporter).toBe(false)

        for (const item of first.activity) {
            expect(typeof item.user.is_supporter).toBe("boolean")
            expect(item.cafe.thumbnail_url).toContain(
                "/cdn-cgi/image/width=640,format=auto",
            )
        }

        await fixture!.client.query(
            `UPDATE cafe_visits SET visited_at = $1 WHERE id = $2`,
            [new Date(NOW.getTime() - 500), fixture!.actors.http.visitId],
        )
        await fixture!.client.query(
            `UPDATE cafe_visits SET visited_at = $1 WHERE id = $2`,
            [new Date(NOW.getTime() - 600), fixture!.actors.broken.visitId],
        )
        await fixture!.client.query(
            `UPDATE cafe_visits SET visited_at = $1 WHERE id = $2`,
            [new Date(NOW.getTime() - 700), fixture!.actors.google.visitId],
        )

        const second = await getActivity()
        const secondByUsername = new Map(
            second.activity.map((item) => [item.user.username, item]),
        )
        const httpItem = secondByUsername.get(fixture!.actors.http.username)
        expect(httpItem, "http actor activity").toBeDefined()
        expect(httpItem!.user.avatar_url).toBeNull()
        expect(httpItem!.user.is_supporter).toBe(false)

        const brokenItem = secondByUsername.get(fixture!.actors.broken.username)
        expect(brokenItem, "broken photo actor activity").toBeDefined()
        expect(brokenItem!.user.avatar_url).toBeNull()
        expect(brokenItem!.user.is_supporter).toBe(false)

        const googleAgain = secondByUsername.get(fixture!.actors.google.username)
        expect(googleAgain, "Google actor activity after reorder").toBeDefined()
        expect(googleAgain!.user.avatar_url).toBe(GOOGLE_PHOTO)
        expect(googleAgain!.user.is_supporter).toBe(true)

        // The second read stored a snapshot with the active flag. Expiry
        // after the snapshot was stored must still read as not a Supporter.
        await fixture!.client.query(
            `UPDATE "user" SET supporter_expires_at = $1 WHERE id = $2`,
            [new Date(NOW.getTime() - 3_600_000), fixture!.actors.google.id],
        )
        const third = await app.handle(
            new Request("http://localhost/v1/widgets/activity", { headers }),
        )
        expect(third.status).toBe(200)
        const thirdBody = (await third.json()) as typeof second
        const expiredGoogle = thirdBody.activity.find(
            (item) =>
                item.user.username === fixture!.actors.google.username,
        )
        expect(expiredGoogle, "expired Supporter activity").toBeDefined()
        expect(expiredGoogle!.user.avatar_url).toBe(GOOGLE_PHOTO)
        expect(expiredGoogle!.user.is_supporter).toBe(false)
    })
})
