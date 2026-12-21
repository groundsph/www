import { describe, it, expect, mock, beforeEach, afterEach } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import React from "react"
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react"

const mockClaimSupporterStatus = mock(
    (email: string): Promise<import("@/app/api/actions/claim-supporter").ClaimResult> => {
        void email
        return Promise.resolve({
            success: true,
            alreadySupporter: false,
            badgeAwarded: true,
            isLifetime: false,
        })
    }
)

mock.module("@/app/api/actions/claim-supporter", () => ({
    claimSupporterStatus: mockClaimSupporterStatus,
}))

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

import ClaimSupporterPage, { metadata } from "../page"
import ClaimSupporter from "@/components/profile/ClaimSupporter"

const SUBMIT_BUTTON_CLASSES =
    "w-full flex items-center justify-center gap-2 bg-primary hover:bg-primary/90 disabled:bg-text/20 text-white disabled:text-text/40 font-semibold px-5 py-3 rounded-lg transition-colors"

const HEADER_PARAGRAPH =
    "Already donated on Buy Me a Coffee? Link your donation to receive your badge."

describe("Claim Supporter page rebrand", () => {
    beforeEach(() => {
        mockClaimSupporterStatus.mockClear()
        mockClaimSupporterStatus.mockImplementation(() =>
            Promise.resolve({
                success: true,
                alreadySupporter: false,
                badgeAwarded: true,
                isLifetime: false,
            })
        )
    })

    afterEach(() => {
        cleanup()
    })

    it("sets the Buy Me a Coffee metadata description", () => {
        expect(metadata.description).toBe(
            "Link your Buy Me a Coffee donation to receive your GroundsPH Supporter badge"
        )
    })

    it("renders the rebranded copy, email field, helper text and footer link", () => {
        const { container } = render(<ClaimSupporterPage />)

        expect(container.textContent).toContain(HEADER_PARAGRAPH)
        expect(container.textContent).toContain("Buy Me a Coffee Email Address")
        expect(container.textContent).toContain(
            "Enter the email you used when donating on Buy Me a Coffee"
        )

        const input = container.querySelector("input[type='email']")
        expect(input).not.toBeNull()
        expect(input?.getAttribute("placeholder")).toBe(
            "your-email@example.com"
        )

        const footerLink = screen.getByText("Support GroundsPH on Buy Me a Coffee")
        expect(footerLink.getAttribute("href")).toBe("/donate")
    })

    it("shows the rebranded already-supporter success copy", async () => {
        mockClaimSupporterStatus.mockImplementation(() =>
            Promise.resolve({
                success: true,
                alreadySupporter: true,
                badgeAwarded: false,
                isLifetime: false,
            })
        )

        const { container } = render(<ClaimSupporter />)
        const input = container.querySelector("input[type='email']")!
        fireEvent.change(input, {
            target: { value: "alice@example.com" },
        })
        fireEvent.submit(container.querySelector("form")!)

        expect(
            await screen.findByText(
                "Your profile already shows the GroundsPH Supporter badge."
            )
        ).toBeTruthy()
    })

    it("keeps the new-claim success copy", async () => {
        const { container } = render(<ClaimSupporter />)
        const input = container.querySelector("input[type='email']")!
        fireEvent.change(input, {
            target: { value: "alice@example.com" },
        })
        fireEvent.submit(container.querySelector("form")!)

        expect(
            await screen.findByText(
                "Thank you for your support! Your badge is now visible on your profile."
            )
        ).toBeTruthy()
    })

    it("renders no Ko-fi or retired badge copy and no legacy button colour", () => {
        const { container } = render(<ClaimSupporterPage />)
        const html = container.innerHTML

        expect(html.toLowerCase()).not.toContain("ko-fi")
        expect(container.textContent).not.toContain("Grounds Supporter")
        expect(html).not.toContain("#FF5E5B")
        expect(html.toLowerCase()).not.toContain("#ff5e5b")

        for (const file of [
            "app/profile/claim-supporter/page.tsx",
            "components/profile/ClaimSupporter.tsx",
        ]) {
            const source = readFileSync(
                path.join(process.cwd(), file),
                "utf8"
            )
            expect(source.toLowerCase()).not.toContain("ko-fi")
            expect(source).not.toContain("Grounds Supporter")
            expect(source.toLowerCase()).not.toContain("#ff5e5b")
        }
    })

    it("uses the house-palette primary submit button classes", () => {
        const { container } = render(<ClaimSupporterPage />)
        const button = container.querySelector("button[type='submit']")
        expect(button).not.toBeNull()
        expect(button?.className).toContain(SUBMIT_BUTTON_CLASSES)
        expect(button?.textContent).toContain("Claim My Badge")
    })

    it("submits the entered email through the claim action", async () => {
        const { container } = render(<ClaimSupporterPage />)
        const input = container.querySelector("input[type='email']")!

        fireEvent.change(input, {
            target: { value: "donor@example.com" },
        })
        fireEvent.submit(container.querySelector("form")!)

        await waitFor(() => {
            expect(mockClaimSupporterStatus).toHaveBeenCalledWith(
                "donor@example.com"
            )
        })
    })
})
