import { describe, expect, test } from "bun:test"
import { isActiveSupporter } from "../index"

const now = new Date("2026-12-20T00:00:00.000Z")

describe("active Supporter rule", () => {
    test("is true when the stored flag is true and the end date is ahead", () => {
        expect(
            isActiveSupporter(
                {
                    isSupporter: true,
                    supporterExpiresAt: new Date("2026-12-20T00:00:01.000Z"),
                },
                now,
            ),
        ).toBe(true)
    })

    test("is true for a lifetime Supporter with no end date", () => {
        expect(
            isActiveSupporter({ isSupporter: true, supporterExpiresAt: null }, now),
        ).toBe(true)
    })

    test("is false when the end date has passed even while the flag is true", () => {
        expect(
            isActiveSupporter(
                {
                    isSupporter: true,
                    supporterExpiresAt: new Date("2026-12-19T23:59:59.000Z"),
                },
                now,
            ),
        ).toBe(false)
        expect(
            isActiveSupporter(
                { isSupporter: true, supporterExpiresAt: now },
                now,
            ),
        ).toBe(false)
    })

    test("is false when the stored flag is false or the account is missing", () => {
        expect(
            isActiveSupporter({ isSupporter: false, supporterExpiresAt: null }, now),
        ).toBe(false)
        expect(isActiveSupporter(null, now)).toBe(false)
        expect(isActiveSupporter(undefined, now)).toBe(false)
    })
})
