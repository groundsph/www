"use client"

import { UploadCloud, X, ChevronLeft, ChevronRight } from "lucide-react"

import { useCallback, useRef, useState, useEffect } from "react"
import { useDropzone, type FileRejection } from "react-dropzone"
import { cn } from "@/utils/cn"
import { Reorder } from "motion/react"
import { getOptimizedImageUrl, getResponsiveSrcSet } from "@/utils/cloudflare-image"

interface ImageUploadProps {
    value: (string | File)[]
    onChange: (files: (string | File)[]) => void
    disabled?: boolean
    maxImages?: number // 0 or undefined = unlimited
    progress?: Record<number, number> // Map of index -> progress (0-100)
}

export default function ImageUpload({
    value = [], // Default to empty array to be safe
    onChange,
    disabled,
    maxImages = 0, // 0 = unlimited
    progress = {},
}: ImageUploadProps) {
    // Preview object URLs live in a ref Map so adding a batch never revokes the
    // previews of files that are still in the list.
    const previewUrlsRef = useRef(new Map<File, string>())

    // Release any preview whose file has left the value list (removal/reorder/submit).
    useEffect(() => {
        const current = new Set(
            value.filter((item): item is File => typeof item !== "string")
        )
        for (const [file, url] of previewUrlsRef.current) {
            if (!current.has(file)) {
                URL.revokeObjectURL(url)
                previewUrlsRef.current.delete(file)
            }
        }
    }, [value])

    // Release every remaining preview on unmount.
    useEffect(() => () => {
        previewUrlsRef.current.forEach((url) => URL.revokeObjectURL(url))
        previewUrlsRef.current.clear()
    }, [])

    const getPreviewUrl = (item: string | File) => {
        if (typeof item === "string") return item
        // Cache per File object; URLs are revoked only when the file leaves value.
        const existing = previewUrlsRef.current.get(item)
        if (existing) return existing
        const url = URL.createObjectURL(item)
        previewUrlsRef.current.set(item, url)
        return url
    }

    const [rejectMessage, setRejectMessage] = useState<string | null>(null)

    const onDrop = useCallback(
        (acceptedFiles: File[]) => {
            setRejectMessage(null)
            if (acceptedFiles.length === 0) return

            // If maxImages is 0 or not set, allow unlimited
            if (maxImages === 0) {
                onChange([...value, ...acceptedFiles])
            } else {
                const remainingSlots = maxImages - value.length
                const filesToAdd = acceptedFiles.slice(0, remainingSlots)
                if (filesToAdd.length > 0) {
                    onChange([...value, ...filesToAdd])
                }
            }
        },
        [onChange, value, maxImages]
    )

    // Dropzone drops rejected files silently otherwise; iOS photos the picker
    // hands over with an unexpected type or size must say why they were skipped.
    const onDropRejected = useCallback((rejections: FileRejection[]) => {
        const names = rejections.map((rejection) => rejection.file.name).join(", ")
        setRejectMessage(`Could not add ${names}: use an image under 20MB`)
    }, [])

    const removeImage = (itemToRemove: string | File) => {
        onChange(value.filter((item) => item !== itemToRemove))
    }

    const moveImage = (index: number, direction: "left" | "right") => {
        if (
            (direction === "left" && index === 0) ||
            (direction === "right" && index === value.length - 1)
        ) {
            return
        }

        const newIndex = direction === "left" ? index - 1 : index + 1
        const newValue = [...value]
        const [movedItem] = newValue.splice(index, 1)
        newValue.splice(newIndex, 0, movedItem)
        onChange(newValue)
    }

    const { getRootProps, getInputProps, isDragActive } = useDropzone({
        onDrop,
        onDropRejected,
        // `image/*` lets iOS hand over HEIC/HEIF untranscoded; the extensions let
        // attr-accept fall back to the file name when the MIME type is empty.
        accept: {
            "image/*": [
                ".jpg",
                ".jpeg",
                ".png",
                ".webp",
                ".avif",
                ".gif",
                ".heic",
                ".heif",
            ],
        },
        maxSize: 20 * 1024 * 1024, // originals are compressed client-side
        disabled: disabled || (maxImages > 0 && value.length >= maxImages),
        multiple: true,
    })

    return (
        <div className='w-full'>
            <Reorder.Group
                axis='x'
                values={value}
                onReorder={onChange}
                className='flex flex-row gap-3 mb-4 overflow-x-auto pb-4 min-h-[100px] scrollbar-thin scrollbar-thumb-text/10 scrollbar-track-transparent'
            >
                {/* Cache-backed preview URLs: one object URL per File, revoked when the file leaves value. */}
                {/* eslint-disable-next-line react-hooks/refs */}
                {value.map((item, idx) => {
                    const previewUrl = getPreviewUrl(item)
                    // Use previewUrl as key for Files (stable per session), item string for URLs
                    const key = typeof item === "string" ? item : previewUrl

                    return (
                        <Reorder.Item
                            key={key}
                            value={item}
                            className='relative h-32 w-auto shrink-0 rounded-lg overflow-hidden border border-text/10 group cursor-grab active:cursor-grabbing bg-gray-50 flex items-center justify-center'
                        >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                                src={getOptimizedImageUrl(previewUrl, { width: 1024 })}
                                srcSet={getResponsiveSrcSet(previewUrl)}
                                alt='Review image'
                                className='h-full w-auto object-contain pointer-events-none max-w-none'
                            />
                            <button
                                type='button'
                                onClick={() => removeImage(item)}
                                className='absolute top-1 right-1 p-1 bg-black/50 text-white rounded-full hover:bg-black/70 transition-colors cursor-pointer z-10'
                                disabled={disabled}
                                title='Remove image'
                            >
                                <X className='w-3 h-3' />
                            </button>

                            {!disabled && (
                                <div className='absolute bottom-1 left-1 right-1 flex justify-between z-10 opacity-0 group-hover:opacity-100 transition-opacity bg-black/40 rounded-full px-1 py-0.5 backdrop-blur-sm'>
                                    <button
                                        type='button'
                                        onClick={(e) => {
                                            e.stopPropagation()
                                            moveImage(idx, "left")
                                        }}
                                        className={cn(
                                            "p-1 text-white hover:text-white/80 transition-colors",
                                            idx === 0 &&
                                                "opacity-20 cursor-not-allowed"
                                        )}
                                        disabled={idx === 0}
                                        title='Move left'
                                    >
                                        <ChevronLeft className='w-3 h-3' />
                                    </button>
                                    <button
                                        type='button'
                                        onClick={(e) => {
                                            e.stopPropagation()
                                            moveImage(idx, "right")
                                        }}
                                        className={cn(
                                            "p-1 text-white hover:text-white/80 transition-colors",
                                            idx === value.length - 1 &&
                                                "opacity-20 cursor-not-allowed"
                                        )}
                                        disabled={idx === value.length - 1}
                                        title='Move right'
                                    >
                                        <ChevronRight className='w-3 h-3' />
                                    </button>
                                </div>
                            )}

                            {/* Progress Overlay */}
                            {progress[idx] !== undefined &&
                                progress[idx] < 100 && (
                                    <div className='absolute inset-0 bg-black/40 flex items-center justify-center pointer-events-none'>
                                        <div className='w-16 h-1 bg-white/30 rounded-full overflow-hidden'>
                                            <div
                                                className='h-full bg-white transition-all duration-300'
                                                style={{
                                                    width: `${progress[idx]}%`,
                                                }}
                                            />
                                        </div>
                                    </div>
                                )}
                        </Reorder.Item>
                    )
                })}
            </Reorder.Group>

            {(maxImages === 0 || value.length < maxImages) && (
                <div
                    {...getRootProps()}
                    className={cn(
                        "border-2 border-dashed rounded-xl p-6 flex flex-col items-center justify-center cursor-pointer transition-colors gap-2 text-center",
                        isDragActive
                            ? "border-primary bg-primary/5"
                            : "border-text/20 hover:border-text/40 hover:bg-text/5",
                        disabled && "opacity-50 cursor-not-allowed"
                    )}
                >
                    <input {...getInputProps()} />
                    <div className='p-3 bg-text/5 rounded-full inline-block'>
                        <UploadCloud className='w-6 h-6 text-text opacity-60' />
                    </div>
                    <div className='flex flex-col gap-0.5'>
                        <p className='text-sm font-semibold text-text/80'>
                            Click to upload images
                        </p>
                        <p className='text-xs text-text/50'>
                            JPG, PNG, WebP, HEIC up to 20MB
                            {maxImages > 0 ? ` (Max ${maxImages})` : ""}
                        </p>
                    </div>
                </div>
            )}

            {rejectMessage && (
                <p role='alert' className='mt-2 text-xs text-red-600'>
                    {rejectMessage}
                </p>
            )}
        </div>
    )
}
