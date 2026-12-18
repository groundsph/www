import { afterAll, afterEach, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { createApp } from "../app"
import { reachableDatabaseUrl } from "./support"

const databaseUrl = await reachableDatabaseUrl()

const createdReportIds: string[] = []
const createdBucketKeys: string[] = []

const ORIGINAL_MAX = process.env.CLIENT_ERROR_RATE_LIMIT_MAX
const ORIGINAL_WINDOW = process.env.CLIENT_ERROR_RATE_LIMIT_WINDOW_SECONDS

function restoreRateLimitEnv(): void {
    if (ORIGINAL_MAX === undefined) delete process.env.CLIENT_ERROR_RATE_LIMIT_MAX
    else process.env.CLIENT_ERROR_RATE_LIMIT_MAX = ORIGINAL_MAX
    if (ORIGINAL_WINDOW === undefined) {
        delete process.env.CLIENT_ERROR_RATE_LIMIT_WINDOW_SECONDS
    } else {
        process.env.CLIENT_ERROR_RATE_LIMIT_WINDOW_SECONDS = ORIGINAL_WINDOW
    }
}

afterEach(restoreRateLimitEnv)

afterAll(async () => {
    if (!databaseUrl) return
    if (createdReportIds.length === 0 && createdBucketKeys.length === 0) return
    const client = new Client({ connectionString: databaseUrl })
    await client.connect()
    try {
        for (const id of createdReportIds) {
            await client.query("DELETE FROM client_error_reports WHERE id = $1", [id])
        }
        for (const key of createdBucketKeys) {
            await client.query(
                "DELETE FROM client_error_rate_limits WHERE bucket_key = $1",
                [key],
            )
        }
    } finally {
        await client.end()
    }
})

interface ErrorEnvelope {
    error: { code: string; retryable: boolean; details: Record<string, unknown> }
    request_id: string
    server_time: string
}

describe("client error reports", () => {
    test.skipIf(databaseUrl === null)(
        "a report is accepted without a session and stored",
        async () => {
            const ip = `198.51.100.${Math.floor(Math.random() * 200) + 1}`
            const bucketKey = `client-errors:${ip}`
            createdBucketKeys.push(bucketKey)

            const app = createApp({ databaseUrl: databaseUrl! })
            const response = await app.handle(
                new Request("http://localhost/v1/platform/client-errors", {
                    method: "POST",
                    headers: {
                        "content-type": "application/json",
                        "cf-connecting-ip": ip,
                    },
                    body: JSON.stringify({
                        kind: "crash",
                        message: "Index out of range",
                        stack: "App/ViewController.swift:42",
                        platform: "ios",
                        app_version: "2.1.0",
                        os_version: "26.0",
                        context: { screen: "cafe_detail" },
                    }),
                }),
            )

            expect(response.status).toBe(202)
            const body = (await response.json()) as {
                accepted: boolean
                report_id: string
            }
            expect(body.accepted).toBe(true)
            expect(body.report_id.length).toBeGreaterThan(0)
            createdReportIds.push(body.report_id)

            expect(response.headers.get("ratelimit-limit")).toBeTruthy()
            expect(Number(response.headers.get("ratelimit-remaining"))).toBeGreaterThanOrEqual(0)
            expect(Number(response.headers.get("ratelimit-reset"))).toBeGreaterThan(0)

            const client = new Client({ connectionString: databaseUrl! })
            await client.connect()
            try {
                const result = await client.query<{
                    kind: string
                    message: string
                    app_version: string
                    context: Record<string, unknown>
                }>(
                    `SELECT kind, message, app_version, context
                     FROM client_error_reports WHERE id = $1`,
                    [body.report_id],
                )
                expect(result.rowCount).toBe(1)
                expect(result.rows[0].kind).toBe("crash")
                expect(result.rows[0].message).toBe("Index out of range")
                expect(result.rows[0].app_version).toBe("2.1.0")
                expect(result.rows[0].context).toEqual({ screen: "cafe_detail" })
            } finally {
                await client.end()
            }
        },
    )

    test.skipIf(databaseUrl === null)(
        "reports are rate limited with limit, remaining, reset and retry-after headers",
        async () => {
            process.env.CLIENT_ERROR_RATE_LIMIT_MAX = "2"
            process.env.CLIENT_ERROR_RATE_LIMIT_WINDOW_SECONDS = "60"
            const ip = `203.0.113.${Math.floor(Math.random() * 200) + 1}`
            const bucketKey = `client-errors:${ip}`
            createdBucketKeys.push(bucketKey)

            const app = createApp({ databaseUrl: databaseUrl! })
            const send = async (extraHeaders: Record<string, string> = {}) => {
                const response = await app.handle(
                    new Request("http://localhost/v1/platform/client-errors", {
                        method: "POST",
                        headers: {
                            "content-type": "application/json",
                            "cf-connecting-ip": ip,
                            ...extraHeaders,
                        },
                        body: JSON.stringify({
                            kind: "non_fatal",
                            message: "failed to decode response",
                        }),
                    }),
                )
                if (response.status === 202) {
                    const body = (await response.json()) as { report_id: string }
                    createdReportIds.push(body.report_id)
                }
                return response
            }

            const first = await send()
            expect(first.status).toBe(202)
            expect(first.headers.get("ratelimit-limit")).toBe("2")
            expect(first.headers.get("ratelimit-remaining")).toBe("1")

            const second = await send()
            expect(second.status).toBe(202)
            expect(second.headers.get("ratelimit-remaining")).toBe("0")

            const third = await send({ "x-forwarded-for": "192.0.2.250" })
            expect(third.status).toBe(429)
            expect(third.headers.get("retry-after")).toBeTruthy()
            expect(third.headers.get("ratelimit-limit")).toBe("2")
            expect(third.headers.get("ratelimit-remaining")).toBe("0")
            const body = (await third.json()) as ErrorEnvelope
            expect(body.error.code).toBe("rate_limited")
            expect(body.error.retryable).toBe(true)
            expect(typeof body.request_id).toBe("string")
            expect(Number.isNaN(Date.parse(body.server_time))).toBe(false)
        },
    )

    test.skipIf(databaseUrl === null)(
        "a malformed report is rejected with the validation envelope",
        async () => {
            const app = createApp({ databaseUrl: databaseUrl! })
            const response = await app.handle(
                new Request("http://localhost/v1/platform/client-errors", {
                    method: "POST",
                    headers: {
                        "content-type": "application/json",
                        "cf-connecting-ip": `192.0.2.${Math.floor(Math.random() * 200) + 1}`,
                    },
                    body: JSON.stringify({ kind: "crash" }),
                }),
            )
            expect(response.status).toBe(422)
            const body = (await response.json()) as ErrorEnvelope
            expect(body.error.code).toBe("validation_failed")
        },
    )
})
