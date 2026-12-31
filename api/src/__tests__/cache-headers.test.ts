import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { localDatabaseUrl } from "./support"
import { createApp } from "../app"

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

async function liveDatabaseUrl(): Promise<string | null> {
    const candidate = localDatabaseUrl()
    if (!candidate) return null
    try {
        const database = new URL(candidate).pathname.replace(/^\//, "")
        if (database === "groundsph") return null
    } catch {
        return null
    }
    const client = new Client({
        connectionString: candidate,
        connectionTimeoutMillis: 2000,
    })
    try {
        await client.connect()
        await client.query("SELECT 1 FROM cafes LIMIT 0")
        return candidate
    } catch {
        return null
    } finally {
        await client.end().catch(() => {})
    }
}

const dbUrl = await liveDatabaseUrl()
if (dbUrl) process.env.DATABASE_URL ??= dbUrl

const client = dbUrl ? new Client({ connectionString: dbUrl }) : null
if (client) await client.connect()

const createdCafes: string[] = []
const createdBuckets: Array<{ scope: string; subjectId: string }> = []

interface PublicReadFixture {
    slug: string
    province: string
    city: string
}

let fixture: PublicReadFixture | null = null

beforeAll(async () => {
    if (!client) return
    const token = randomUUID().replace(/-/g, "").slice(0, 12)
    const id = randomUUID()
    const slug = `cache-headers-${token}`
    const province = `Cacheprovince${token}`
    const city = `Cachecity${token}`
    await client.query(
        `INSERT INTO cafes
            (id, name, slug, thumbnail, address_display, city_municipality,
             province, region, price_level, is_test, is_published, is_active)
         VALUES ($1, $2, $3, $4, '1 Cache Street', $5, $6, 'Cache Region', 'mid', false, true, true)`,
        [
            id,
            `Cache Cafe ${token}`,
            slug,
            `https://cdn.test/${slug}.jpg`,
            city,
            province,
        ],
    )
    createdCafes.push(id)
    fixture = { slug, province, city }
})

afterEach(async () => {
    if (!client) return
    for (const bucket of createdBuckets.splice(0)) {
        await client.query(
            "DELETE FROM rate_limit_buckets WHERE scope = $1 AND subject_id = $2",
            [bucket.scope, bucket.subjectId],
        )
    }
})

afterAll(async () => {
    if (!client) return
    if (createdCafes.length > 0) {
        await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [
            createdCafes.splice(0),
        ])
    }
    await client.end().catch(() => {})
})

function varyTokens(response: Response): string[] {
    return (response.headers.get("vary") ?? "")
        .split(",")
        .map((part) => part.trim().toLowerCase())
        .filter(Boolean)
}

function publicReadPaths(data: PublicReadFixture) {
    return [
        { name: "cafe list", path: "/v1/cafes" },
        { name: "cafe by slug", path: `/v1/cafes/${data.slug}` },
        {
            name: "city listing",
            path: `/v1/cafes/locations/${encodeURIComponent(data.province)}/${encodeURIComponent(data.city)}`,
        },
        { name: "menu", path: `/v1/cafes/${data.slug}/menu` },
        { name: "reviews", path: `/v1/cafes/${data.slug}/reviews` },
        { name: "recent reviews", path: "/v1/reviews/recent" },
        { name: "explore locations", path: "/v1/explore/locations" },
    ]
}

function sessionApp() {
    return createApp({
        identity: {
            resolveSession: async (request) => {
                const id = request.headers.get("x-test-user")
                if (!id) return null
                return {
                    id: `session-${id}`,
                    userId: id,
                    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                    user: { id, email: `${id}@example.test`, name: "Test" },
                }
            },
            loadProfile: async (id) =>
                id
                    ? {
                          id,
                          username: "tester",
                          role: "user",
                          isPrivate: false,
                          profileCompleted: true,
                          moderatorRegions: [],
                      }
                    : null,
        },
    })
}

describe("authenticated response cache headers", () => {
    test("session routes default to private, no-store with Vary: Authorization", async () => {
        const app = sessionApp()
        const response = await app.handle(
            new Request("http://localhost/v1/platform/links", {
                method: "POST",
                headers: {
                    "content-type": "application/json",
                    authorization: "Bearer test-token",
                    "x-test-user": "cache-user",
                },
                body: JSON.stringify({
                    url: "https://grounds.ph/cafes/kapihan-ni-kuya",
                }),
            }),
        )
        expect(response.status).toBe(200)
        expect(response.headers.get("cache-control")).toBe("private, no-store")
        expect(response.headers.get("vary")).toContain("Authorization")
    })

    test("explicitly public routes keep their public cache header even with auth credentials", async () => {
        const app = sessionApp()
        const response = await app.handle(
            new Request(
                "http://localhost/v1/platform/links/resolve?url=https%3A%2F%2Fgrounds.ph%2Fcafes%2Fkapihan-ni-kuya",
                {
                    headers: {
                        authorization: "Bearer test-token",
                        cookie: "better-auth.session_token=test",
                    },
                },
            ),
        )
        expect(response.status).toBe(200)
        expect(response.headers.get("cache-control")).toBe("public, max-age=300")

        const meta = await app.handle(
            new Request("http://localhost/v1/platform/meta", {
                headers: { authorization: "Bearer test-token" },
            }),
        )
        expect(meta.status).toBe(200)
        expect(meta.headers.get("cache-control")).toBe(
            "public, max-age=0, must-revalidate",
        )
    })
})

describe("public read cache headers", () => {
    test.skipIf(dbUrl === null)(
        "anonymous public reads return public, max-age=60",
        async () => {
            const app = createApp({ allowedOrigins: ["https://grounds.ph"] })
            for (const endpoint of publicReadPaths(fixture!)) {
                const response = await app.handle(
                    new Request(`http://localhost${endpoint.path}`),
                )
                expect(response.status, endpoint.name).toBe(200)
                expect(
                    response.headers.get("cache-control"),
                    endpoint.name,
                ).toBe("public, max-age=60")
                const vary = varyTokens(response)
                expect(vary, endpoint.name).toContain("authorization")
                expect(vary, endpoint.name).toContain("cookie")
                expect(new Set(vary).size, endpoint.name).toBe(vary.length)
            }
        },
    )

    test.skipIf(dbUrl === null)(
        "the same public reads with a session cookie or bearer token stay private, no-store",
        async () => {
            const app = createApp({ allowedOrigins: ["https://grounds.ph"] })
            const credentials: Array<{
                label: string
                headers: Record<string, string>
            }> = [
                {
                    label: "session cookie",
                    headers: { cookie: "better-auth.session_token=test" },
                },
                {
                    label: "bearer token",
                    headers: { authorization: "Bearer test-token" },
                },
            ]
            for (const credential of credentials) {
                for (const endpoint of publicReadPaths(fixture!)) {
                    const response = await app.handle(
                        new Request(`http://localhost${endpoint.path}`, {
                            headers: credential.headers,
                        }),
                    )
                    const label = `${credential.label} ${endpoint.name}`
                    expect(response.status, label).toBe(200)
                    expect(
                        response.headers.get("cache-control"),
                        label,
                    ).toBe("private, no-store")
                    expect(varyTokens(response), label).toContain(
                        "authorization",
                    )
                }
            }
        },
    )

    test.skipIf(dbUrl === null)(
        "reverse geocode and IP lookup gain no public cache header",
        async () => {
            const originalFetch = globalThis.fetch
            const reverseSubject = `cache-rv-${randomUUID()}`
            const ipSubject = `203.0.113.${Math.floor(Math.random() * 200) + 20}`
            createdBuckets.push(
                { scope: "explore-reverse-geocode", subjectId: reverseSubject },
                { scope: "explore-locations-from-ip", subjectId: ipSubject },
            )
            globalThis.fetch = (async (input: string | URL | Request) => {
                const url = String(input)
                if (url.includes("nominatim")) {
                    return new Response(
                        JSON.stringify({
                            display_name: "Makati, Metro Manila, Philippines",
                            address: {
                                city: "Makati",
                                state: "Metro Manila",
                                country: "Philippines",
                            },
                        }),
                        {
                            headers: { "content-type": "application/json" },
                        },
                    )
                }
                return new Response(
                    JSON.stringify({
                        status: "success",
                        city: "Makati",
                        regionName: "Metro Manila",
                        lat: 14.55,
                        lon: 121.02,
                    }),
                    { headers: { "content-type": "application/json" } },
                )
            }) as unknown as typeof fetch
            try {
                const app = createApp({
                    allowedOrigins: ["https://grounds.ph"],
                })
                const reverse = await app.handle(
                    new Request(
                        "http://localhost/v1/explore/locations/reverse?lat=14.5547&lng=121.0244",
                        { headers: { "cf-connecting-ip": reverseSubject } },
                    ),
                )
                expect(reverse.status).toBe(200)
                expect(
                    reverse.headers.get("cache-control") ?? "",
                ).not.toContain("public")

                const fromIp = await app.handle(
                    new Request(
                        "http://localhost/v1/explore/locations/from-ip",
                        { headers: { "cf-connecting-ip": ipSubject } },
                    ),
                )
                expect(fromIp.status).toBe(200)
                expect(
                    fromIp.headers.get("cache-control") ?? "",
                ).not.toContain("public")
            } finally {
                globalThis.fetch = originalFetch
            }
        },
    )

    test.skipIf(dbUrl === null)(
        "open-now lists gain no public cache header",
        async () => {
            const app = createApp({ allowedOrigins: ["https://grounds.ph"] })
            for (const path of [
                "/v1/cafes?open_now=true&as_of=2026-01-05T12%3A00%3A00%2B08%3A00",
                "/v1/cafes?open_now=true",
            ]) {
                const response = await app.handle(
                    new Request(`http://localhost${path}`),
                )
                expect(response.status).toBe(200)
                expect(
                    response.headers.get("cache-control") ?? "",
                    path,
                ).not.toContain("public")
            }
        },
    )

    test.skipIf(dbUrl === null)(
        "error responses gain no public cache header",
        async () => {
            const app = createApp({ allowedOrigins: ["https://grounds.ph"] })
            const missingSlug = await app.handle(
                new Request(
                    `http://localhost/v1/cafes/missing-${randomUUID()}`,
                ),
            )
            expect(missingSlug.status).toBe(404)
            expect(
                missingSlug.headers.get("cache-control") ?? "",
            ).not.toContain("public")

            const invalidQuery = await app.handle(
                new Request("http://localhost/v1/cafes?limit=0"),
            )
            expect(invalidQuery.status).toBe(422)
            expect(
                invalidQuery.headers.get("cache-control") ?? "",
            ).not.toContain("public")
        },
    )

    test.skipIf(dbUrl === null)(
        "a cross-origin public read keeps Vary: Origin and the allowed origin",
        async () => {
            const origin = "https://grounds.ph"
            const app = createApp({ allowedOrigins: [origin] })
            const response = await app.handle(
                new Request("http://localhost/v1/cafes", {
                    headers: { origin },
                }),
            )
            expect(response.status).toBe(200)
            expect(response.headers.get("cache-control")).toBe(
                "public, max-age=60",
            )
            expect(response.headers.get("access-control-allow-origin")).toBe(
                origin,
            )
            expect(response.headers.get("vary")).toContain("Origin")
            const vary = varyTokens(response)
            expect(vary).toContain("origin")
            expect(vary).toContain("authorization")
            expect(vary).toContain("cookie")
            expect(new Set(vary).size).toBe(vary.length)

            const authed = await app.handle(
                new Request("http://localhost/v1/cafes", {
                    headers: {
                        origin,
                        authorization: "Bearer test-token",
                    },
                }),
            )
            expect(authed.status).toBe(200)
            expect(authed.headers.get("cache-control")).toBe(
                "private, no-store",
            )
            expect(authed.headers.get("access-control-allow-origin")).toBe(
                origin,
            )
            expect(authed.headers.get("vary")).toContain("Origin")
            expect(varyTokens(authed)).toContain("authorization")
        },
    )
})
