import { describe, it, expect } from "bun:test"
import { validateFile, sniffImageMime, STORAGE_BUCKETS } from "@/utils/storage"

function pngBytes(): Uint8Array {
    return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
}

function jpegBytes(): Uint8Array {
    return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46])
}

function ftypBytes(majorBrand: string, compatibleBrand = "mif1"): Uint8Array {
    const bytes = new Uint8Array(24)
    bytes[3] = 0x18
    bytes.set([0x66, 0x74, 0x79, 0x70], 4) // ftyp
    bytes.set(
        Array.from(majorBrand, (char) => char.charCodeAt(0)),
        8
    )
    bytes.set(
        Array.from(compatibleBrand, (char) => char.charCodeAt(0)),
        16
    )
    return bytes
}

describe("sniffImageMime", () => {
    it("detects png and jpeg signatures", () => {
        expect(sniffImageMime(pngBytes())).toBe("image/png")
        expect(sniffImageMime(jpegBytes())).toBe("image/jpeg")
    })

    it("detects HEIC and HEIF brands handed over by the iOS photo picker", () => {
        expect(sniffImageMime(ftypBytes("heic", "mif1"))).toBe("image/heic")
        expect(sniffImageMime(ftypBytes("mif1", "mif1"))).toBe("image/heif")
    })

    it("returns null for non-image bytes", () => {
        expect(sniffImageMime(new TextEncoder().encode("<?php echo 1; ?>"))).toBeNull()
    })
})

describe("validateFile content checks", () => {
    it("rejects a text file renamed to .png", async () => {
        const file = new File(["not really a png"], "menu.png", { type: "image/png" })
        const result = await validateFile(file, STORAGE_BUCKETS.CAFES)
        expect(result.valid).toBe(false)
        expect(result.error).toContain("not a recognised image")
    })

    it("accepts a real png for the cafes bucket", async () => {
        const file = new File([pngBytes()], "cafe.png", { type: "image/png" })
        expect((await validateFile(file, STORAGE_BUCKETS.CAFES)).valid).toBe(true)
    })

    it("rejects a jpeg for the png-only badges bucket", async () => {
        const file = new File([jpegBytes()], "stamp.jpg", { type: "image/jpeg" })
        const result = await validateFile(file, STORAGE_BUCKETS.BADGES)
        expect(result.valid).toBe(false)
    })

    it("still rejects an oversize file before reading bytes", async () => {
        const big = new File([new Uint8Array(6 * 1024 * 1024)], "big.png", { type: "image/png" })
        const result = await validateFile(big, STORAGE_BUCKETS.CAFES)
        expect(result.valid).toBe(false)
        expect(result.error).toContain("too large")
    })

    it("does not sniff non-image buckets", async () => {
        const pdf = new File(["%PDF-1.4"], "proof.pdf", { type: "application/pdf" })
        expect((await validateFile(pdf, STORAGE_BUCKETS.OWNERSHIP_PROOFS)).valid).toBe(true)
    })

    it("rejects jpeg bytes named as a png", async () => {
        const file = new File([jpegBytes()], "menu.png", { type: "image/png" })
        const result = await validateFile(file, STORAGE_BUCKETS.CAFES)
        expect(result.valid).toBe(false)
        expect(result.error).toContain("does not match")
    })

    it("accepts a HEIC original from an iOS picker, including an empty MIME type", async () => {
        const heic = new File([ftypBytes("heic", "mif1")], "IMG_0001.HEIC", {
            type: "image/heic",
        })
        expect((await validateFile(heic, STORAGE_BUCKETS.CAFES)).valid).toBe(true)

        const emptyMime = new File([ftypBytes("heic", "mif1")], "IMG_0002.HEIC", {
            type: "",
        })
        expect((await validateFile(emptyMime, STORAGE_BUCKETS.CAFES)).valid).toBe(true)
    })

    it("accepts a HEIF original from an iOS picker", async () => {
        const heif = new File([ftypBytes("mif1", "mif1")], "IMG_0003.heif", {
            type: "image/heif",
        })
        expect((await validateFile(heif, STORAGE_BUCKETS.CAFES)).valid).toBe(true)
    })
})
