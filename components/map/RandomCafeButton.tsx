"use client"

import { useState, useMemo, useEffect, useCallback, useRef } from "react"
import { motion, AnimatePresence } from "motion/react"
import {
    Dices,
    X,
    MapPin,
    Star,
    Navigation,
    RefreshCw,
    Loader2,
    CloudSun,
    Coffee,
} from "lucide-react"
import Image from "next/image"
import { CafeWithRatings } from "@/utils/types/extra"
import { getNearbyCafes, pickRandomCafe, formatDistance } from "@/utils/geo"
import { useUserLocation, type PermissionState } from "@/hooks/useUserLocation"
import { useHaptics } from "@/hooks/useHaptics"
import { getCafeThumbnailUrl, getPriceLevel, isOpenNow } from "@/utils/extras"
import { getAllCafes } from "@/app/api/actions/cafe"
import { getCafeMenuItems } from "@/app/api/actions/weather"
import { useWeather } from "@/components/weather/WeatherProvider"
import {
    rollMenuPick,
    type RankableMenuItem,
    type WeatherPick,
} from "@/utils/weather-picks"
import { formatPaymentMethods } from "@/utils/payment-methods"
import { getCafeAmenities } from "@/utils/cafe-amenities"

export interface RandomCafeLocationState {
    location: {
        city: string | null
        region: string | null
        lat: number | null
        lng: number | null
    }
    loading: boolean
    error: boolean
    permissionState: PermissionState
    refresh: () => void
}

interface RandomCafeButtonProps {
    cafes?: CafeWithRatings[]
    variant?: "default" | "hero"
    locationState?: RandomCafeLocationState
}

type CafeWithDistance = CafeWithRatings & { distance: number }

/**
 * Small deterministic PRNG (mulberry32). Keying the roll on a counter instead of
 * `Math.random` keeps the recommendation stable across re-renders — a render
 * must not silently re-roll the pick — while every new roll still lands on a
 * fresh draw.
 */
function seededRandom(seed: number): () => number {
    let state = seed >>> 0
    return () => {
        state = (state + 0x6d2b79f5) >>> 0
        let t = state
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

function RandomCafeButtonContent({
    cafes: propCafes,
    variant = "default",
    locationState,
}: RandomCafeButtonProps & { locationState: RandomCafeLocationState }) {
    const {
        location,
        loading: locationLoading,
        error: locationError,
        permissionState,
        refresh: refreshLocation,
    } = locationState
    const { trigger } = useHaptics()
    const { weather, isLoading: isWeatherLoading, setLocation: setWeatherLocation } =
        useWeather()
    const [isOpen, setIsOpen] = useState(false)
    const [selectedCafe, setSelectedCafe] = useState<CafeWithDistance | null>(
        null
    )
    const [isSpinning, setIsSpinning] = useState(false)
    const [fetchedCafes, setFetchedCafes] = useState<CafeWithRatings[]>([])
    const [isFetchingCafes, setIsFetchingCafes] = useState(false)
    // The rolled cafe's menu. Weather comes from context, so a roll only costs a
    // menu read — and only the first time that cafe is rolled.
    const [menu, setMenu] = useState<{
        cafeId: string
        items: RankableMenuItem[]
    } | null>(null)
    /** Bumped on every roll so a repeat cafe can still land on a different item. */
    const [rollNonce, setRollNonce] = useState(0)
    /** Cafes rolled this session, so re-rolling does not re-read their menu. */
    const menuCache = useRef(new Map<string, RankableMenuItem[]>())

    // Use prop cafes if provided, otherwise use fetched cafes
    const cafes = propCafes ?? fetchedCafes

    // Fetch cafes on-demand when modal opens (if not provided via props)
    const fetchCafesIfNeeded = useCallback(async () => {
        if (propCafes || fetchedCafes.length > 0) return
        setIsFetchingCafes(true)
        try {
            const result = await getAllCafes(1, 100)
            setFetchedCafes(result)
        } catch (error) {
            console.error("Failed to fetch cafes:", error)
        } finally {
            setIsFetchingCafes(false)
        }
    }, [propCafes, fetchedCafes.length])

    // Get nearby cafes with incremental radius search (1km to 5km, min 2 cafes)
    const { nearbyCafes, effectiveRadius } = useMemo(() => {
        if (!location.lat || !location.lng) {
            return { nearbyCafes: [], effectiveRadius: 1 }
        }

        let foundCafes: Array<CafeWithRatings & { distance: number }> = []
        let effective = 1

        for (let r = 1; r <= 5; r++) {
            foundCafes = getNearbyCafes(cafes, location.lat, location.lng, r)
            if (foundCafes.length >= 2) {
                effective = r
                break
            }
            effective = r
        }

        return { nearbyCafes: foundCafes, effectiveRadius: effective }
    }, [cafes, location.lat, location.lng])

    const pickRandom = useCallback(() => {
        if (nearbyCafes.length === 0) return

        setIsSpinning(true)

        // Quick animation delay
        setTimeout(() => {
            const picked = pickRandomCafe(nearbyCafes)
            setSelectedCafe(picked)
            setRollNonce((nonce) => nonce + 1)
            setIsSpinning(false)
        }, 500)
    }, [nearbyCafes])

    // Auto-pick when modal opens and cafes are ready
    useEffect(() => {
        if (isOpen && nearbyCafes.length > 0 && !selectedCafe && !isSpinning) {
            pickRandom()
        }
    }, [isOpen, nearbyCafes.length, selectedCafe, isSpinning, pickRandom])

    // Keep the provider pointed at wherever the visitor is. Repeated calls for the
    // same grid cell are free, so this cannot cause a refetch loop.
    useEffect(() => {
        setWeatherLocation(location.lat, location.lng)
    }, [location.lat, location.lng, setWeatherLocation])

    // Menu for whichever cafe was rolled. Failure is silent: a missing menu must
    // never block or clutter the random flow.
    useEffect(() => {
        if (!selectedCafe) return

        const cafeId = selectedCafe.id
        const cached = menuCache.current.get(cafeId)
        if (cached) {
            setMenu({ cafeId, items: cached })
            return
        }

        let cancelled = false

        getCafeMenuItems(cafeId)
            .then((items) => {
                if (cancelled) return
                menuCache.current.set(cafeId, items)
                setMenu({ cafeId, items })
            })
            .catch(() => {
                if (cancelled) return
                // Record the miss so the hint resolves, instead of spinning
                // forever on a cafe with no menu.
                setMenu({ cafeId, items: [] })
            })

        return () => {
            cancelled = true
        }
    }, [selectedCafe])

    // Derived, not a flag: a superseded request can be cancelled, and a second
    // boolean tracking "loading" would then never be cleared.
    const menuIsCurrent = !!menu && !!selectedCafe && menu.cafeId === selectedCafe.id

    // Roll the recommended item whenever the rolled cafe's menu and the forecast
    // are both in hand, and again on every re-roll. Signature items are preferred
    // over drinks, drinks over food; the weather only weights the odds. Derived
    // rather than stored: while the next cafe's menu loads, this is simply null.
    const pick: WeatherPick<RankableMenuItem> | null = useMemo(() => {
        if (!menuIsCurrent || !menu || !weather) return null
        return rollMenuPick(menu.items, weather.weather, seededRandom(rollNonce))
    }, [menuIsCurrent, menu, weather, rollNonce])

    // Payment chips and amenity chips for the rolled cafe.
    const paymentLabels = selectedCafe
        ? formatPaymentMethods(selectedCafe.payment_methods)
        : []
    const amenityLabels = selectedCafe ? getCafeAmenities(selectedCafe) : []

    const handleClick = () => {
        trigger("medium")
        setIsOpen(true)
        fetchCafesIfNeeded()
        // If no location yet and permission isn't denied, try to get it
        if (!location.lat && !location.lng && permissionState !== "denied") {
            refreshLocation()
        }
    }

    const handleReroll = () => {
        pickRandom()
    }

    const handleClose = () => {
        setIsOpen(false)
        setSelectedCafe(null)
    }

    // Determine button state
    const hasLocation = location.lat != null && location.lng != null
    const hasNearbyCafes = nearbyCafes.length > 0
    const isLoading = locationLoading || isFetchingCafes

    return (
        <>
            {/* Trigger Button */}
            <button
                onClick={handleClick}
                disabled={isLoading}
                className={
                    variant === "hero"
                        ? "px-4 py-1 w-max text-sm md:text-base bg-text text-background italic font-semibold rounded-lg transition-colors hover:bg-text/60 relative group shadow-lg hover:shadow-xl text-nowrap flex flex-row gap-2 items-center cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        : "flex flex-row items-center gap-2 px-3 py-2 rounded-lg border border-text/20 hover:border-secondary hover:bg-secondary/10 transition-all cursor-pointer text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed"
                }
                title='Pick a random cafe nearby'
            >
                {isLoading ? (
                    <Loader2 className='w-4 h-4 animate-spin' />
                ) : (
                    <Dices className='w-4 h-4' />
                )}
                <span className={variant === "hero" ? "" : "hidden sm:inline"}>
                    Surprise Me
                </span>
            </button>

            {/* Modal */}
            <AnimatePresence>
                {isOpen && (
                    <>
                        {/* Backdrop */}
                        <motion.div
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            onClick={handleClose}
                            className='fixed inset-0 bg-black/60 backdrop-blur-sm z-50'
                        />

                        {/* Modal Content */}
                        <motion.div
                            initial={{ opacity: 0, scale: 0.95, y: 20 }}
                            animate={{ opacity: 1, scale: 1, y: 0 }}
                            exit={{ opacity: 0, scale: 0.95, y: 20 }}
                            className='fixed inset-x-4 top-1/2 -translate-y-1/2 md:inset-x-auto md:left-1/2 md:-translate-x-1/2 md:w-full md:max-w-md bg-background rounded-2xl shadow-2xl z-50 overflow-y-auto custom-scrollbar max-h-[92vh]'
                        >
                            {/* Header */}
                            <div className='flex items-center justify-between px-5 py-4 border-b border-text/10'>
                                <div className='flex items-center gap-2 min-w-0'>
                                    <Dices className='w-5 h-5 shrink-0 text-secondary' />
                                    <h3 className='font-semibold text-lg whitespace-nowrap'>
                                        Random Cafe
                                    </h3>
                                    {weather && (
                                        <span className='flex flex-row items-center gap-1 ml-1 px-2 py-0.5 rounded-full bg-secondary/15 text-xs font-medium text-text/70 whitespace-nowrap overflow-hidden text-ellipsis'>
                                            <CloudSun className='w-3 h-3 shrink-0' />
                                            {weather.label}
                                        </span>
                                    )}
                                </div>
                                <button
                                    onClick={handleClose}
                                    aria-label='Close'
                                    className='p-1 rounded-full hover:bg-text/10 transition-colors cursor-pointer shrink-0'
                                >
                                    <X className='w-5 h-5' />
                                </button>
                            </div>

                            {/* Content */}
                            <div className='p-5'>
                                {/* Loading State */}
                                {isLoading && (
                                    <div className='flex flex-col items-center justify-center py-12 text-center'>
                                        <Loader2 className='w-8 h-8 animate-spin text-secondary mb-3' />
                                        <p className='text-text/60'>
                                            {!hasLocation
                                                ? "Getting your location..."
                                                : "Loading cafes..."}
                                        </p>
                                    </div>
                                )}

                                {/* No Location */}
                                {!isLoading && !hasLocation && (
                                    <div className='flex flex-col items-center justify-center py-12 text-center'>
                                        <MapPin className='w-12 h-12 text-text opacity-30 mb-3' />
                                        <p className='font-medium mb-1'>
                                            Location Required
                                        </p>
                                        <p className='text-sm text-text/60 max-w-xs'>
                                            {locationError
                                                ? "Unable to get your location. Please enable location access."
                                                : "Please allow location access to find cafes near you."}
                                        </p>
                                    </div>
                                )}

                                 {/* No Nearby Cafes */}
                                {!isLoading &&
                                    hasLocation &&
                                    cafes.length > 0 &&
                                    !hasNearbyCafes && (
                                        <div className='flex flex-col items-center justify-center py-12 text-center'>
                                            <Navigation className='w-12 h-12 text-text opacity-30 mb-3' />
                                            <p className='font-medium mb-1'>
                                                No Cafes Nearby
                                            </p>
                                            <p className='text-sm text-text/60 max-w-xs'>
                                                We couldn&apos;t find any cafes
                                                within 5km of your location.
                                            </p>
                                        </div>
                                    )}

                                {/* Spinning Animation */}
                                {isSpinning && (
                                    <div className='flex flex-col items-center justify-center py-12'>
                                        <motion.div
                                            animate={{ rotate: 360 }}
                                            transition={{
                                                duration: 0.5,
                                                ease: "easeInOut",
                                            }}
                                        >
                                            <Dices className='w-12 h-12 text-secondary' />
                                        </motion.div>
                                        <p className='text-text/60 mt-3'>
                                            Picking a cafe...
                                        </p>
                                    </div>
                                )}

                                {/* Selected Cafe */}
                                {!isSpinning && selectedCafe && (
                                    <motion.div
                                        initial={{ opacity: 0, y: 10 }}
                                        animate={{ opacity: 1, y: 0 }}
                                        className='space-y-4'
                                    >
                                        {/* Cafe Image */}
                                        <div className='relative aspect-video rounded-xl overflow-hidden'>
                                            <Image
                                                src={getCafeThumbnailUrl(
                                                    selectedCafe.thumbnail
                                                )}
                                                alt={selectedCafe.name}
                                                fill
                                                className='object-cover'
                                            />
                                            <div className='absolute top-3 right-3 bg-background/90 backdrop-blur-sm px-2 py-1 rounded-full text-xs font-medium flex items-center gap-1'>
                                                <Navigation className='w-3 h-3' />
                                                {formatDistance(
                                                    selectedCafe.distance
                                                )}
                                            </div>
                                        </div>

                                        {/* Cafe Info */}
                                        <div>
                                            <h4 className='font-bold text-xl'>
                                                {selectedCafe.name}
                                            </h4>
                                            <p className='text-sm text-text/60 mt-1'>
                                                {selectedCafe.address_display}
                                            </p>

                                            <div className='flex items-center gap-3 mt-3 text-sm'>
                                                {selectedCafe.average_rating && (
                                                    <div className='flex items-center gap-1'>
                                                        <Star className='w-4 h-4 fill-amber-400 text-amber-400' />
                                                        <span className='font-medium'>
                                                            {selectedCafe.average_rating.toFixed(
                                                                1
                                                            )}
                                                        </span>
                                                    </div>
                                                )}
                                                <span className='text-secondary font-medium'>
                                                    {getPriceLevel(
                                                        selectedCafe.price_level
                                                    )}
                                                </span>
                                                {selectedCafe.operating_hours && (
                                                    <span
                                                        className={`text-xs font-medium px-2 py-0.5 rounded-full ${
                                                            isOpenNow(
                                                                selectedCafe.operating_hours
                                                            ).isOpen
                                                                ? "bg-green-100 text-green-700"
                                                                : "bg-text/10 text-text/60"
                                                        }`}
                                                    >
                                                        {isOpenNow(
                                                            selectedCafe.operating_hours
                                                        ).isOpen
                                                            ? "Open"
                                                            : "Closed"}
                                                    </span>
                                                )}
                                            </div>
                                        </div>

                                        {/* Weather-matched pick. This is the
                                            reason the roll feels considered
                                            instead of arbitrary. */}
                                        {pick && (
                                            <div className='flex items-start gap-2.5 rounded-xl border border-secondary/30 bg-secondary/10 px-3 py-2.5'>
                                                <Coffee className='w-4 h-4 mt-0.5 shrink-0 text-secondary' />
                                                <div className='min-w-0'>
                                                    <p className='text-[11px] font-semibold uppercase tracking-wider text-text/50'>
                                                        Today&apos;s pick
                                                    </p>
                                                    <p className='text-sm font-bold text-text truncate'>
                                                        {pick.item.name}
                                                        <span className='ml-1.5 font-medium text-text/50'>
                                                            ₱
                                                            {Math.round(
                                                                pick.item.price
                                                            )}
                                                        </span>
                                                    </p>
                                                    <p className='text-xs text-text/60'>
                                                        {pick.reason}
                                                    </p>
                                                </div>
                                            </div>
                                        )}

                                        {/* Only a first look should show a hint: once
                                            an observation is held, the pick resolves
                                            from context without a spinner. */}
                                        {((selectedCafe && !menuIsCurrent) ||
                                            (isWeatherLoading && !weather)) && (
                                            <div className='flex items-center gap-2 text-xs text-text/40'>
                                                <Loader2 className='w-3 h-3 animate-spin' />
                                                {selectedCafe && !menuIsCurrent
                                                    ? "Reading the menu..."
                                                    : "Checking the weather..."}
                                            </div>
                                        )}

                                        {/* Payment methods */}
                                        {paymentLabels.length > 0 && (
                                            <div>
                                                <p className='text-[11px] font-semibold uppercase tracking-wider text-text/50 mb-1.5'>
                                                    Payment
                                                </p>
                                                <div className='flex flex-wrap gap-1.5'>
                                                    {paymentLabels.map((label) => (
                                                        <span
                                                            key={label}
                                                            className='text-xs font-medium px-2 py-0.5 rounded-full bg-text/5 border border-text/10 text-text/70'
                                                        >
                                                            {label}
                                                        </span>
                                                    ))}
                                                </div>
                                            </div>
                                        )}

                                        {/* Amenities the cafe has */}
                                        {amenityLabels.length > 0 && (
                                            <div>
                                                <p className='text-[11px] font-semibold uppercase tracking-wider text-text/50 mb-1.5'>
                                                    Amenities
                                                </p>
                                                <div className='flex flex-wrap gap-1.5'>
                                                    {amenityLabels.map((label) => (
                                                        <span
                                                            key={label}
                                                            className='text-xs font-medium px-2 py-0.5 rounded-full bg-text/5 border border-text/10 text-text/70'
                                                        >
                                                            {label}
                                                        </span>
                                                    ))}
                                                </div>
                                            </div>
                                        )}

                                        {/* Actions */}
                                        <div className='flex gap-3 pt-2'>
                                            <button
                                                onClick={handleReroll}
                                                disabled={
                                                    nearbyCafes.length <= 1
                                                }
                                                className='flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-text/20 hover:bg-text/5 transition-all font-medium disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer'
                                            >
                                                <RefreshCw className='w-4 h-4' />
                                                Re-roll
                                            </button>
                                            <a
                                                href={`/cafes/${selectedCafe.slug}`}
                                                className='flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-secondary text-background font-medium hover:bg-secondary/90 transition-all'
                                            >
                                                View Cafe
                                            </a>
                                        </div>

                                         <p className='text-xs text-text/40 text-center'>
                                            {nearbyCafes.length} cafe
                                            {nearbyCafes.length !== 1
                                                ? "s"
                                                : ""}{" "}
                                            within {effectiveRadius}km
                                        </p>
                                    </motion.div>
                                )}
                            </div>
                        </motion.div>
                    </>
                )}
            </AnimatePresence>
        </>
    )
}

function HookLocationRandomCafeButton({
    cafes,
    variant = "default",
}: Omit<RandomCafeButtonProps, "locationState">) {
    const { location, loading, error, permissionState, refresh } =
        useUserLocation()
    return (
        <RandomCafeButtonContent
            cafes={cafes}
            variant={variant}
            locationState={{
                location,
                loading,
                error: error !== null,
                permissionState,
                refresh,
            }}
        />
    )
}

export default function RandomCafeButton(props: RandomCafeButtonProps) {
    if (props.locationState) {
        return (
            <RandomCafeButtonContent
                cafes={props.cafes}
                variant={props.variant}
                locationState={props.locationState}
            />
        )
    }
    return (
        <HookLocationRandomCafeButton
            cafes={props.cafes}
            variant={props.variant}
        />
    )
}
