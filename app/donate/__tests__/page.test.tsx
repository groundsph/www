import { describe, it, expect, afterEach, mock } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import React from "react"
import { render, screen, cleanup } from "@testing-library/react"

mock.module("next/link", () => ({
    default: ({
        href,
        children,
        ...props
    }: {
        href: string
        children: React.ReactNode
    }) => (
        <a href={href} {...props}>
            {children}
        </a>
    ),
}))

mock.module("next/image", () => ({
    default: ({
        src,
        alt,
        ...props
    }: {
        src: string | { src: string }
        alt: string
    }) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img
            src={typeof src === "string" ? src : src.src}
            alt={alt}
            {...props}
        />
    ),
}))

import DonatePage from "../page"

const CARD_CLASSES =
    "bg-tertiary border-2 border-primary/30 rounded-xl p-6 relative overflow-hidden"
const CALLOUT_CLASSES =
    "absolute top-3 right-3 flex items-center gap-1.5 bg-primary/90 text-background text-xs font-semibold px-2.5 py-1 rounded-full"
const ICON_TILE_CLASSES =
    "w-12 h-12 rounded-lg bg-primary/10 flex items-center justify-center"
const TIP_BOX_CLASSES =
    "bg-text/5 border border-text/10 rounded-lg p-3 mb-4"
const ACTION_BUTTON_CLASSES =
    "inline-flex items-center gap-2 bg-primary text-white font-semibold px-5 py-2.5 rounded-lg hover:bg-primary/90 transition-colors"
const UNCHANGED_CARD_CLASSES = "bg-text/5 border border-text/10 rounded-xl p-6"

function classesOf(element: Element | null): string[] {
    return Array.from(element?.classList ?? [])
}

describe("Donate page Buy Me a Coffee rebrand", () => {
    afterEach(() => {
        cleanup()
    })

    it("renders the Buy Me a Coffee card surface, callout, tile, copy and action link", () => {
        render(<DonatePage />)
        const heading = screen.getByRole("heading", { name: "Buy Me a Coffee" })
        expect(heading.className).toBe("text-xl font-semibold text-text")

        const card = heading.closest("div.bg-tertiary")
        expect(card).not.toBeNull()
        expect(card?.className).toBe(CARD_CLASSES)

        const callout = screen.getByText("Earn Supporter Badge")
        expect(callout.className).toBe(CALLOUT_CLASSES)
        const award = callout.querySelector("svg.lucide-award")
        expect(award).not.toBeNull()
        expect(award?.classList.contains("w-3.5")).toBe(true)
        expect(award?.classList.contains("h-3.5")).toBe(true)

        const tile = card?.querySelector("div.w-12.h-12")
        expect(tile?.className).toBe(ICON_TILE_CLASSES)
        const tileIcon = tile?.querySelector("svg.lucide-coffee")
        expect(tileIcon).not.toBeNull()
        expect(tileIcon?.classList.contains("w-6")).toBe(true)
        expect(tileIcon?.classList.contains("h-6")).toBe(true)
        expect(tileIcon?.classList.contains("text-primary")).toBe(true)
        expect(tileIcon?.getAttribute("class")).not.toContain("text-primary/")

        expect(screen.getByText("One-time or monthly support").className).toBe(
            "text-text/60 text-sm"
        )

        const description = screen.getByText(/Support on Buy Me a Coffee to become a/)
        expect(description.classList.contains("text-text/70")).toBe(true)
        expect(description.classList.contains("text-sm")).toBe(true)
        expect(description.textContent).toBe(
            "Support on Buy Me a Coffee to become a GroundsPH Supporter! You'll receive a special badge on your profile and help keep the platform running."
        )
        expect(description.querySelector("strong")?.textContent).toBe(
            "GroundsPH Supporter"
        )

        const actionLink = screen.getByRole("link", {
            name: "Support on Buy Me a Coffee",
        })
        expect(actionLink.getAttribute("href")).toBe(
            "https://buymeacoffee.com/adrianbonpin"
        )
        expect(actionLink.getAttribute("target")).toBe("_blank")
        expect(actionLink.getAttribute("rel")).toBe("noopener noreferrer")
        expect(actionLink.className).toBe(ACTION_BUTTON_CLASSES)

        const leadingIcon = actionLink.querySelector("svg.lucide-coffee")
        const trailingIcon = actionLink.querySelector("svg.lucide-external-link")
        expect(leadingIcon?.classList.contains("w-4")).toBe(true)
        expect(leadingIcon?.classList.contains("h-4")).toBe(true)
        expect(trailingIcon?.classList.contains("w-4")).toBe(true)
        expect(trailingIcon?.classList.contains("h-4")).toBe(true)
        expect(actionLink.textContent).toBe("Support on Buy Me a Coffee")
    })

    it("renders the tip box and claim link", () => {
        render(<DonatePage />)
        const tipBox = screen.getByText(/Use the same email as your GroundsPH account/)
        const box = tipBox.closest("div.bg-text\\/5")
        expect(box?.className).toBe(TIP_BOX_CLASSES)
        expect(box?.textContent).toBe(
            "💡 Tip: Use the same email as your GroundsPH account for automatic badge linking. Already donated? Claim your badge here"
        )

        const claimLink = screen.getByRole("link", {
            name: "Claim your badge here",
        })
        expect(claimLink.getAttribute("href")).toBe("/profile/claim-supporter")
        expect(claimLink.className).toBe("text-primary hover:underline")
    })

    it("removes Ko-fi copy, retired badge wording and legacy colours", () => {
        const { container } = render(<DonatePage />)
        const html = container.innerHTML
        expect(html.toLowerCase()).not.toContain("ko-fi")
        expect(html).not.toContain("Grounds Supporter")
        expect(html.toUpperCase()).not.toContain("#FF5E5B")
        expect(html.toUpperCase()).not.toContain("#29ABE0")
        expect(html).not.toContain("from-[")
        expect(html).not.toContain("to-[")

        for (const icon of Array.from(container.querySelectorAll("svg"))) {
            for (const token of classesOf(icon)) {
                if (token.startsWith("text-")) {
                    expect(token).not.toMatch(/\/\d+$/)
                }
            }
        }

        const source = readFileSync(
            path.join(process.cwd(), "app/donate/page.tsx"),
            "utf8"
        )
        expect(source.toLowerCase()).not.toContain("ko-fi")
        expect(source).not.toContain("Grounds Supporter")
        expect(source.toUpperCase()).not.toContain("FF5E5B")
        expect(source.toUpperCase()).not.toContain("29ABE0")
    })

    it("keeps the header, QRPh and GCash cards, why-support grid and thank-you note unchanged", () => {
        const { container } = render(<DonatePage />)

        expect(
            screen.getByRole("heading", { name: "Support GroundsPH" }).className
        ).toBe("text-4xl md:text-5xl font-bold text-text mb-4")
        expect(
            screen.getByText(
                "Help us keep the lights on and the coffee flowing. Your support helps maintain and improve the platform for our community."
            ).className
        ).toBe("text-text/70 text-lg max-w-md mx-auto")

        for (const [name, subtitle, alt] of [
            [
                "QRPh",
                "Scan with any QRPh-enabled banking app",
                "QRPh QR Code",
            ],
            ["GCash", "Send via GCash mobile app", "GCash QR Code"],
        ] as const) {
            const heading = screen.getByRole("heading", { name })
            const card = heading.closest("div.rounded-xl")
            expect(card?.className).toBe(UNCHANGED_CARD_CLASSES)
            expect(screen.getByText(subtitle).className).toBe(
                "text-text/60 text-sm"
            )
            expect(screen.getByAltText(alt)).not.toBeNull()
        }

        expect(
            screen.getByRole("heading", { name: "Why we need your support" })
                .className
        ).toBe("text-2xl font-bold text-text mb-6 text-center")

        for (const title of [
            "Server & Domain",
            "Development",
            "Community Growth",
            "Ad-Free Experience",
        ]) {
            const heading = screen.getByRole("heading", { name: title })
            expect(heading.closest("div.p-4")?.className).toBe(
                "p-4 bg-text/5 rounded-xl border border-text/10"
            )
        }

        const thankYou = screen.getByText(
            "Every cup of coffee you buy us helps keep GroundsPH running. Thank you for your support! ☕"
        )
        expect(thankYou.className).toBe("text-text/50 text-sm italic")

        expect(
            container.querySelectorAll("div.bg-tertiary").length
        ).toBe(1)
    })
})
