"use client"

import { normalizeSizeOptions } from "@/utils/ai/menu-ocr"
import { useState, useEffect, useRef, useCallback } from "react"
import { createPortal } from "react-dom"
import Image from "next/image"
import { motion, AnimatePresence } from "motion/react"
import { X as XIcon, Camera, ImageUp, Loader2, Check, Clock, Trash2, ScanLine, AlertCircle, ChevronDown, Plus } from "lucide-react"
import imageCompression from "browser-image-compression"
import { saveOcrMenuItems } from "@/app/api/actions/menu-ocr"
import { OCR_PHASE_CONFIG, streamOcrScan, describeEmptyOcrResult, type OcrPhase } from "@/utils/ocr-stream-client"
import { MENU_CATEGORIES } from "@/utils/types/owner"
import {
    MENU_SCAN_ACCEPT_ATTRIBUTE,
    MENU_SCAN_COMPRESSION_MAX_LONG_EDGE_PX,
    MENU_SCAN_COMPRESSION_TARGET_MB,
    MENU_SCAN_LIMITS_COPY,
    MENU_SCAN_MULTI_PAGE_COPY,
    describeMenuScanFileProblem,
    menuScanItemKey,
    partitionMenuScanFiles,
    type MenuScanRejectedFile,
} from "@/utils/validation/menu-scan"
import { cn } from "@/utils/cn"
import type { OcrMenuItem } from "@/utils/ai/menu-ocr"
import { useOcrPhasedTimer } from "@/hooks/useOcrPhasedTimer"
import Link from "next/link"

interface MenuOcrScanModalProps {
    isOpen: boolean
    onClose: () => void
    /** Omit when the cafe does not exist yet (new-cafe submission flow). */
    cafeId?: string
    cafeName?: string
    cafeSlug?: string
    /**
     * "save" writes the scanned items straight to the cafe menu (needs cafeId).
     * "collect" hands them back through onItemsExtracted so the caller can
     * stage them (e.g. inside a not-yet-submitted cafe).
     */
    mode?: "save" | "collect"
    onItemsExtracted?: (items: OcrMenuItem[]) => void
}

type Step = "upload" | "scanning" | "review" | "saving" | "done"

interface EditableItem {
    id: number
    name: string
    category: string
    price: number
    description: string
    isFood: boolean
    isHot: boolean
    isCold: boolean
    isVegan: boolean
    isVegetarian: boolean
    calories: string
    sizeOptions: { label: string; price: number }[]
    isExpanded: boolean
}

const itemVariants = {
    hidden: { opacity: 0, y: 10 },
    visible: (i: number) => ({
        opacity: 1,
        y: 0,
        transition: { delay: i * 0.05, duration: 0.2 },
    }),
    exit: { opacity: 0, x: -20, transition: { duration: 0.15 } },
}

function CustomCheckbox({
    checked,
    onChange,
    label,
}: {
    checked: boolean
    onChange: (checked: boolean) => void
    label: string
}) {
    return (
        <label className="flex items-center gap-2 cursor-pointer p-1.5 rounded-lg hover:bg-text/5 transition-colors">
            <div className={cn(
                "relative w-4 h-4 border-2 rounded flex items-center justify-center transition-all duration-200",
                checked ? "border-primary/30 bg-primary/5" : "border-text/10 bg-text/5"
            )}>
                <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => onChange(e.target.checked)}
                    className="sr-only"
                />
                <svg
                    className={cn("w-2.5 h-2.5 transition-all duration-200", checked ? "opacity-100 scale-100" : "opacity-0 scale-75")}
                    viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"
                >
                    <polyline points="20 6 9 17 4 12" />
                </svg>
            </div>
            <span className={cn("text-xs transition-colors duration-200", checked ? "text-text" : "text-text/60")}>
                {label}
            </span>
        </label>
    )
}

const MAX_STREAM_PREVIEW_ITEMS = 8

function formatStreamedContent(raw: string, maxItems: number = MAX_STREAM_PREVIEW_ITEMS): string {
    try {
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed)) {
            const items = parsed
                .slice(0, maxItems)
                .map((item: { name?: string }, i: number) => `${i + 1}. ${item.name ?? "..."}`)
                .join("\n")
            if (parsed.length > maxItems) {
                return items + `\n... and ${parsed.length - maxItems} more`
            }
            return items
        }
    } catch {
        // Not complete JSON yet
    }
    const nameMatches = raw.match(/"name"\s*:\s*"([^"]+)"/g)
    if (nameMatches && nameMatches.length > 0) {
        const items = nameMatches
            .slice(0, maxItems)
            .map((m, i) => {
                const val = m.match(/"name"\s*:\s*"([^"]+)"/)
                return `${i + 1}. ${val?.[1] ?? "..."}`
            })
            .join("\n")
        if (nameMatches.length > maxItems) {
            return items + `\n... and ${nameMatches.length - maxItems} more`
        }
        return items
    }
    return raw.slice(-200)
}

export default function MenuOcrScanModal({
    isOpen,
    onClose,
    cafeId,
    cafeName,
    cafeSlug,
    mode = "save",
    onItemsExtracted,
}: MenuOcrScanModalProps) {
    const [step, setStep] = useState<Step>("upload")
    const [imagePreview, setImagePreview] = useState<string | null>(null)
    const [extractedItems, setExtractedItems] = useState<EditableItem[]>([])
    const [duplicates, setDuplicates] = useState<string[]>([])
    const [error, setError] = useState<string | null>(null)
    const [savedCount, setSavedCount] = useState(0)
    // A queued scan is not a saved one: the success step must say it is under
    // review, in words that cannot be read as "added to the menu".
    const [queuedCount, setQueuedCount] = useState(0)
    const [underReview, setUnderReview] = useState(false)
    const [streamedItemCount, setStreamedItemCount] = useState(0)
    const [statusMessage, setStatusMessage] = useState("Preparing...")
    const [streamedContent, setStreamedContent] = useState("")
    /** Which page of a multi-page scan is in flight, so the visitor can see progress. */
    const [pageProgress, setPageProgress] = useState<{ current: number; total: number } | null>(null)
    /** Files that will not be scanned, each with the reason to show. */
    const [rejectedFiles, setRejectedFiles] = useState<MenuScanRejectedFile[]>([])
    /** Ids must stay unique across pages, so they come from one counter, not a per-page index. */
    const nextItemIdRef = useRef(1)
    const streamedContentRef = useRef("")
    const fileInputRef = useRef<HTMLInputElement>(null)
    const shouldResetRef = useRef(false)
    const abortControllerRef = useRef<AbortController | null>(null)
    /** The object URL currently behind `imagePreview`, so it can be released. */
    const previewUrlRef = useRef<string | null>(null)

    const {
        phase: ocrPhase,
        overallProgress,
        isPhaseTimedOut,
        setPhase: setOcrPhase,
        resetPhaseTimer,
        start: startTimer,
        stop: stopTimer,
    } = useOcrPhasedTimer()

    /**
     * Drops the blob behind the current preview, if there is one. Safe to call
     * repeatedly: the ref is cleared, so a URL is never released twice.
     */
    const releasePreview = useCallback(() => {
        if (previewUrlRef.current) {
            URL.revokeObjectURL(previewUrlRef.current)
            previewUrlRef.current = null
        }
    }, [])

    /**
     * Replaces the preview, releasing whatever was there before. Every path
     * that shows or clears a preview goes through here, which is what stops a
     * retry from leaving the previous scan's blob alive on the device.
     */
    const setPreview = useCallback((url: string | null) => {
        releasePreview()
        previewUrlRef.current = url
        setImagePreview(url)
    }, [releasePreview])

    const resetState = useCallback(() => {
        setPreview(null)
        setStep("upload")
        setExtractedItems([])
        setDuplicates([])
        setError(null)
        setSavedCount(0)
        setQueuedCount(0)
        setUnderReview(false)
        setStreamedItemCount(0)
        setStatusMessage("Preparing...")
        setStreamedContent("")
        setRejectedFiles([])
        setPageProgress(null)
        nextItemIdRef.current = 1
        streamedContentRef.current = ""
    }, [setPreview])

    useEffect(() => {
        if (!isOpen && shouldResetRef.current) {
            resetState()
            shouldResetRef.current = false
        }
        if (isOpen) {
            shouldResetRef.current = true
        }
    }, [isOpen, resetState])

    // A scan can be abandoned by navigating away; the blob must not outlive the
    // component that created it.
    useEffect(() => () => releasePreview(), [releasePreview])

    const handleClose = useCallback(() => {
        resetState()
        onClose()
    }, [resetState, onClose])

    /**
     * Compresses, streams and transcribes one page. Resolves with that page's
     * items, or rejects with a message fit to show a visitor. Every side effect
     * the visitor can see — preview, status, streamed text — happens here, so a
     * multi-page scan can call this once per page and still look like one scan.
     */
    const scanOnePage = useCallback((file: File): Promise<{ deduplicated: OcrMenuItem[]; duplicates: string[] }> => {
        return new Promise((resolve, reject) => {
            void (async () => {
                try {
                    const compressed = await imageCompression(file, {
                        maxSizeMB: MENU_SCAN_COMPRESSION_TARGET_MB,
                        maxWidthOrHeight: MENU_SCAN_COMPRESSION_MAX_LONG_EDGE_PX,
                        useWebWorker: true,
                    })

                    const base64 = await new Promise<string>((res, rej) => {
                        const reader = new FileReader()
                        reader.onload = () => {
                            const result = reader.result as string
                            const base64Data = result.split(",")[1]
                            if (base64Data) {
                                res(base64Data)
                            } else {
                                rej(new Error("Failed to convert to base64"))
                            }
                        }
                        reader.onerror = rej
                        reader.readAsDataURL(compressed)
                    })

                    // Replaces any previous page's preview, which setPreview revokes.
                    setPreview(URL.createObjectURL(compressed))
                    setStreamedContent("")
                    streamedContentRef.current = ""
                    setStreamedItemCount(0)

                    abortControllerRef.current = new AbortController()

                    let outcome: { deduplicated: OcrMenuItem[]; duplicates: string[] } | null = null
                    let failure: string | null = null

                    await streamOcrScan(cafeId, base64, compressed.type, {
                        onStatus: (message) => setStatusMessage(message),
                        onContent: (token) => {
                            streamedContentRef.current += token
                            setStreamedContent(streamedContentRef.current)
                            resetPhaseTimer()
                        },
                        onPhaseChange: (newPhase: OcrPhase) => {
                            setOcrPhase(newPhase)
                            resetPhaseTimer()
                        },
                        onItemCount: (count: number) => setStreamedItemCount(count),
                        onComplete: (data) => {
                            outcome = {
                                deduplicated: data.deduplicated ?? [],
                                duplicates: data.duplicates ?? [],
                            }
                        },
                        onError: (errorMsg) => {
                            failure = errorMsg
                        },
                    }, abortControllerRef.current.signal)

                    abortControllerRef.current = null

                    if (failure) {
                        reject(new Error(failure))
                    } else if (!outcome) {
                        reject(new Error("That page finished without a result."))
                    } else {
                        resolve(outcome)
                    }
                } catch (e) {
                    abortControllerRef.current = null
                    reject(e instanceof Error ? e : new Error("Failed to process image"))
                }
            })()
        })
    }, [cafeId, setPreview, setOcrPhase, resetPhaseTimer])

    const toEditableItems = useCallback((items: OcrMenuItem[]): EditableItem[] => {
        return items.map((item) => {
            const id = nextItemIdRef.current++
            return {
                id,
                name: item.name,
                category: MENU_CATEGORIES.includes(item.category as typeof MENU_CATEGORIES[number])
                    ? item.category
                    : "Other",
                price: typeof item.price === "string" ? parseFloat(item.price) : item.price,
                description: item.description ?? "",
                isFood: item.is_food ?? false,
                isHot: item.is_hot ?? false,
                isCold: item.is_cold ?? false,
                isVegan: item.is_vegan ?? false,
                isVegetarian: item.is_vegetarian ?? false,
                calories: item.calories != null ? String(item.calories) : "",
                sizeOptions: normalizeSizeOptions(item.size_options),
                isExpanded: !!(item.is_food || item.is_hot || item.is_cold || item.is_vegan || item.is_vegetarian || item.description || item.calories),
            }
        })
    }, [])

    /**
     * Scans every chosen page, in order, and merges them into one review list.
     *
     * One page failing does not throw away the pages that worked: the visitor
     * still lands on review with what was read, and is told which pages were
     * skipped and why. Only a selection where nothing at all could be read goes
     * back to the upload step.
     */
    const handleScanPages = useCallback(async (files: File[], refusedBeforeScan: MenuScanRejectedFile[] = []) => {
        setError(null)
        setRejectedFiles([])
        setDuplicates([])
        setExtractedItems([])
        setStep("scanning")
        startTimer()
        setStatusMessage(files.length > 1 ? `Scanning page 1 of ${files.length}...` : "Uploading image...")
        setPageProgress(files.length > 1 ? { current: 1, total: files.length } : null)

        const collected: OcrMenuItem[] = []
        const duplicateNames: string[] = []
        // Files refused before any work happened (wrong format, too large, over
        // the page cap) are reported next to the pages that failed to read.
        const skipped: MenuScanRejectedFile[] = [...refusedBeforeScan]

        for (let i = 0; i < files.length; i++) {
            if (files.length > 1) {
                setPageProgress({ current: i + 1, total: files.length })
                setStatusMessage(`Scanning page ${i + 1} of ${files.length}...`)
            }
            try {
                const page = await scanOnePage(files[i])
                collected.push(...page.deduplicated)
                duplicateNames.push(...page.duplicates)
            } catch (e) {
                skipped.push({
                    name: files[i].name,
                    reason: e instanceof Error ? e.message : "That page could not be scanned.",
                })
            }
        }

        stopTimer()
        setPageProgress(null)

        if (collected.length === 0) {
            setPreview(null)
            // A page can read perfectly and still add nothing, because the route
            // drops lines the Cafe already has. Saying "nothing found" there would
            // send the visitor looking for a scanning problem that is not there.
            const onlyRepeats = duplicateNames.length > 0
            setError(
                skipped.length > 0
                    ? skipped[0].reason
                    : onlyRepeats
                        ? "Those pages only repeat items already on this menu."
                        : "No menu items were found in the pages you chose."
            )
            setRejectedFiles(skipped)
            setStep("upload")
            return
        }

        // A menu can repeat a line on two pages (a price list and an insert),
        // so pages are merged on the item's name and the repeats are reported.
        const seen = new Set<string>()
        const merged: OcrMenuItem[] = []
        const crossPageDuplicates: string[] = []
        for (const item of collected) {
            const key = menuScanItemKey(item.name)
            if (seen.has(key)) {
                crossPageDuplicates.push(item.name)
                continue
            }
            seen.add(key)
            merged.push(item)
        }

        setExtractedItems(toEditableItems(merged))
        setDuplicates([...new Set([...duplicateNames, ...crossPageDuplicates])])
        setRejectedFiles(skipped)

        const emptyMessage = describeEmptyOcrResult(merged.length)
        if (emptyMessage) {
            setError(emptyMessage)
        }
        setTimeout(() => setStep("review"), 300)
    }, [scanOnePage, toEditableItems, startTimer, stopTimer, setPreview])

    /**
     * Both targets feed this one handler, so which way a photo was chosen
     * changes nothing downstream.
     */
    const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const input = e.target
        const files = Array.from(input.files ?? [])

        // Cleared on every outcome. A file input does not fire `change` twice for
        // the same file, so without this an iOS retry with the same photo is a
        // silent no-op. The File objects are already captured, so resetting is safe.
        input.value = ""

        if (files.length === 0) return

        // Before compression: a refused photo never costs the visitor a wait.
        const { accepted, rejected } = partitionMenuScanFiles(files)

        if (accepted.length === 0) {
            setError(rejected[0]?.reason ?? "Those files cannot be scanned.")
            setRejectedFiles(rejected)
            setStep("upload")
            return
        }

        void handleScanPages(accepted, rejected)
    }

    const handleRemoveItem = (id: number) => {
        setExtractedItems((prev) => prev.filter((item) => item.id !== id))
    }

    const handleUpdateItem = (id: number, field: keyof EditableItem, value: string | number | boolean | { label: string; price: number }[]) => {
        setExtractedItems((prev) =>
            prev.map((item) =>
                item.id === id ? { ...item, [field]: value } : item
            )
        )
    }

    const handleToggleExpand = (id: number) => {
        setExtractedItems((prev) =>
            prev.map((item) =>
                item.id === id ? { ...item, isExpanded: !item.isExpanded } : item
            )
        )
    }

    const handleExpandAll = () => {
        setExtractedItems((prev) => prev.map((item) => ({ ...item, isExpanded: true })))
    }

    const handleCollapseAll = () => {
        setExtractedItems((prev) => prev.map((item) => ({ ...item, isExpanded: false })))
    }

    const handleSave = async () => {
        const itemsToSave: OcrMenuItem[] = extractedItems.map((item) => ({
            name: item.name,
            category: item.category,
            price: item.price,
            description: item.description || undefined,
            is_food: item.isFood,
            is_hot: item.isHot,
            is_cold: item.isCold,
            is_vegan: item.isVegan,
            is_vegetarian: item.isVegetarian,
            calories: item.calories ? Number(item.calories) : undefined,
        }))

        if (mode === "collect") {
            onItemsExtracted?.(itemsToSave)
            resetState()
            onClose()
            return
        }

        if (!cafeId) {
            setError("Missing cafe reference")
            return
        }

        setStep("saving")

        const result = await saveOcrMenuItems(cafeId, itemsToSave)

        if (result.success) {
            if (result.underReview) {
                setUnderReview(true)
                setQueuedCount(result.queued ?? extractedItems.length)
                setSavedCount(0)
            } else {
                setUnderReview(false)
                setQueuedCount(0)
                setSavedCount(result.saved ?? extractedItems.length)
            }
            setStep("done")
        } else {
            setError(result.error ?? "Failed to save menu items")
            setStep("review")
        }
    }

    // Portalled to <body>. The affordance that opens this modal lives inside
    // containers that establish a containing block for fixed-position
    // descendants — the menu page's action row sits in a `sticky` header with
    // `backdrop-blur`, and `backdrop-filter` makes an element the containing
    // block for its fixed children. Rendered inline, `inset-4` resolved against
    // that 61px header instead of the viewport: the panel collapsed to a 28px
    // strip, painted under the page, and its buttons received no taps because
    // the page underneath won the hit test. Portalling puts the fixed
    // positioning and the z-index back on the viewport, whatever the call site.
    if (typeof document === "undefined") return null

    return createPortal(
        <AnimatePresence>
            {isOpen && (
                <>
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        onClick={handleClose}
                        className="fixed inset-0 bg-black/40 backdrop-blur-sm z-50"
                    />
                    <motion.div
                        initial={{ opacity: 0, scale: 0.95, y: 20 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.95, y: 20 }}
                        transition={{ type: "spring", damping: 25, stiffness: 300 }}
                        className="fixed inset-4 sm:inset-auto sm:left-1/2 sm:top-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:max-w-2xl sm:w-full bg-background rounded-2xl shadow-2xl z-50 flex flex-col max-h-[90vh] overflow-hidden"
                    >
                        {/* Header */}
                        <div className="flex items-center justify-between p-4 border-b border-text/10">
                            <motion.div
                                initial={{ x: -10, opacity: 0 }}
                                animate={{ x: 0, opacity: 1 }}
                                className="flex items-center gap-2"
                            >
                                <motion.div
                                    animate={{ rotate: step === "scanning" ? 360 : 0 }}
                                    transition={{ duration: 2, repeat: step === "scanning" ? Infinity : 0, ease: "linear" }}
                                >
                                    <ScanLine className="w-5 h-5 text-primary" />
                                </motion.div>
                                <span className="text-xs font-medium tracking-wide uppercase text-text/50">
                                    Scan Menu
                                </span>
                            </motion.div>
                            <div className="flex items-center gap-3">
                                <motion.span
                                    initial={{ x: 10, opacity: 0 }}
                                    animate={{ x: 0, opacity: 1 }}
                                    className="text-sm font-medium text-text hidden sm:block"
                                >
                                    {cafeName}
                                </motion.span>
                                <motion.button
                                    whileHover={{ scale: 1.05 }}
                                    whileTap={{ scale: 0.95 }}
                                    onClick={handleClose}
                                    className="p-2 hover:bg-text/10 rounded-xl transition-colors text-text/40 hover:text-text cursor-pointer"
                                >
                                    <XIcon className="w-5 h-5" />
                                </motion.button>
                            </div>
                        </div>

                        {/* Content */}
                        <div className="flex-1 overflow-y-auto p-4">
                            {step === "upload" && (
                                <motion.div
                                    initial={{ opacity: 0 }}
                                    animate={{ opacity: 1 }}
                                    exit={{ opacity: 0 }}
                                    className="flex flex-col items-center justify-center min-h-[300px]"
                                >
                                    <AnimatePresence mode="wait">
                                        {error && (
                                            <motion.div
                                                initial={{ opacity: 0, y: -10, height: 0 }}
                                                animate={{ opacity: 1, y: 0, height: "auto" }}
                                                exit={{ opacity: 0, y: -10, height: 0 }}
                                                className="mb-4 w-full"
                                            >
                                                <div className="p-3 bg-destructive/10 border border-destructive/20 text-destructive rounded-xl text-sm flex items-center gap-2">
                                                    <motion.div
                                                        animate={{ x: [0, -5, 5, -5, 0] }}
                                                        transition={{ duration: 0.4 }}
                                                    >
                                                        <AlertCircle className="w-4 h-4 shrink-0" />
                                                    </motion.div>
                                                    {error}
                                                </div>
                                            </motion.div>
                                        )}
                                    </AnimatePresence>
                                    <div className="w-full max-w-sm space-y-3">
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                            {/* A capture target asks the camera; a plain one never does. */}
                                            <motion.label
                                                whileHover={{ scale: 1.01 }}
                                                whileTap={{ scale: 0.99 }}
                                                className="flex flex-col items-center justify-center h-40 border-2 border-dashed border-text/20 rounded-2xl cursor-pointer hover:border-primary/50 hover:bg-primary/5 transition-all duration-200 group"
                                            >
                                                <motion.div
                                                    animate={{ y: [0, -5, 0] }}
                                                    transition={{ duration: 2, repeat: Infinity, ease: "easeInOut" }}
                                                    className="mb-3"
                                                >
                                                    <Camera className="w-10 h-10 text-text opacity-30 group-hover:text-primary group-hover:opacity-60 transition-[color,opacity]" />
                                                </motion.div>
                                                <span className="text-text/60 text-sm text-center px-4 group-hover:text-text/80 transition-colors">
                                                    Take photo
                                                </span>
                                                <input
                                                    ref={fileInputRef}
                                                    type="file"
                                                    accept={MENU_SCAN_ACCEPT_ATTRIBUTE}
                                                    capture="environment"
                                                    multiple
                                                    onChange={handleFileInputChange}
                                                    className="hidden"
                                                />
                                            </motion.label>
                                            <motion.label
                                                whileHover={{ scale: 1.01 }}
                                                whileTap={{ scale: 0.99 }}
                                                className="flex flex-col items-center justify-center h-40 border-2 border-dashed border-text/20 rounded-2xl cursor-pointer hover:border-primary/50 hover:bg-primary/5 transition-all duration-200 group"
                                            >
                                                <motion.div
                                                    animate={{ y: [0, -5, 0] }}
                                                    transition={{ duration: 2, repeat: Infinity, ease: "easeInOut" }}
                                                    className="mb-3"
                                                >
                                                    <ImageUp className="w-10 h-10 text-text opacity-30 group-hover:text-primary group-hover:opacity-60 transition-[color,opacity]" />
                                                </motion.div>
                                                <span className="text-text/60 text-sm text-center px-4 group-hover:text-text/80 transition-colors">
                                                    Upload from device
                                                </span>
                                                <input
                                                    type="file"
                                                    accept={MENU_SCAN_ACCEPT_ATTRIBUTE}
                                                    multiple
                                                    onChange={handleFileInputChange}
                                                    className="hidden"
                                                />
                                            </motion.label>
                                        </div>
                                        <p className="text-center text-text/40 text-xs">
                                            {MENU_SCAN_LIMITS_COPY}
                                            <span className="mx-1 text-text/20">·</span>
                                            {MENU_SCAN_MULTI_PAGE_COPY}
                                        </p>
                                    </div>
                                </motion.div>
                            )}

                            {step === "scanning" && (
                                <motion.div
                                    initial={{ opacity: 0 }}
                                    animate={{ opacity: 1 }}
                                    exit={{ opacity: 0 }}
                                    className="flex flex-col items-center justify-center min-h-[300px] gap-6"
                                >
                                    <AnimatePresence mode="wait">
                                        {imagePreview && (
                                            <motion.div
                                                initial={{ opacity: 0, scale: 0.9 }}
                                                animate={{ opacity: 1, scale: 1 }}
                                                className="relative w-full max-w-sm aspect-[4/3] rounded-2xl overflow-hidden shadow-lg"
                                            >
                                                <Image
                                                    src={imagePreview}
                                                    alt="Menu preview"
                                                    fill
                                                    className="object-cover"
                                                    unoptimized
                                                />
                                                <motion.div
                                                    className="absolute inset-0 bg-primary/10"
                                                    animate={{ opacity: [0.1, 0.2, 0.1] }}
                                                    transition={{ duration: 1.5, repeat: Infinity }}
                                                />
                                            </motion.div>
                                        )}
                                    </AnimatePresence>

                                    <div className="w-full max-w-sm space-y-3">
                                        <div className="flex items-center justify-center gap-3">
                                            <motion.div
                                                animate={{ rotate: 360 }}
                                                transition={{ duration: 1.5, repeat: Infinity, ease: "linear" }}
                                            >
                                                <Loader2 className="w-5 h-5 text-primary" />
                                            </motion.div>
                                            <AnimatePresence mode="wait">
                                                <motion.span
                                                    key={statusMessage}
                                                    initial={{ opacity: 0, y: 8 }}
                                                    animate={{ opacity: 1, y: 0 }}
                                                    exit={{ opacity: 0, y: -8 }}
                                                    transition={{ duration: 0.2 }}
                                                    className="text-text/70 font-medium"
                                                >
                                                    {statusMessage}
                                                </motion.span>
                                            </AnimatePresence>
                                        </div>

                                        {pageProgress && pageProgress.total > 1 && (
                                            <p className="text-center text-xs text-text/40">
                                                Page {pageProgress.current} of {pageProgress.total}
                                            </p>
                                        )}

                                        {streamedContent && (
                                            <motion.div
                                                initial={{ opacity: 0, height: 0 }}
                                                animate={{ opacity: 1, height: "auto" }}
                                                className="max-h-28 overflow-y-auto bg-text/5 rounded-xl p-3 border border-text/10"
                                            >
                                                <p className="text-xs text-text/50 font-mono leading-relaxed whitespace-pre-wrap">
                                                    {formatStreamedContent(streamedContent)}
                                                    <motion.span
                                                        animate={{ opacity: [1, 0] }}
                                                        transition={{ duration: 0.5, repeat: Infinity }}
                                                        className="inline-block w-1.5 h-3.5 bg-primary/60 rounded-sm align-middle ml-0.5"
                                                    />
                                                </p>
                                            </motion.div>
                                        )}

                                        <div className="w-full max-w-sm space-y-2">
                                            <div className="flex items-center justify-between text-xs text-text/50">
                                                <span>{OCR_PHASE_CONFIG[ocrPhase].label}</span>
                                                <motion.span
                                                    animate={{
                                                        color: isPhaseTimedOut
                                                            ? ["#ef4444", "#f97316", "#ef4444"]
                                                            : "#6b7280"
                                                    }}
                                                    transition={{ duration: 1, repeat: isPhaseTimedOut ? Infinity : 0 }}
                                                    className="font-mono font-medium"
                                                >
                                                    {overallProgress}%
                                                </motion.span>
                                            </div>
                                            <div className="h-1.5 bg-text/10 rounded-full overflow-hidden">
                                                <motion.div
                                                    className="h-full rounded-full"
                                                    initial={{ width: "0%" }}
                                                    animate={{
                                                        width: `${overallProgress}%`,
                                                        backgroundColor: isPhaseTimedOut
                                                            ? ["#ef4444", "#f97316", "#ef4444"]
                                                            : OCR_PHASE_CONFIG[ocrPhase].color
                                                    }}
                                                    transition={{
                                                        width: { duration: 0.3 },
                                                        backgroundColor: { duration: 1, repeat: isPhaseTimedOut ? Infinity : 0 }
                                                    }}
                                                />
                                            </div>
                                            {streamedItemCount > 0 && ocrPhase === "streaming" && (
                                                <motion.p
                                                    initial={{ opacity: 0, y: 5 }}
                                                    animate={{ opacity: 1, y: 0 }}
                                                    className="text-xs text-primary/80 text-center font-medium"
                                                >
                                                    {streamedItemCount} item{streamedItemCount !== 1 ? "s" : ""} found...
                                                </motion.p>
                                            )}
                                            {isPhaseTimedOut && (
                                                <motion.div
                                                    initial={{ opacity: 0, height: 0 }}
                                                    animate={{ opacity: 1, height: "auto" }}
                                                    className="flex flex-col items-center gap-2"
                                                >
                                                    <p className="text-xs text-amber-500 text-center">
                                                        Taking longer than expected... if it fails, try a smaller image
                                                    </p>
                                                    <motion.button
                                                        whileHover={{ scale: 1.02 }}
                                                        whileTap={{ scale: 0.98 }}
                                                        type="button"
                                                        onClick={() => {
                                                            resetState()
                                                        }}
                                                        className="text-xs px-3 py-1.5 bg-primary/10 text-primary rounded-lg hover:bg-primary/20 transition-colors cursor-pointer"
                                                    >
                                                        Try again
                                                    </motion.button>
                                                </motion.div>
                                            )}
                                            <motion.button
                                                whileHover={{ scale: 1.02 }}
                                                whileTap={{ scale: 0.98 }}
                                                type="button"
                                                onClick={() => {
                                                    abortControllerRef.current?.abort()
                                                    abortControllerRef.current = null
                                                    stopTimer()
                                                    setPreview(null)
                                                    setStep("upload")
                                                    setError(null)
                                                }}
                                                className="text-xs text-text/40 hover:text-text transition-colors mt-2 cursor-pointer"
                                            >
                                                Cancel scan
                                            </motion.button>
                                        </div>
                                    </div>
                                </motion.div>
                            )}

                            {step === "review" && (
                                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-4">
                                    <AnimatePresence mode="wait">
                                        {error && (
                                            <div className="mb-3 p-3 bg-destructive/10 border border-destructive/20 text-destructive rounded-xl text-sm flex items-start gap-2">
                                                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                                                <span className="min-w-0 break-words">{error}</span>
                                            </div>
                                        )}
                                        {rejectedFiles.length > 0 && (
                                            <motion.div
                                                initial={{ opacity: 0, height: 0 }}
                                                animate={{ opacity: 1, height: "auto" }}
                                                exit={{ opacity: 0, height: 0 }}
                                                className="overflow-hidden"
                                            >
                                                <div className="p-3 bg-amber-50/80 border border-amber-200 rounded-xl">
                                                    <div className="text-sm font-medium text-amber-700 flex items-start gap-2">
                                                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                                                        <span className="min-w-0 break-words">
                                                            {rejectedFiles.length === 1
                                                                ? "1 page was not scanned"
                                                                : `${rejectedFiles.length} pages were not scanned`}
                                                        </span>
                                                    </div>
                                                    <ul className="text-xs text-amber-600/80 mt-1 space-y-0.5">
                                                        {rejectedFiles.slice(0, 3).map((file) => (
                                                            <li key={file.name} className="break-words">
                                                                <span className="font-medium">{file.name}</span> — {file.reason}
                                                            </li>
                                                        ))}
                                                        {rejectedFiles.length > 3 && (
                                                            <li>and {rejectedFiles.length - 3} more</li>
                                                        )}
                                                    </ul>
                                                </div>
                                            </motion.div>
                                        )}
                                        {duplicates.length > 0 && (
                                            <motion.div
                                                initial={{ opacity: 0, height: 0 }}
                                                animate={{ opacity: 1, height: "auto" }}
                                                exit={{ opacity: 0, height: 0 }}
                                                className="overflow-hidden"
                                            >
                                                <div className="p-3 bg-amber-50/80 border border-amber-200 rounded-xl">
                                                    <div className="text-sm font-medium text-amber-700 flex items-center gap-2">
                                                        <motion.div
                                                            animate={{ rotate: [0, -10, 10, -10, 0] }}
                                                            transition={{ duration: 0.4 }}
                                                        >
                                                            <AlertCircle className="w-4 h-4" />
                                                        </motion.div>
                                                        {duplicates.length} duplicate{duplicates.length === 1 ? "" : "s"} skipped
                                                    </div>
                                                    <p className="text-xs text-amber-600/80 mt-1">
                                                        {duplicates.slice(0, 5).join(", ")}
                                                        {duplicates.length > 5 && ` and ${duplicates.length - 5} more`}
                                                    </p>
                                                </div>
                                            </motion.div>
                                        )}
                                    </AnimatePresence>

                                    {extractedItems.length === 0 ? (
                                        <motion.div
                                            initial={{ opacity: 0, scale: 0.9 }}
                                            animate={{ opacity: 1, scale: 1 }}
                                            className="flex flex-col items-center justify-center py-12 gap-3 text-center"
                                        >
                                            <AlertCircle className="w-12 h-12 text-text opacity-30" />
                                            <p className="text-text/60 font-medium">
                                                No new items found
                                            </p>
                                            <p className="text-text/40 text-sm">
                                                Try a different photo with clearer text
                                            </p>
                                            <motion.button
                                                whileHover={{ scale: 1.02 }}
                                                whileTap={{ scale: 0.98 }}
                                                onClick={() => setStep("upload")}
                                                className="mt-2 px-4 py-2 text-sm text-primary hover:bg-primary/10 rounded-lg transition-colors cursor-pointer"
                                            >
                                                Try again
                                            </motion.button>
                                        </motion.div>
                                    ) : (
                                        <>
                                            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                                                <p className="text-sm font-medium text-text/70 min-w-0">
                                                    Review {extractedItems.length} extracted item{extractedItems.length === 1 ? "" : "s"}
                                                </p>
                                                <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
                                                    <button type="button" onClick={handleExpandAll}
                                                        className="text-xs text-text/40 hover:text-text transition-colors cursor-pointer">
                                                        Expand all
                                                    </button>
                                                    <span className="text-text/20">|</span>
                                                    <button type="button" onClick={handleCollapseAll}
                                                        className="text-xs text-text/40 hover:text-text transition-colors cursor-pointer">
                                                        Collapse all
                                                    </button>
                                                </div>
                                                <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }}
                                                    className="text-xs px-2 py-1 bg-primary/10 text-primary rounded-full font-medium whitespace-nowrap shrink-0">
                                                    {extractedItems.length} items
                                                </motion.span>
                                            </div>

                                            <motion.div initial="hidden" animate="visible" className="space-y-2">
                                                {extractedItems.map((item, idx) => (
                                                    <motion.div key={item.id} custom={idx} variants={itemVariants}
                                                        initial="hidden" animate="visible" exit="exit" layout
                                                        className="group border border-text/10 rounded-xl overflow-hidden bg-text/[0.02] hover:bg-text/[0.04] transition-colors"
                                                    >
                                                        {/* Compact Row */}
                                                        <div className="flex flex-wrap items-center gap-2 p-3">
                                                            <div className="w-6 h-6 rounded-full bg-primary/10 flex items-center justify-center text-xs font-medium text-primary shrink-0">
                                                                {idx + 1}
                                                            </div>
                                                            <div className="flex-1 min-w-[200px] grid grid-cols-2 sm:grid-cols-3 gap-2">
                                                                <input type="text" value={item.name}
                                                                    onChange={(e) => handleUpdateItem(item.id, "name", e.target.value)}
                                                                    className="col-span-2 sm:col-span-1 min-w-0 px-3 py-2 bg-background border border-text/10 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition-all"
                                                                    placeholder="Item name" />
                                                                <select value={item.category}
                                                                    onChange={(e) => handleUpdateItem(item.id, "category", e.target.value)}
                                                                    className="px-3 py-2 bg-background border border-text/10 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition-all cursor-pointer">
                                                                    {MENU_CATEGORIES.map((cat) => (
                                                                        <option key={cat} value={cat}>{cat}</option>
                                                                    ))}
                                                                </select>
                                                                <div className="relative">
                                                                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-text/40 text-sm">₱</span>
                                                                    <input type="number" step="0.01" min="0" value={item.price}
                                                                        onChange={(e) => handleUpdateItem(item.id, "price", parseFloat(e.target.value) || 0)}
                                                                        className="w-full pl-7 pr-3 py-2 bg-background border border-text/10 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition-all" />
                                                                </div>
                                                            </div>
                                                            {/* Active flags + row actions stay together so they
                                                                wrap as one unit on narrow screens. */}
                                                            <div className="ml-auto flex items-center gap-1 shrink-0">
                                                                {item.isFood && <span className="text-[10px] px-1.5 py-0.5 bg-amber-100 text-amber-700 rounded-full whitespace-nowrap">Food</span>}
                                                                {item.isHot && <span className="text-[10px] px-1.5 py-0.5 bg-red-100 text-red-700 rounded-full whitespace-nowrap">Hot</span>}
                                                                {item.isCold && <span className="text-[10px] px-1.5 py-0.5 bg-blue-100 text-blue-700 rounded-full whitespace-nowrap">Cold</span>}
                                                                {/* Expand toggle */}
                                                                <motion.button whileHover={{ scale: 1.1 }} whileTap={{ scale: 0.9 }}
                                                                    onClick={() => handleToggleExpand(item.id)}
                                                                    className="p-2 hover:bg-text/10 rounded-lg transition-colors text-text/40 hover:text-text cursor-pointer">
                                                                    <motion.div animate={{ rotate: item.isExpanded ? 180 : 0 }} transition={{ duration: 0.2 }}>
                                                                        <ChevronDown className="w-4 h-4" />
                                                                    </motion.div>
                                                                </motion.button>
                                                                {/* Delete. Hover-revealed on pointer devices, but a
                                                                    touch screen has no hover, so it stays visible below
                                                                    sm or the row could never be removed on a phone. */}
                                                                <motion.button whileHover={{ scale: 1.1 }} whileTap={{ scale: 0.9 }}
                                                                    onClick={() => handleRemoveItem(item.id)}
                                                                    aria-label={`Remove ${item.name || "item"}`}
                                                                    className="p-2 hover:bg-destructive/10 rounded-lg transition-colors text-text/30 hover:text-destructive cursor-pointer sm:opacity-0 sm:group-hover:opacity-100">
                                                                    <Trash2 className="w-4 h-4" />
                                                                </motion.button>
                                                            </div>
                                                        </div>

                                                        {/* Expanded Panel */}
                                                        <AnimatePresence>
                                                            {item.isExpanded && (
                                                                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }}
                                                                    exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }}
                                                                    className="overflow-hidden">
                                                                    <div className="px-3 pb-3 pt-1 border-t border-text/5 space-y-3">
                                                                        {/* Description */}
                                                                        <div>
                                                                            <label className="text-xs font-medium text-text/50 mb-1 block">Description</label>
                                                                            <textarea value={item.description} rows={2}
                                                                                onChange={(e) => handleUpdateItem(item.id, "description", e.target.value)}
                                                                                className="w-full px-3 py-2 bg-background border border-text/10 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition-all resize-none"
                                                                                placeholder="Brief description..." />
                                                                        </div>
                                                                        {/* Type Toggles */}
                                                                        <div>
                                                                            <label className="text-xs font-medium text-text/50 mb-1 block">Item Type</label>
                                                                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1">
                                                                                <CustomCheckbox checked={item.isFood} onChange={(v) => handleUpdateItem(item.id, "isFood", v)} label="Food" />
                                                                                <CustomCheckbox checked={item.isHot} onChange={(v) => handleUpdateItem(item.id, "isHot", v)} label="Hot" />
                                                                                <CustomCheckbox checked={item.isCold} onChange={(v) => handleUpdateItem(item.id, "isCold", v)} label="Cold" />
                                                                                <CustomCheckbox checked={item.isVegan} onChange={(v) => handleUpdateItem(item.id, "isVegan", v)} label="Vegan" />
                                                                                <CustomCheckbox checked={item.isVegetarian} onChange={(v) => handleUpdateItem(item.id, "isVegetarian", v)} label="Vegetarian" />
                                                                            </div>
                                                                        </div>
                                                                        {/* Calories */}
                                                                        <div>
                                                                            <label className="text-xs font-medium text-text/50 mb-1 block">Calories</label>
                                                                            <input type="number" min="0" value={item.calories}
                                                                                onChange={(e) => handleUpdateItem(item.id, "calories", e.target.value)}
                                                                                className="w-32 px-3 py-2 bg-background border border-text/10 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition-all"
                                                                                placeholder="e.g. 250" />
                                                                        </div>
                                                                        {/* Size Options */}
                                                                        <div>
                                                                            <div className="flex items-center justify-between mb-1">
                                                                                <label className="text-xs font-medium text-text/50">Size Options</label>
                                                                                <button type="button"
                                                                                    onClick={() => handleUpdateItem(item.id, "sizeOptions", [...item.sizeOptions, { label: "", price: 0 }])}
                                                                                    className="text-xs flex items-center gap-1 text-primary hover:text-primary/80 transition-colors cursor-pointer">
                                                                                    <Plus className="w-3 h-3" /> Add size
                                                                                </button>
                                                                            </div>
                                                                            {item.sizeOptions.length === 0 && (
                                                                                <p className="text-xs text-text/30 italic">No sizes added</p>
                                                                            )}
                                                                            {item.sizeOptions.map((opt, si) => (
                                                                                <div key={si} className="flex items-center gap-2 mt-1">
                                                                                    <input type="text" value={opt.label} placeholder="Size (e.g., Large)"
                                                                                        onChange={(e) => {
                                                                                            const updated = [...item.sizeOptions]
                                                                                            updated[si] = { ...updated[si], label: e.target.value }
                                                                                            handleUpdateItem(item.id, "sizeOptions", updated)
                                                                                        }}
                                                                                        className="flex-1 px-2 py-1.5 bg-background border border-text/10 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition-all" />
                                                                                    <input type="number" min="0" step="0.01" value={opt.price || ""} placeholder="Price"
                                                                                        onChange={(e) => {
                                                                                            const updated = [...item.sizeOptions]
                                                                                            updated[si] = { ...updated[si], price: parseFloat(e.target.value) || 0 }
                                                                                            handleUpdateItem(item.id, "sizeOptions", updated)
                                                                                        }}
                                                                                        className="w-24 px-2 py-1.5 bg-background border border-text/10 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition-all" />
                                                                                    <button type="button"
                                                                                        onClick={() => handleUpdateItem(item.id, "sizeOptions", item.sizeOptions.filter((_, i) => i !== si))}
                                                                                        className="p-1.5 text-text/30 hover:text-destructive rounded-lg transition-colors cursor-pointer">
                                                                                        <Trash2 className="w-3 h-3" />
                                                                                    </button>
                                                                                </div>
                                                                            ))}
                                                                        </div>
                                                                    </div>
                                                                </motion.div>
                                                            )}
                                                        </AnimatePresence>
                                                    </motion.div>
                                                ))}
                                            </motion.div>
                                        </>
                                    )}
                                </motion.div>
                            )}

                            {step === "saving" && (
                                <motion.div
                                    initial={{ opacity: 0 }}
                                    animate={{ opacity: 1 }}
                                    exit={{ opacity: 0 }}
                                    className="flex flex-col items-center justify-center min-h-[300px] gap-6"
                                >
                                    <motion.div
                                        animate={{ rotate: 360 }}
                                        transition={{ duration: 1.5, repeat: Infinity, ease: "linear" }}
                                    >
                                        <Loader2 className="w-10 h-10 text-primary" />
                                    </motion.div>
                                    <div className="text-center">
                                        <motion.p
                                            animate={{ opacity: [0.5, 1, 0.5] }}
                                            transition={{ duration: 1.5, repeat: Infinity }}
                                            className="text-text/70 font-medium"
                                        >
                                            Saving menu items...
                                        </motion.p>
                                        <p className="text-text/40 text-sm mt-1">
                                            Adding to {cafeName}
                                        </p>
                                    </div>
                                </motion.div>
                            )}

                            {step === "done" && (
                                <motion.div
                                    initial={{ opacity: 0 }}
                                    animate={{ opacity: 1 }}
                                    className="flex flex-col items-center justify-center min-h-[300px] gap-6"
                                >
                                    <motion.div
                                        initial={{ scale: 0 }}
                                        animate={{ scale: 1 }}
                                        transition={{ type: "spring", damping: 12, stiffness: 200, delay: 0.1 }}
                                        className={cn(
                                            "w-20 h-20 rounded-full flex items-center justify-center",
                                            underReview ? "bg-amber-500/10" : "bg-primary/10"
                                        )}
                                    >
                                        <motion.div
                                            initial={{ scale: 0 }}
                                            animate={{ scale: 1 }}
                                            transition={{ type: "spring", damping: 10, stiffness: 300, delay: 0.3 }}
                                        >
                                            {underReview ? (
                                                <Clock className="w-10 h-10 text-amber-600" />
                                            ) : (
                                                <Check className="w-10 h-10 text-primary" />
                                            )}
                                        </motion.div>
                                    </motion.div>

                                    <motion.div
                                        initial={{ opacity: 0, y: 10 }}
                                        animate={{ opacity: 1, y: 0 }}
                                        transition={{ delay: 0.4 }}
                                        className="text-center"
                                    >
                                        <motion.h3
                                            initial={{ opacity: 0 }}
                                            animate={{ opacity: 1 }}
                                            transition={{ delay: 0.5 }}
                                            className="text-xl font-semibold text-text"
                                        >
                                            {underReview ? (
                                                <motion.span
                                                    initial={{ opacity: 0 }}
                                                    animate={{ opacity: 1 }}
                                                    transition={{ delay: 0.6 }}
                                                >
                                                    Scan submitted for review
                                                </motion.span>
                                            ) : (
                                                <>
                                                    <motion.span
                                                        initial={{ opacity: 0 }}
                                                        animate={{ opacity: 1 }}
                                                        transition={{ delay: 0.6 }}
                                                    >
                                                        {savedCount} item
                                                    </motion.span>
                                                    {savedCount !== 1 ? "s" : ""}{" "}
                                                    <motion.span
                                                        initial={{ opacity: 0 }}
                                                        animate={{ opacity: 1 }}
                                                        transition={{ delay: 0.7 }}
                                                    >
                                                        added!
                                                    </motion.span>
                                                </>
                                            )}
                                        </motion.h3>
                                        <motion.p
                                            initial={{ opacity: 0 }}
                                            animate={{ opacity: 1 }}
                                            transition={{ delay: 0.8 }}
                                            className="text-text/50 text-sm mt-2"
                                        >
                                            {underReview
                                                ? `${queuedCount} ${queuedCount === 1 ? "item" : "items"} from this scan are under review. Nothing has been added to ${cafeName ?? "this cafe"}'s menu — an admin will review them before they appear.`
                                                : `${cafeName} menu has been updated`}
                                        </motion.p>
                                    </motion.div>

                                    <motion.div
                                        initial={{ opacity: 0, y: 10 }}
                                        animate={{ opacity: 1, y: 0 }}
                                        transition={{ delay: 0.9 }}
                                        className="flex gap-3"
                                    >
                                        {!underReview && cafeSlug && (
                                            <Link
                                                href={`/cafes/${cafeSlug}/menu`}
                                                onClick={handleClose}
                                                className="px-4 py-2 text-sm font-medium text-primary hover:bg-primary/10 rounded-xl transition-colors"
                                            >
                                                View menu
                                            </Link>
                                        )}
                                        <motion.button
                                            whileHover={{ scale: 1.02 }}
                                            whileTap={{ scale: 0.98 }}
                                            onClick={handleClose}
                                            className="px-4 py-2 text-sm font-medium bg-primary text-white hover:bg-primary/90 rounded-xl transition-colors cursor-pointer"
                                        >
                                            Done
                                        </motion.button>
                                    </motion.div>
                                </motion.div>
                            )}
                        </div>

                        {/* Footer */}
                        <AnimatePresence>
                            {(step === "upload" || step === "review") && (
                                <motion.div
                                    initial={{ opacity: 0, y: 10 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    exit={{ opacity: 0, y: 10 }}
                                    className="p-4 border-t border-text/10 flex gap-3"
                                >
                                    <motion.button
                                        whileHover={{ scale: 1.01 }}
                                        whileTap={{ scale: 0.99 }}
                                        type="button"
                                        onClick={handleClose}
                                        className="flex-1 px-4 py-3 bg-text/10 hover:bg-text/20 text-text rounded-xl font-medium transition-colors cursor-pointer"
                                    >
                                        Cancel
                                    </motion.button>
                                    {step === "review" && (
                                        <motion.button
                                            whileHover={{ scale: 1.01 }}
                                            whileTap={{ scale: 0.97 }}
                                            type="button"
                                            onClick={handleSave}
                                            disabled={extractedItems.length === 0}
                                            className="flex-1 px-4 py-3 bg-primary hover:bg-primary/90 text-white rounded-xl font-medium transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer shadow-lg shadow-primary/20"
                                        >
                                            <Check className="w-4 h-4" />
                                            {mode === "collect" ? "Add" : "Save"} {extractedItems.length > 0 && `(${extractedItems.length})`}
                                        </motion.button>
                                    )}
                                </motion.div>
                            )}
                        </AnimatePresence>
                    </motion.div>
                </>
            )}
        </AnimatePresence>,
        document.body
    )
}
