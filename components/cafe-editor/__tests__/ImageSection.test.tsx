import { describe, it, expect, mock, beforeEach } from "bun:test"
import { act, fireEvent, render, waitFor } from "@testing-library/react"

const downloadAllImagesSpy = mock(() => Promise.resolve())
const addNotificationSpy = mock()
const enqueueSpy = mock()
const uploadCafeBadgeStampSpy = mock(async () => ({ success: true, url: "https://cdn.grounds.ph/stamp.png" }))
let queueOnReject: ((fileName: string, reason: string) => void) | undefined

mock.module("@/components/layout/NotificationProvider", () => ({
    useNotification: () => ({ addNotification: addNotificationSpy }),
}))
mock.module("@/hooks/useConfirm", () => ({
    useConfirm: () => ({ confirm: () => Promise.resolve(true), dialog: null }),
}))
mock.module("@/utils/hooks/useImageUploadQueue", () => ({
    useImageUploadQueue: (options: {
        onReject?: (fileName: string, reason: string) => void
    }) => {
        queueOnReject = options.onReject
        return {
            items: [],
            isBusy: false,
            enqueue: enqueueSpy,
            retry: mock(),
            dismiss: mock(),
        }
    },
}))
mock.module("@/utils/image-processing", () => ({
    compressBadgeStamp: async (file: File) => file,
}))
mock.module("@/utils/hooks/useCoverImageUpload", () => ({
    useCoverImageUpload: () => ({
        uploading: false,
        cropperOpen: false,
        croppingImage: null,
        handleFileChange: mock(),
        handleCropComplete: mock(),
        closeCropper: mock(),
    }),
}))
mock.module("@/utils/storage/client", () => ({
    uploadCafeBadgeStamp: uploadCafeBadgeStampSpy,
}))
mock.module("@/components/ui/ImageCropper", () => ({
    default: () => null,
}))
mock.module("@/utils/image-download", () => ({
    downloadAllImages: downloadAllImagesSpy,
    downloadImage: mock(() => Promise.resolve()),
}))

import ImageSection from "@/components/cafe-editor/ImageSection"

const THUMBNAIL = "https://cdn.grounds.ph/cafes/cover.jpg"
const GALLERY = [
    "https://cdn.grounds.ph/cafes/one.jpg",
    "https://cdn.grounds.ph/cafes/two.jpg",
]

function renderSection(props: {
    thumbnail: string | null
    gallery: string[]
    cafeName?: string
    badgeStampUrl?: string | null
    onBadgeStampChange?: (url: string | null) => void
}) {
    return render(
        <ImageSection
            thumbnail={props.thumbnail}
            gallery={props.gallery}
            cafeId='cafe1'
            cafeName={props.cafeName ?? "Moni Cafe"}
            badgeStampUrl={props.badgeStampUrl}
            onBadgeStampChange={props.onBadgeStampChange}
            onThumbnailChange={mock()}
            onGalleryChange={mock()}
            onDeleteImage={mock(() => Promise.resolve())}
        />
    )
}

beforeEach(() => {
    addNotificationSpy.mockClear()
    enqueueSpy.mockClear()
    uploadCafeBadgeStampSpy.mockClear()
    queueOnReject = undefined
})

describe("ImageSection — download all images", () => {
    it("lives inside the Images tab next to the gallery upload control", () => {
        const { getByRole } = renderSection({
            thumbnail: THUMBNAIL,
            gallery: GALLERY,
        })

        const button = getByRole("button", { name: /Download all images/i })
        expect(button).toBeTruthy()
        // Secondary action styling, not the old blue primary button.
        expect(button.className).toContain("border-text/10")
        expect(button.className).not.toContain("bg-blue-500")
    })

    it("downloads the cover and every gallery image at 1920px", async () => {
        downloadAllImagesSpy.mockClear()

        const { getByRole } = renderSection({
            thumbnail: THUMBNAIL,
            gallery: GALLERY,
        })

        fireEvent.click(getByRole("button", { name: /Download all images/i }))

        await waitFor(() => expect(downloadAllImagesSpy).toHaveBeenCalledTimes(1))
        const [images] = downloadAllImagesSpy.mock.calls[0] as [
            { url: string; filename: string }[],
        ]

        expect(images).toHaveLength(3)
        expect(images[0].filename).toBe("Moni Cafe-thumbnail.webp")
        expect(images[1].filename).toBe("Moni Cafe-gallery-1.webp")
        expect(images[2].filename).toBe("Moni Cafe-gallery-2.webp")
        for (const image of images) {
            expect(image.url).toContain("width=1920")
        }
    })

    it("is disabled when the cafe has no images", () => {
        const { getByRole } = renderSection({ thumbnail: null, gallery: [] })

        const button = getByRole("button", {
            name: /Download all images/i,
        }) as HTMLButtonElement
        expect(button.disabled).toBe(true)
    })
})

describe("ImageSection — gallery upload on iOS and desktop", () => {
    const galleryInput = (container: HTMLElement) =>
        container.querySelector<HTMLInputElement>('input[type="file"][multiple]')

    it("opens the Photos picker without a narrow accept allowlist", () => {
        const { container } = renderSection({ thumbnail: null, gallery: [] })

        const input = galleryInput(container)
        expect(input).toBeTruthy()
        expect(input?.getAttribute("accept")).toBe("image/*")
        expect(input?.multiple).toBe(true)
    })

    it("shows the queue's rejection reason as an error notification", () => {
        renderSection({ thumbnail: null, gallery: [] })

        act(() => queueOnReject?.("IMG_0001.heic", "IMG_0001.heic is not a supported image"))

        expect(addNotificationSpy).toHaveBeenCalledWith(
            "IMG_0001.heic is not a supported image",
            "error",
        )
    })

    it("disables the gallery input at the gallery cap instead of silently dropping picks", () => {
        const fullGallery = Array.from(
            { length: 12 },
            (_, index) => `https://cdn.grounds.ph/cafes/${index + 1}.jpg`,
        )
        const { container } = renderSection({ thumbnail: THUMBNAIL, gallery: fullGallery })

        expect(galleryInput(container)?.disabled).toBe(true)
    })

    it("accepts a badge-stamp PNG whose MIME type is empty", async () => {
        renderSection({
            thumbnail: null,
            gallery: [],
            badgeStampUrl: null,
            onBadgeStampChange: mock(),
        })

        const stampInput = document.querySelector<HTMLInputElement>(
            'input[type="file"][accept="image/png"]',
        )
        expect(stampInput).toBeTruthy()

        const png = new File(["x"], "stamp.png", { type: "" })
        fireEvent.change(stampInput!, { target: { files: [png] } })

        await waitFor(() => expect(uploadCafeBadgeStampSpy).toHaveBeenCalled())
        expect(addNotificationSpy).not.toHaveBeenCalledWith(
            "Please upload a PNG file only",
            "error",
        )
    })

    it("accepts a multi-megabyte badge PNG because compression runs before upload", async () => {
        renderSection({
            thumbnail: null,
            gallery: [],
            badgeStampUrl: null,
            onBadgeStampChange: mock(),
        })

        const stampInput = document.querySelector<HTMLInputElement>(
            'input[type="file"][accept="image/png"]',
        )
        const png = new File([new Uint8Array(2 * 1024 * 1024)], "stamp.png", {
            type: "image/png",
        })
        fireEvent.change(stampInput!, { target: { files: [png] } })

        await waitFor(() => expect(uploadCafeBadgeStampSpy).toHaveBeenCalled())
        expect(addNotificationSpy).not.toHaveBeenCalledWith(
            "File size must be less than 500KB",
            "error",
        )
    })
})
