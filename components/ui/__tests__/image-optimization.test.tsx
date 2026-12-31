import { describe, it, expect, mock } from "bun:test"
import { render } from "@testing-library/react"
import { readFileSync } from "node:fs"
import { join } from "node:path"

let lastImageProps: Record<string, unknown> = {}

mock.module("next/image", () => ({
    default: (props: Record<string, unknown>) => {
        lastImageProps = props
        return null
    },
}))

import nextConfig from "../../../next.config"
import { UserAvatar } from "../UserAvatar"
import MarkdownRender from "../MarkdownRender"

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8")

describe("image optimization configuration", () => {
    it("enables the optimizer and keeps the configured remote hosts", () => {
        expect(nextConfig.images?.unoptimized).not.toBe(true)
        const hosts = (nextConfig.images?.remotePatterns ?? []).map((p) =>
            typeof p.hostname === "string" ? p.hostname : null
        )
        expect(hosts).toContain("cdn.grounds.ph")
        expect(hosts).toContain("images.unsplash.com")
    })
})

describe("provider avatars stay unoptimized", () => {
    it("renders a Google avatar without going through the image optimizer", () => {
        render(
            <UserAvatar
                src="https://lh3.googleusercontent.com/a/ACg8oc-provider-avatar"
                alt="Google User"
                size={48}
            />
        )
        expect(lastImageProps.src).toBe(
            "https://lh3.googleusercontent.com/a/ACg8oc-provider-avatar"
        )
        expect(lastImageProps.unoptimized).toBe(true)
    })

    it("renders a Discord avatar without going through the image optimizer", () => {
        render(
            <UserAvatar
                src="https://cdn.discordapp.com/avatars/123/abc.png"
                alt="Discord User"
                size={48}
            />
        )
        expect(lastImageProps.unoptimized).toBe(true)
    })
})

describe("uploaded avatars on the CDN stay optimized", () => {
    it("renders a cdn.grounds.ph avatar through the image optimizer", () => {
        const src = "https://cdn.grounds.ph/avatars/user-123.webp"
        render(<UserAvatar src={src} alt="CDN User" size={48} />)
        expect(lastImageProps.src).toBe(src)
        expect(lastImageProps.unoptimized).not.toBe(true)
    })
})

describe("user-pasted image URLs stay off the optimizer", () => {
    it("renders pasted markdown image URLs as plain img elements", () => {
        const { container } = render(
            <MarkdownRender content="![pasted](https://example.com/pasted-photo.jpg)" />
        )
        const img = container.querySelector("img")
        expect(img).toBeTruthy()
        expect(img?.getAttribute("src")).toBe(
            "https://example.com/pasted-photo.jpg"
        )
        expect(container.innerHTML).not.toContain("/_next/image")
    })
})

describe("sponsor logos and local previews stay unoptimized", () => {
    const cases: Array<[string, string]> = [
        ["components/landing/SupportersSection.tsx", "sponsor.logo"],
        ["components/cafe-editor/MenuItemModal.tsx", "displayImageUrl"],
        ["components/suggestions/SuggestEditModal.tsx", "thumbnailPreview"],
        ["components/suggestions/MenuOcrScanModal.tsx", "imagePreview"],
        ["components/manage/SystemManagement.tsx", "badgeImagePreview"],
    ]

    const imageTags = (path: string) =>
        read(path).match(/<Image(?=[\s/>])[\s\S]*?\/>/g) ?? []

    for (const [path, source] of cases) {
        it(`marks the ${source} image in ${path} unoptimized`, () => {
            const tags = imageTags(path).filter((tag) => tag.includes(source))
            expect(tags.length).toBeGreaterThan(0)
            for (const tag of tags) {
                expect(tag).toContain("unoptimized")
            }
        })
    }
})
