/**
 * The API's own copy of the presence judgement (ADR 0004). Pure thresholds
 * over a series of location samples; never touches the database or clock.
 */
export const PRESENCE_RADIUS_METERS = 100
export const MAX_ACCURACY_METERS = 60
export const DWELL_MS = 90_000
export const SAMPLE_AGREEMENT_METERS = 50
export const MAX_SPEED_METERS_PER_SECOND = 1.4
export const MAX_NET_DISPLACEMENT_METERS = 50

export interface PresenceSample {
    lat: number
    lng: number
    accuracy: number
    timestamp: number
}

export interface PresenceSubject {
    cafeId: string
    cafeLat: number
    cafeLng: number
}

export type PresenceBlockedReason =
    | "no-samples"
    | "poor-accuracy"
    | "too-far"
    | "single-sample"
    | "moving"
    | "not-long-enough"

export interface PresenceDecision {
    shouldPrompt: boolean
    reason: PresenceBlockedReason | null
    distance: number | null
    accuracy: number | null
    dwellMs: number
    sampleCount: number
}

function haversineDistance(
    lat1: number,
    lon1: number,
    lat2: number,
    lon2: number,
): number {
    const toRad = (value: number) => (value * Math.PI) / 180
    const earthRadiusKm = 6371
    const dLat = toRad(lat2 - lat1)
    const dLon = toRad(lon2 - lon1)
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRad(lat1)) *
            Math.cos(toRad(lat2)) *
            Math.sin(dLon / 2) *
            Math.sin(dLon / 2)
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
    return earthRadiusKm * c
}

function blocked(
    reason: PresenceBlockedReason,
    context: Partial<PresenceDecision>,
): PresenceDecision {
    return {
        shouldPrompt: false,
        reason,
        distance: context.distance ?? null,
        accuracy: context.accuracy ?? null,
        dwellMs: context.dwellMs ?? 0,
        sampleCount: context.sampleCount ?? 0,
    }
}

export function currentSession(
    samples: readonly PresenceSample[],
    subject: PresenceSubject,
): PresenceSample[] {
    const session: PresenceSample[] = []

    for (const sample of samples) {
        const distance =
            haversineDistance(
                sample.lat,
                sample.lng,
                subject.cafeLat,
                subject.cafeLng,
            ) * 1000

        if (distance > PRESENCE_RADIUS_METERS) {
            session.length = 0
            continue
        }

        if (sample.accuracy > MAX_ACCURACY_METERS) {
            continue
        }

        session.push(sample)
    }

    return session
}

export function evaluatePresence(
    samples: readonly PresenceSample[],
    subject: PresenceSubject,
    options: {
        source: "gps" | "ip" | "cache" | null
        isEstimate: boolean
        visible: boolean
        autoOpenedThisLoad: boolean
        now: number
    },
): PresenceDecision {
    const { source, isEstimate, visible } = options

    if (source !== "gps" || isEstimate) {
        return blocked("no-samples", {})
    }

    if (!visible) {
        return blocked("not-long-enough", {})
    }

    if (samples.length === 0) {
        return blocked("no-samples", {})
    }

    const latest = samples[samples.length - 1]!
    const latestDistance =
        haversineDistance(
            latest.lat,
            latest.lng,
            subject.cafeLat,
            subject.cafeLng,
        ) * 1000

    if (latest.accuracy > MAX_ACCURACY_METERS) {
        return blocked("poor-accuracy", {
            distance: latestDistance,
            accuracy: latest.accuracy,
        })
    }

    if (latestDistance > PRESENCE_RADIUS_METERS) {
        return blocked("too-far", {
            distance: latestDistance,
            accuracy: latest.accuracy,
        })
    }

    const session = currentSession(samples, subject)

    if (session.length < 2) {
        return blocked("single-sample", {
            distance: latestDistance,
            accuracy: latest.accuracy,
            sampleCount: session.length,
        })
    }

    const previous = session[session.length - 2]!
    const current = session[session.length - 1]!
    const first = session[0]!
    const spread =
        haversineDistance(
            previous.lat,
            previous.lng,
            current.lat,
            current.lng,
        ) * 1000

    const dwellMs = Math.max(0, current.timestamp - first.timestamp)
    const netDisplacement =
        haversineDistance(first.lat, first.lng, current.lat, current.lng) *
        1000

    if (netDisplacement > MAX_NET_DISPLACEMENT_METERS) {
        return blocked("moving", {
            distance: latestDistance,
            accuracy: latest.accuracy,
            dwellMs,
            sampleCount: session.length,
        })
    }

    if (spread > SAMPLE_AGREEMENT_METERS) {
        return blocked("single-sample", {
            distance: latestDistance,
            accuracy: latest.accuracy,
            dwellMs,
            sampleCount: session.length,
        })
    }

    const elapsedMs = Math.max(0, current.timestamp - previous.timestamp)
    if (elapsedMs > 0) {
        const speed = spread / (elapsedMs / 1000)
        if (speed > MAX_SPEED_METERS_PER_SECOND) {
            return blocked("moving", {
                distance: latestDistance,
                accuracy: latest.accuracy,
                dwellMs,
                sampleCount: session.length,
            })
        }
    }

    if (dwellMs < DWELL_MS) {
        return blocked("not-long-enough", {
            distance: latestDistance,
            accuracy: latest.accuracy,
            dwellMs,
            sampleCount: session.length,
        })
    }

    return {
        shouldPrompt: true,
        reason: null,
        distance: latestDistance,
        accuracy: latest.accuracy,
        dwellMs,
        sampleCount: session.length,
    }
}
