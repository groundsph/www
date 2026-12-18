import { describe, it, expect } from "bun:test"
import { readdirSync, readFileSync } from "fs"
import { join } from "path"
import { BLUR_DATA_URL } from "@/utils/image-placeholder"

/**
 * Safari renders a broken/question-mark placeholder while an image loads when
 * the blur placeholder is not a decodable image. The inline copy of the blur
 * data URL used across the cafe surface was truncated base64 (missing padding,
 * truncated JPEG) — this guard keeps every placeholder a real JPEG and keeps
 * the cafe detail gallery on the blur placeholder while it loads.
 */

function isValidJpegDataUrl(dataUrl: string): boolean {
    const prefix = "data:image/jpeg;base64,"
    if (!dataUrl.startsWith(prefix)) return false
    const payload = dataUrl.slice(prefix.length)
    if (payload.length % 4 !== 0) return false
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) return false
    const bytes = Buffer.from(payload, "base64")
    // JPEG SOI and EOI markers
    return (
        bytes.length > 4 &&
        bytes[0] === 0xff &&
        bytes[1] === 0xd8 &&
        bytes[2] === 0xff &&
        bytes[bytes.length - 2] === 0xff &&
        bytes[bytes.length - 1] === 0xd9
    )
}

function sourceFiles(dir: string, files: string[] = []): string[] {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === "node_modules" || entry.name === "__tests__") continue
        const full = join(dir, entry.name)
        if (entry.isDirectory()) sourceFiles(full, files)
        else if (entry.name.endsWith(".tsx") || entry.name.endsWith(".ts")) files.push(full)
    }
    return files
}

describe("blur placeholder", () => {
    it("exports a valid JPEG data URL", () => {
        expect(isValidJpegDataUrl(BLUR_DATA_URL)).toBe(true)
    })

    it("has no invalid inline JPEG data URLs left in app components", () => {
        const bad: string[] = []
        for (const dir of ["app", "components"]) {
            for (const file of sourceFiles(join(process.cwd(), dir))) {
                const content = readFileSync(file, "utf-8")
                const matches = content.match(/data:image\/jpeg;base64,[A-Za-z0-9+/=]+/g) ?? []
                for (const match of matches) {
                    if (!isValidJpegDataUrl(match)) {
                        bad.push(`${file.replace(`${process.cwd()}/`, "")} — invalid base64 JPEG`)
                    }
                }
            }
        }
        expect(bad).toEqual([])
    })

    it("shows the blur placeholder on every gallery image in cafe details and lightbox", () => {
        for (const relative of [
            "components/cafe/CafeDetails.tsx",
            "components/modal/ImageLightbox.tsx",
        ]) {
            const source = readFileSync(join(process.cwd(), relative), "utf-8")
            const images = source.match(/<Image\s[\s\S]*?\/>/g) ?? []
            expect(images.length).toBeGreaterThan(0)
            for (const block of images) {
                expect(block).toContain("placeholder='blur'")
                expect(block).toContain("blurDataURL={BLUR_DATA_URL}")
            }
        }
    })
})
