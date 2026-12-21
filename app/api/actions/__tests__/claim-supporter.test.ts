import { describe, it, expect, beforeEach, afterEach, mock } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"

let currentUser: { id: string } | null = null
let currentCookie: string | null = "better-auth.session_token=session-123"
let headersError: Error | null = null
const revalidatedPaths: string[] = []

mock.module("@/lib/auth", () => ({
    getCurrentUser: async () => currentUser,
}))

mock.module("next/headers", () => ({
    headers: async () => {
        if (headersError) throw headersError
        return {
            get: (key: string) =>
                key.toLowerCase() === "cookie" ? currentCookie : null,
        }
    },
}))

mock.module("next/cache", () => ({
    revalidatePath: (path: string) => {
        revalidatedPaths.push(path)
    },
}))

const claimSupporter = await import("../claim-supporter")

interface FetchCall {
    url: string
    init?: RequestInit
}

const originalFetch = globalThis.fetch
const ENV_KEYS = [
    "API_BASE_URL",
    "NEXT_PUBLIC_API_URL",
    "NODE_ENV",
] as const
const originalEnv = Object.fromEntries(
    ENV_KEYS.map((key) => [key, process.env[key]])
)

function setEnv(values: Partial<Record<(typeof ENV_KEYS)[number], string>>) {
    for (const key of ENV_KEYS) {
        if (values[key] === undefined) {
            delete process.env[key]
        } else {
            process.env[key] = values[key]
        }
    }
}

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
    })
}

beforeEach(() => {
    currentUser = { id: "user-1" }
    currentCookie = "better-auth.session_token=session-123"
    headersError = null
    revalidatedPaths.length = 0
    setEnv({ API_BASE_URL: "https://api.test" })
})

afterEach(() => {
    globalThis.fetch = originalFetch
    for (const key of ENV_KEYS) {
        const value = originalEnv[key]
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
    }
})

describe("claimSupporterStatus delegates to the deployed API", () => {
    it("forwards the session cookie and email to the resolved API base", async () => {
        const calls: FetchCall[] = []
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
            calls.push({ url: String(input), init })
            return jsonResponse({
                success: true,
                already_supporter: false,
                is_lifetime: false,
                badge_awarded: true,
                support_since: "2026-12-01T00:00:00.000Z",
                supporter_expires_at: "2026-12-31T00:00:00.000Z",
            })
        }) as typeof fetch

        const result = await claimSupporter.claimSupporterStatus("alice@example.com")

        expect(result).toEqual({
            success: true,
            alreadySupporter: false,
            badgeAwarded: true,
            isLifetime: false,
        })
        expect(calls).toHaveLength(1)
        expect(calls[0].url).toBe("https://api.test/v1/me/supporter/claim")
        expect(calls[0].init?.method).toBe("POST")
        const requestHeaders = new Headers(calls[0].init?.headers)
        expect(requestHeaders.get("cookie")).toBe(
            "better-auth.session_token=session-123"
        )
        expect(requestHeaders.get("content-type")).toContain("application/json")
        expect(calls[0].init?.cache).toBe("no-store")
        expect(JSON.parse(String(calls[0].init?.body))).toEqual({
            email: "alice@example.com",
        })
        expect(revalidatedPaths).toEqual(["/profile/claim-supporter"])
    })

    it("prefers API_BASE_URL and trims trailing slashes", async () => {
        setEnv({ API_BASE_URL: "https://explicit.example///" })
        let url = ""
        globalThis.fetch = (async (input: RequestInfo | URL) => {
            url = String(input)
            return jsonResponse({
                success: true,
                already_supporter: false,
                is_lifetime: false,
                badge_awarded: true,
                support_since: null,
                supporter_expires_at: null,
            })
        }) as typeof fetch

        await claimSupporter.claimSupporterStatus("alice@example.com")
        expect(url).toBe("https://explicit.example/v1/me/supporter/claim")
    })

    it("falls back to NEXT_PUBLIC_API_URL when API_BASE_URL is unset", async () => {
        setEnv({ NEXT_PUBLIC_API_URL: "https://public-api.example/" })
        let url = ""
        globalThis.fetch = (async (input: RequestInfo | URL) => {
            url = String(input)
            return jsonResponse({
                success: true,
                already_supporter: false,
                is_lifetime: false,
                badge_awarded: true,
                support_since: null,
                supporter_expires_at: null,
            })
        }) as typeof fetch

        await claimSupporter.claimSupporterStatus("alice@example.com")
        expect(url).toBe("https://public-api.example/v1/me/supporter/claim")
    })

    it("uses the production API default when no base is configured", async () => {
        setEnv({ NODE_ENV: "production" })
        let url = ""
        globalThis.fetch = (async (input: RequestInfo | URL) => {
            url = String(input)
            return jsonResponse({
                success: true,
                already_supporter: false,
                is_lifetime: false,
                badge_awarded: true,
                support_since: null,
                supporter_expires_at: null,
            })
        }) as typeof fetch

        await claimSupporter.claimSupporterStatus("alice@example.com")
        expect(url).toBe("https://api.grounds.ph/v1/me/supporter/claim")
    })

    it("uses the local API default outside production when no base is configured", async () => {
        setEnv({ NODE_ENV: "development" })
        let url = ""
        globalThis.fetch = (async (input: RequestInfo | URL) => {
            url = String(input)
            return jsonResponse({
                success: true,
                already_supporter: false,
                is_lifetime: false,
                badge_awarded: true,
                support_since: null,
                supporter_expires_at: null,
            })
        }) as typeof fetch

        await claimSupporter.claimSupporterStatus("alice@example.com")
        expect(url).toBe("http://localhost:3001/v1/me/supporter/claim")
    })

    it("maps an already-supporter API response", async () => {
        globalThis.fetch = (async () =>
            jsonResponse({
                success: true,
                already_supporter: true,
                is_lifetime: true,
                badge_awarded: false,
                support_since: "2026-01-01T00:00:00.000Z",
                supporter_expires_at: null,
            })) as typeof fetch

        expect(
            await claimSupporter.claimSupporterStatus("alice@example.com")
        ).toEqual({
            success: true,
            alreadySupporter: true,
            badgeAwarded: false,
            isLifetime: true,
        })
    })

    it("maps a lifetime API response", async () => {
        globalThis.fetch = (async () =>
            jsonResponse({
                success: true,
                already_supporter: false,
                is_lifetime: true,
                badge_awarded: true,
                support_since: "2026-12-01T00:00:00.000Z",
                supporter_expires_at: null,
            })) as typeof fetch

        expect(
            await claimSupporter.claimSupporterStatus("alice@example.com")
        ).toEqual({
            success: true,
            alreadySupporter: false,
            badgeAwarded: true,
            isLifetime: true,
        })
    })

    it.each([
        [
            "forbidden",
            403,
            "forbidden",
            "A supporter payment can only be claimed with the signed-in account's own email address.",
        ],
        [
            "validation",
            422,
            "validation_failed",
            "That supporter payment has already been claimed",
        ],
        [
            "not-found",
            404,
            "not_found",
            "No unclaimed supporter payment was found for the signed-in account's email address.",
        ],
    ])(
        "surfaces the API message for %s failures",
        async (_label, status, code, message) => {
            globalThis.fetch = (async () =>
                jsonResponse(
                    {
                        error: {
                            code,
                            message,
                            details: {},
                            retryable: false,
                        },
                        request_id: "req-1",
                        server_time: "2026-12-21T00:00:00.000Z",
                    },
                    status
                )) as typeof fetch

            expect(
                await claimSupporter.claimSupporterStatus("alice@example.com")
            ).toEqual({
                success: false,
                error: message,
            })
        }
    )

    it("names sign-in for an unauthenticated API response", async () => {
        globalThis.fetch = (async () =>
            jsonResponse(
                {
                    error: {
                        code: "unauthenticated",
                        message: "Authentication is required.",
                        details: {},
                        retryable: false,
                    },
                    request_id: "req-1",
                    server_time: "2026-12-21T00:00:00.000Z",
                },
                401
            )) as typeof fetch

        const result = await claimSupporter.claimSupporterStatus(
            "alice@example.com"
        )

        expect(result.success).toBe(false)
        expect(result.error).toMatch(/sign/i)
    })

    it("reports service unavailability when the API cannot be reached", async () => {
        globalThis.fetch = (async () => {
            throw new TypeError("fetch failed")
        }) as typeof fetch
        const originalConsoleError = console.error
        console.error = () => {}
        let result: Awaited<
            ReturnType<typeof claimSupporter.claimSupporterStatus>
        >
        try {
            result = await claimSupporter.claimSupporterStatus(
                "alice@example.com"
            )
        } finally {
            console.error = originalConsoleError
        }

        expect(result.success).toBe(false)
        expect(result.error).toMatch(/unavailable/i)
    })

    it("fails without calling the API when there is no signed-in session", async () => {
        currentUser = null
        let called = false
        globalThis.fetch = (async () => {
            called = true
            return jsonResponse({ success: true })
        }) as typeof fetch

        const result = await claimSupporter.claimSupporterStatus(
            "alice@example.com"
        )

        expect(result.success).toBe(false)
        expect(called).toBe(false)
    })

    it("fails without calling the API when the browser session cookie is absent", async () => {
        currentCookie = null
        let called = false
        globalThis.fetch = (async () => {
            called = true
            return jsonResponse({ success: true })
        }) as typeof fetch

        const result = await claimSupporter.claimSupporterStatus(
            "alice@example.com"
        )

        expect(result.success).toBe(false)
        expect(called).toBe(false)
    })

    it("returns a sign-in error without calling the API when request headers cannot be read", async () => {
        headersError = new Error("headers unavailable")
        let called = false
        globalThis.fetch = (async () => {
            called = true
            return jsonResponse({ success: true })
        }) as typeof fetch
        const originalConsoleError = console.error
        console.error = () => {}
        let result: Awaited<
            ReturnType<typeof claimSupporter.claimSupporterStatus>
        >
        try {
            result = await claimSupporter.claimSupporterStatus(
                "alice@example.com"
            )
        } finally {
            console.error = originalConsoleError
        }

        expect(result.success).toBe(false)
        expect(result.error).toMatch(/sign/i)
        expect(called).toBe(false)
        expect(revalidatedPaths).toEqual([])
    })

    it("does not revalidate the claim page when the API refuses the claim", async () => {
        globalThis.fetch = (async () =>
            jsonResponse(
                {
                    error: {
                        code: "not_found",
                        message: "No unclaimed supporter payment was found.",
                        details: {},
                        retryable: false,
                    },
                },
                404
            )) as typeof fetch

        const result = await claimSupporter.claimSupporterStatus(
            "alice@example.com"
        )

        expect(result.success).toBe(false)
        expect(revalidatedPaths).toEqual([])
    })
})

describe("claimSupporterStatus no longer owns supporter persistence", () => {
    const source = readFileSync(
        path.join(process.cwd(), "app/api/actions/claim-supporter.ts"),
        "utf8"
    )

    it("does not import the Ko-fi expiry module or supporter database modules", () => {
        expect(source).not.toMatch(/utils\/kofi/)
        expect(source).not.toMatch(/@\/db\b/)
        expect(source).not.toMatch(/drizzle-orm/)
        expect(source).not.toMatch(/badge-logic/)
    })

    it("does not reference supporter payments, the user table or user badges", () => {
        expect(source).not.toMatch(/supporterSubscriptions/)
        expect(source).not.toMatch(/\buserTable\b/)
        expect(source).not.toMatch(/\buserBadges\b|\buser_badges\b/)
        expect(source).not.toMatch(/checkAndAwardBadges/)
        expect(source).not.toMatch(/convertToUSD|LIFETIME_THRESHOLD_USD|ONE_TIME_DURATION_DAYS|GRACE_PERIOD_DAYS/)
    })

    it("keeps the ClaimResult shape the claim page consumes", async () => {
        const { createElement } = await import("react")
        const { renderToStaticMarkup } = await import("react-dom/server")
        const { default: ClaimSupporter } = await import(
            "@/components/profile/ClaimSupporter"
        )
        const result: import("../claim-supporter").ClaimResult = {
            success: true,
            alreadySupporter: false,
            badgeAwarded: true,
            isLifetime: false,
        }
        expect(result.success).toBe(true)

        const html = renderToStaticMarkup(createElement(ClaimSupporter))
        expect(html).toContain("Claim")
    })
})
