import { describe, it, expect, beforeEach, afterEach } from "bun:test"
import { render, cleanup, screen } from "@testing-library/react"
import { createElement } from "react"
import StoriesEventsSection from "../StoriesEventsSection"

// motion/react's whileInView needs IntersectionObserver, which JSDOM lacks.
if (!(globalThis as { IntersectionObserver?: unknown }).IntersectionObserver) {
    ;(globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
        takeRecords() {
            return []
        }
    }
}

const post = {
    id: "post-1",
    slug: "post-one",
    title: "A story about pour-overs",
    excerpt: "Why the bloom matters",
    cover_image: null,
    published_at: "2026-12-01T00:00:00.000Z",
} as never

const event = {
    id: "event-1",
    title: "Weekend Cupping Session",
    start_date: "2026-12-20T09:00:00.000Z",
    location_name: "Lapu-Lapu, Cebu",
    is_national: false,
} as never

describe("StoriesEventsSection layout", () => {
    beforeEach(() => {
        cleanup()
    })

    afterEach(() => {
        cleanup()
    })

    it("stacks Stories above Events on full-width rows instead of side by side", () => {
        render(
            createElement(StoriesEventsSection, {
                latestPosts: [post],
                upcomingEvents: [event],
            }),
        )

        const storiesHeading = screen.getByText("Latest Stories")
        const eventsHeading = screen.getByText("Upcoming Events")

        // Stories come first in document order; events follow underneath.
        expect(
            storiesHeading.compareDocumentPosition(eventsHeading) & 4,
        ).toBeTruthy()

        // The two blocks are no longer sibling columns of a md:grid-cols-2 grid.
        const storiesBlock = storiesHeading.closest(".flex-col")
        const eventsBlock = eventsHeading.closest(".flex-col")
        expect(storiesBlock).not.toBeNull()
        expect(eventsBlock).not.toBeNull()
        expect(storiesBlock).not.toBe(eventsBlock)

        const layoutWrapper = storiesBlock?.parentElement
        expect(layoutWrapper?.className).not.toContain("md:grid-cols-2")

        // Both blocks stretch across the full width.
        expect(storiesBlock?.className).toContain("w-full")
        expect(eventsBlock?.className).toContain("w-full")
    })
})
