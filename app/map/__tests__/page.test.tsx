import { describe, it, expect, mock, beforeEach, afterEach, spyOn } from "bun:test"
import React from "react"
import { render, screen, cleanup } from "@testing-library/react"

const mockGetCurrentUser = mock(
    (): Promise<{ id: string } | null> => Promise.resolve(null),
)
const mockTrackMapUsage = mock(
    (): Promise<{ awarded: boolean; badgeName?: string; error?: string }> =>
        Promise.resolve({ awarded: true, badgeName: "Eye Spy" }),
)
const mockGetAllPublishedCafes = mock(() =>
    Promise.resolve([
        { id: "cafe-1", name: "Kape Lolo" },
        { id: "cafe-2", name: "Barako Haus" },
    ]),
)

mock.module("@/lib/auth", () => ({
    getCurrentUser: mockGetCurrentUser,
}))

mock.module("@/app/api/actions/badges", () => ({
    trackMapUsage: mockTrackMapUsage,
}))

mock.module("@/app/api/actions/cafe", () => ({
    getAllPublishedCafes: mockGetAllPublishedCafes,
}))

mock.module("@/components/map/CafeMapWrapper", () => ({
    default: ({ cafes }: { cafes: unknown[] }) => (
        <div data-testid='map-wrapper' data-cafes={String(cafes.length)} />
    ),
}))

import MapPage from "@/app/map/page"

describe("Cafe map page badge award", () => {
    beforeEach(() => {
        mockGetCurrentUser.mockClear()
        mockTrackMapUsage.mockClear()
        mockGetAllPublishedCafes.mockClear()
        mockGetCurrentUser.mockImplementation(() =>
            Promise.resolve({ id: "user-1" }),
        )
        mockTrackMapUsage.mockImplementation(() =>
            Promise.resolve({ awarded: true, badgeName: "Eye Spy" }),
        )
    })

    afterEach(() => {
        cleanup()
    })

    it("asks for the Badge once per visit when signed in", async () => {
        const element = await MapPage()
        render(element)

        expect(mockTrackMapUsage).toHaveBeenCalledTimes(1)
        const map = screen.getByTestId("map-wrapper")
        expect(map.getAttribute("data-cafes")).toBe("2")
    })

    it("asks for nothing and shows no error when signed out", async () => {
        mockGetCurrentUser.mockImplementation(() => Promise.resolve(null))
        mockTrackMapUsage.mockImplementation(() => {
            throw new Error("the badge action must not be called signed out")
        })

        const element = await MapPage()
        render(element)

        expect(mockTrackMapUsage).not.toHaveBeenCalled()
        expect(screen.getByTestId("map-wrapper")).toBeTruthy()
        expect(document.body.textContent ?? "").not.toContain("Not authenticated")
        expect(document.body.textContent ?? "").not.toContain("error")
    })

    it("logs the returned error and shows no error when the award reports a failure", async () => {
        const logged = spyOn(console, "error").mockImplementation(() => {})
        mockTrackMapUsage.mockImplementation(() =>
            Promise.resolve({ awarded: false, error: "badge definition missing" }),
        )
        try {
            const element = await MapPage()
            render(element)

            expect(mockTrackMapUsage).toHaveBeenCalledTimes(1)
            expect(screen.getByTestId("map-wrapper")).toBeTruthy()
            expect(document.body.textContent ?? "").not.toContain(
                "badge definition missing",
            )
            expect(logged).toHaveBeenCalled()
        } finally {
            logged.mockRestore()
        }
    })

    it("keeps the map working and shows no error when the award fails", async () => {
        const logged = spyOn(console, "error").mockImplementation(() => {})
        mockTrackMapUsage.mockImplementation(() =>
            Promise.reject(new Error("badge database unavailable")),
        )
        try {
            const element = await MapPage()
            render(element)

            expect(mockTrackMapUsage).toHaveBeenCalledTimes(1)
            expect(screen.getByTestId("map-wrapper")).toBeTruthy()
            expect(document.body.textContent ?? "").not.toContain(
                "badge database unavailable",
            )
            expect(logged).toHaveBeenCalled()
        } finally {
            logged.mockRestore()
        }
    })
})
