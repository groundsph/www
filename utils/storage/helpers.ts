/**
 * Storage Helper Utilities
 * 
 * Common helper functions for file validation, path generation,
 * and other storage-related utilities.
 */

import { BUCKET_CONFIGS, STORAGE_BUCKETS, type StorageBucket } from "./types"

const IMAGE_BUCKETS: StorageBucket[] = [
    STORAGE_BUCKETS.CAFES,
    STORAGE_BUCKETS.REVIEWS,
    STORAGE_BUCKETS.AVATARS,
    STORAGE_BUCKETS.BLOGS,
    STORAGE_BUCKETS.EVENTS,
    STORAGE_BUCKETS.MENU_PHOTOS,
    STORAGE_BUCKETS.BADGES,
    STORAGE_BUCKETS.COLLECTIONS,
    STORAGE_BUCKETS.CRAWLS,
]

const MIME_BY_EXTENSION: Record<string, string[]> = {
    jpg: ["image/jpeg"],
    jpeg: ["image/jpeg"],
    png: ["image/png"],
    webp: ["image/webp"],
    gif: ["image/gif"],
    avif: ["image/avif"],
    // HEIC and HEIF are the same ISO-BMFF image container family. iOS hands
    // files over from the photo picker with either extension and either MIME.
    heic: ["image/heic", "image/heif"],
    heif: ["image/heic", "image/heif"],
    pdf: ["application/pdf"],
}

const HEIC_BRANDS = new Set([
    "heic",
    "heix",
    "hevc",
    "hevx",
    "heim",
    "heis",
    "hevm",
    "hevs",
])

const HEIF_BRANDS = new Set(["mif1", "msf1"])
const AVIF_BRANDS = new Set(["avif", "avis"])

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
    return signature.every((byte, index) => bytes[index] === byte)
}

function asciiAt(bytes: Uint8Array, offset: number): string {
    return String.fromCharCode(
        bytes[offset] ?? 0,
        bytes[offset + 1] ?? 0,
        bytes[offset + 2] ?? 0,
        bytes[offset + 3] ?? 0
    )
}

function sniffIsoBmffMime(bytes: Uint8Array): string | null {
    if (bytes.length < 12 || asciiAt(bytes, 4) !== "ftyp") return null

    const major = asciiAt(bytes, 8)
    const brands = [major]
    for (let offset = 16; offset + 4 <= bytes.length; offset += 4) {
        brands.push(asciiAt(bytes, offset))
    }

    const hasHeic = brands.some((brand) => HEIC_BRANDS.has(brand))
    const hasAvif = brands.some((brand) => AVIF_BRANDS.has(brand))
    const hasHeif = brands.some((brand) => HEIF_BRANDS.has(brand))

    if (AVIF_BRANDS.has(major) || hasAvif) return "image/avif"
    if (HEIC_BRANDS.has(major) || (hasHeic && hasHeif)) return "image/heic"
    if (HEIF_BRANDS.has(major) || hasHeif) return "image/heif"
    return null
}

/**
 * Detect an image MIME type from its leading bytes.
 * Guards against a non-image file renamed to .png/.jpg and against a file
 * whose declared type disagrees with its content.
 */
export function sniffImageMime(bytes: Uint8Array): string | null {
    if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg"
    if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
        return "image/png"
    }
    if (
        startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
        bytes[8] === 0x57 &&
        bytes[9] === 0x45 &&
        bytes[10] === 0x42 &&
        bytes[11] === 0x50
    ) {
        return "image/webp"
    }
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
        return "image/gif"
    }

    return sniffIsoBmffMime(bytes)
}

/**
 * Detect an accepted image or PDF MIME type from leading bytes.
 */
export function sniffFileMime(bytes: Uint8Array): string | null {
    const image = sniffImageMime(bytes)
    if (image) return image
    if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return "application/pdf"
    return null
}

export function normalizeContentType(value: string | null | undefined): string {
    return (value ?? "").split(";")[0].trim().toLowerCase()
}

export function extensionFromFilename(filename: string): string {
    return filename.split(".").pop()?.toLowerCase() || ""
}

export function mimeMatchesExtension(filename: string, mime: string): boolean {
    const extension = extensionFromFilename(filename)
    const accepted = MIME_BY_EXTENSION[extension]
    return Boolean(accepted?.includes(normalizeContentType(mime)))
}

export interface StoredObjectValidationInput {
    bucket: StorageBucket
    filename: string
    declaredContentType: string
    declaredSize: number
    actualSize: number
    actualContentType?: string | null
    headBytes: Uint8Array
}

export type StoredObjectMismatchField =
    | "size"
    | "content_type"
    | "magic_bytes"
    | "extension"

export type StoredObjectValidationResult =
    | { valid: true; contentType: string }
    | { valid: false; field: StoredObjectMismatchField; error: string }

/**
 * Re-validate an object that is already in storage against what the client
 * declared before it was uploaded. The presigned URL is never a trust
 * boundary: size, stored content type, magic bytes and extension all have to
 * agree with the declaration and the bucket's accepted list.
 */
export function validateStoredObject(
    input: StoredObjectValidationInput
): StoredObjectValidationResult {
    const config = BUCKET_CONFIGS[input.bucket]
    if (!config) {
        return {
            valid: false,
            field: "content_type",
            error: `Unknown bucket: ${input.bucket}`,
        }
    }

    const extension = extensionFromFilename(input.filename)
    if (config.allowedExtensions && config.allowedExtensions.length > 0) {
        if (!config.allowedExtensions.includes(extension)) {
            return {
                valid: false,
                field: "extension",
                error: `Invalid file extension. Allowed: ${config.allowedExtensions.join(", ")}`,
            }
        }
    }

    const declaredContentType = normalizeContentType(input.declaredContentType)
    if (!declaredContentType) {
        return {
            valid: false,
            field: "content_type",
            error: "Declared content type is required",
        }
    }
    if (
        config.allowedMimeTypes &&
        config.allowedMimeTypes.length > 0 &&
        !config.allowedMimeTypes.includes(declaredContentType)
    ) {
        return {
            valid: false,
            field: "content_type",
            error: `Invalid content type: ${declaredContentType}`,
        }
    }

    if (
        !Number.isFinite(input.declaredSize) ||
        !Number.isInteger(input.declaredSize) ||
        input.declaredSize <= 0
    ) {
        return { valid: false, field: "size", error: "Declared size must be a positive integer" }
    }
    if (config.maxFileSize && input.declaredSize > config.maxFileSize) {
        const maxMB = (config.maxFileSize / (1024 * 1024)).toFixed(1)
        return {
            valid: false,
            field: "size",
            error: `File too large (max ${maxMB}MB)`,
        }
    }
    if (input.actualSize !== input.declaredSize) {
        return {
            valid: false,
            field: "size",
            error: `Stored object size ${input.actualSize} does not match declared size ${input.declaredSize}`,
        }
    }

    if (input.actualContentType !== undefined && input.actualContentType !== null) {
        const actualContentType = normalizeContentType(input.actualContentType)
        if (actualContentType !== declaredContentType) {
            return {
                valid: false,
                field: "content_type",
                error: `Stored content type ${actualContentType || "(none)"} does not match declared content type ${declaredContentType}`,
            }
        }
    }

    const sniffed = sniffFileMime(input.headBytes)
    if (!sniffed) {
        return {
            valid: false,
            field: "magic_bytes",
            error: IMAGE_BUCKETS.includes(input.bucket)
                ? "File content is not a recognised image"
                : "File content is not a recognised file type",
        }
    }
    if (
        config.allowedMimeTypes &&
        config.allowedMimeTypes.length > 0 &&
        !config.allowedMimeTypes.includes(sniffed)
    ) {
        return {
            valid: false,
            field: "magic_bytes",
            error: `Content type not allowed: ${sniffed}`,
        }
    }
    if (!mimeMatchesExtension(input.filename, sniffed)) {
        return {
            valid: false,
            field: "extension",
            error: `File content (${sniffed}) does not match extension .${extension}`,
        }
    }
    if (sniffed !== declaredContentType) {
        return {
            valid: false,
            field: "magic_bytes",
            error: `Magic bytes report ${sniffed}, which does not match declared content type ${declaredContentType}`,
        }
    }

    return { valid: true, contentType: sniffed }
}

/**
 * Validate a file against bucket configuration.
 * Async because image buckets are verified by their content, not their name.
 */
export async function validateFile(
    file: File,
    bucket: StorageBucket
): Promise<{ valid: boolean; error?: string; contentType?: string }> {
    const config = BUCKET_CONFIGS[bucket]
    if (!config) {
        return { valid: false, error: `Unknown bucket: ${bucket}` }
    }

    // Check file size
    if (config.maxFileSize && file.size > config.maxFileSize) {
        const maxMB = (config.maxFileSize / (1024 * 1024)).toFixed(1)
        return { valid: false, error: `File too large (max ${maxMB}MB)` }
    }

    // Check file extension
    const ext = extensionFromFilename(file.name)
    if (config.allowedExtensions && config.allowedExtensions.length > 0) {
        if (!config.allowedExtensions.includes(ext)) {
            return {
                valid: false,
                error: `Invalid file type. Allowed: ${config.allowedExtensions.join(", ")}`,
            }
        }
    }

    // Check declared MIME type if present. iOS photo-picker files can arrive
    // with an empty MIME type; their content and extension still decide.
    const declaredType = normalizeContentType(file.type)
    if (
        declaredType &&
        config.allowedMimeTypes &&
        config.allowedMimeTypes.length > 0 &&
        !config.allowedMimeTypes.includes(declaredType)
    ) {
        return {
            valid: false,
            error: `Invalid file type: ${file.type}`,
        }
    }

    const head = new Uint8Array(await file.slice(0, 64).arrayBuffer())
    const sniffed = sniffFileMime(head)
    if (!sniffed) {
        return {
            valid: false,
            error: IMAGE_BUCKETS.includes(bucket)
                ? "File content is not a recognised image"
                : "File content is not a recognised file type",
        }
    }

    if (
        config.allowedMimeTypes &&
        config.allowedMimeTypes.length > 0 &&
        !config.allowedMimeTypes.includes(sniffed)
    ) {
        return { valid: false, error: `Image format not allowed: ${sniffed}` }
    }

    if (declaredType && declaredType !== sniffed) {
        return {
            valid: false,
            error: `Declared content type ${declaredType} does not match file content ${sniffed}`,
        }
    }

    if (!mimeMatchesExtension(file.name, sniffed)) {
        return {
            valid: false,
            error: `File content (${sniffed}) does not match extension .${ext}`,
        }
    }

    return { valid: true, contentType: sniffed }
}

/**
 * Generate a unique file path for uploads
 * 
 * @param userId - User ID to namespace files
 * @param fileName - Original file name
 * @returns Path like "userId/1703913600000-abc123.jpg"
 */
export function generateFilePath(userId: string, fileName: string): string {
    const ext = extensionFromFilename(fileName) || "bin"
    const timestamp = Date.now()
    const random = Math.random().toString(36).substring(2, 8)
    return `${userId}/${timestamp}-${random}.${ext}`
}

/**
 * Generate a unique file path for cafe-scoped uploads (like menu photos)
 */
export function generateCafeFilePath(cafeId: string, fileName: string): string {
    const ext = extensionFromFilename(fileName) || "bin"
    const timestamp = Date.now()
    const random = Math.random().toString(36).substring(2, 8)
    return `${cafeId}/${timestamp}-${random}.${ext}`
}

/**
 * Generate a root-level file path (for badges, etc.)
 */
export function generateRootFilePath(fileName: string): string {
    const ext = extensionFromFilename(fileName) || "bin"
    const timestamp = Date.now()
    const random = Math.random().toString(36).substring(2, 8)
    return `${timestamp}-${random}.${ext}`
}

/**
 * Add a cache-busting query parameter to a URL
 */
export function addCacheBuster(url: string): string {
    const separator = url.includes("?") ? "&" : "?"
    return `${url}${separator}t=${Date.now()}`
}

/**
 * Remove query parameters from a URL
 */
export function stripQueryParams(url: string): string {
    return url.split("?")[0]
}

/**
 * Format file size for display
 */
export function formatFileSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/**
 * Get the file extension from a filename or URL
 */
export function getFileExtension(fileNameOrUrl: string): string {
    const path = fileNameOrUrl.split("?")[0] // Remove query params
    const parts = path.split(".")
    return parts.length > 1 ? parts.pop()?.toLowerCase() || "" : ""
}

/**
 * Check if a URL is a placeholder/default image
 */
export function isPlaceholderUrl(url: string | null | undefined): boolean {
    if (!url) return true
    return url.includes("placeholder") || url.includes("default")
}
