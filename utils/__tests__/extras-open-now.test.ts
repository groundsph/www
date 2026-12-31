import { describe, expect, it } from "bun:test"
import { isOpenNowInManila } from "@/utils/extras"
import type { OperatingHours } from "@/utils/types/cafe"

const WED_EARLY: OperatingHours = [
    { day: "wed", open: "00:00", close: "03:00" },
]

const TUE_EVENING: OperatingHours = [
    { day: "tue", open: "17:00", close: "19:00" },
]

describe("isOpenNowInManila", () => {
    it("treats 2026-07-01T02:00:00Z as Wednesday 10:00 Manila", () => {
        const status = isOpenNowInManila(
            WED_EARLY,
            new Date("2026-07-01T02:00:00.000Z"),
        )

        expect(status.isOpen).toBe(false)
    })

    it("treats 2026-06-30T18:00:00Z as Wednesday 02:00 Manila", () => {
        const closed = isOpenNowInManila(
            TUE_EVENING,
            new Date("2026-06-30T18:00:00.000Z"),
        )
        expect(closed.isOpen).toBe(false)

        const open = isOpenNowInManila(
            WED_EARLY,
            new Date("2026-06-30T18:00:00.000Z"),
        )
        expect(open.isOpen).toBe(true)
    })

    it("uses Manila time on a normal daytime window", () => {
        const daytime: OperatingHours = [
            { day: "wed", open: "08:00", close: "19:00" },
        ]

        expect(
            isOpenNowInManila(
                daytime,
                new Date("2026-07-01T02:00:00.000Z"),
            ).isOpen,
        ).toBe(true)
        expect(
            isOpenNowInManila(
                daytime,
                new Date("2026-06-30T18:00:00.000Z"),
            ).isOpen,
        ).toBe(false)
    })
})
