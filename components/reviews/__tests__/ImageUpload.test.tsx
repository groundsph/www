import { describe, it, expect, mock, beforeEach, afterEach } from "bun:test"
import { render, fireEvent, cleanup, screen, waitFor } from "@testing-library/react"
import { useState } from "react"
import ImageUpload from "@/components/reviews/ImageUpload"

const realCreateObjectURL = URL.createObjectURL
const realRevokeObjectURL = URL.revokeObjectURL

let createdUrls: string[] = []
let revokeSpy: ReturnType<typeof mock>

beforeEach(() => {
    createdUrls = []
    revokeSpy = mock(() => {})
    URL.createObjectURL = (() =>  {
        const url = `blob:test/${createdUrls.length}`
        createdUrls.push(url)
        return url
    }) as typeof URL.createObjectURL
    URL.revokeObjectURL = revokeSpy as typeof URL.revokeObjectURL
})

afterEach(() => {
    cleanup()
    URL.createObjectURL = realCreateObjectURL
    URL.revokeObjectURL = realRevokeObjectURL
})

function Harness({ onChange }: { onChange?: (files: (string | File)[]) => void }) {
    const [files, setFiles] = useState<(string | File)[]>([])
    return (
        <ImageUpload
            value={files}
            onChange={(next) => {
                setFiles(next)
                onChange?.(next)
            }}
        />
    )
}

function pickFiles(container: HTMLElement, files: File[]) {
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')
    if (!input) throw new Error("file input not found")
    fireEvent.change(input, { target: { files } })
}

describe("ImageUpload — gallery picker", () => {
    it("passes iOS HEIC photos through to the uploader", async () => {
        const onChange = mock(() => {})
        const { container } = render(<Harness onChange={onChange} />)

        pickFiles(container, [
            new File(["x"], "IMG_0001.HEIC", { type: "image/heic" }),
            new File(["x"], "IMG_0002.heic", { type: "" }),
        ])

        await waitFor(() => expect(onChange).toHaveBeenCalled())
        const lastCall = onChange.mock.calls.at(-1) as [(string | File)[]]
        expect(lastCall[0]).toHaveLength(2)
    })

    it("shows a reason when a file is rejected instead of dropping it silently", async () => {
        const onChange = mock(() => {})
        const { container } = render(<Harness onChange={onChange} />)

        pickFiles(container, [new File(["x"], "notes.txt", { type: "text/plain" })])

        const alert = await screen.findByRole("alert")
        expect(alert.textContent).toContain("notes.txt")
        expect(onChange).not.toHaveBeenCalled()
    })

    it("accepts a large original because compression runs before upload", async () => {
        const onChange = mock(() => {})
        const { container } = render(<Harness onChange={onChange} />)

        pickFiles(container, [
            new File([new Uint8Array(25 * 1024 * 1024)], "big.jpg", { type: "image/jpeg" }),
        ])

        await waitFor(() => expect(onChange).toHaveBeenCalled())
        const lastCall = onChange.mock.calls.at(-1) as [(string | File)[]]
        expect(lastCall[0]).toHaveLength(1)
    })

    it("keeps earlier previews alive when another batch is added", async () => {
        const { container } = render(<Harness />)

        pickFiles(container, [
            new File(["x"], "one.jpg", { type: "image/jpeg" }),
            new File(["x"], "two.jpg", { type: "image/jpeg" }),
        ])
        await waitFor(() => expect(createdUrls).toHaveLength(2))

        pickFiles(container, [new File(["x"], "three.jpg", { type: "image/jpeg" })])
        await waitFor(() => expect(container.querySelectorAll("img")).toHaveLength(3))

        const revoked = revokeSpy.mock.calls.map((call) => call[0])
        expect(revoked).not.toContain(createdUrls[0])
        expect(revoked).not.toContain(createdUrls[1])
    })
})
