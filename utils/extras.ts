import { CafeWithRatings } from "./types/extra";
import { OperatingHours, OperatingHour } from "./types/cafe";
import { Database } from "./types/database.types";
import { MANILA_OFFSET_MS } from "@/utils/date/leaderboard-months";
import { WEEKDAYS } from "@/utils/api-validation";

export function getPriceLevel(priceLevel: Database["public"]["Enums"]["price_level"]) {
    switch (priceLevel) {
        case "budget": return "₱";
        case "mid": return "₱ ₱";
        case "premium": return "₱ ₱ ₱";
        case "luxury": return "₱ ₱ ₱ ₱";
    }
}

export function formatTimeTo12Hour(time24?: string): string {
    if (!time24) return '';

    const parts = time24.split(':');
    if (parts.length !== 2) {
        return ''; // Invalid format
    }

    const [hoursStr, minutesStr] = parts;
    const hours = parseInt(hoursStr, 10);
    const minutes = parseInt(minutesStr, 10);

    if (isNaN(hours) || isNaN(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
        return ''; // Invalid time values
    }

    const period = hours >= 12 ? 'PM' : 'AM';
    const hours12 = hours % 12 === 0 ? 12 : hours % 12;
    return `${hours12}:${minutes.toString().padStart(2, '0')} ${period}`;
}

/**
 * Check if a cafe is currently open based on operating hours
 */
export type OpenStatus = { isOpen: boolean; closesAt?: string; opensAt?: string }

function evaluateOpenStatus(
    operatingHours: OperatingHours | null | undefined,
    currentDay: OperatingHour["day"],
    currentTime: string
): OpenStatus {
    if (!operatingHours || operatingHours.length === 0) {
        return { isOpen: false };
    }

    const days = WEEKDAYS;
    const todayHours = operatingHours.find(h => h.day === currentDay);

    if (!todayHours || todayHours.is_closed) {
        // Find next opening day
        const todayIndex = days.indexOf(currentDay);
        for (let i = 1; i <= 7; i++) {
            const nextDayIndex = (todayIndex + i) % 7;
            const nextDay = days[nextDayIndex];
            const nextHours = operatingHours.find(h => h.day === nextDay && !h.is_closed);
            if (nextHours) {
                if (nextHours.is_24_hours) {
                    return { isOpen: false, opensAt: `${nextDay.charAt(0).toUpperCase() + nextDay.slice(1)} 12:00 AM` };
                }
                return { isOpen: false, opensAt: `${nextDay.charAt(0).toUpperCase() + nextDay.slice(1)} ${formatTimeTo12Hour(nextHours.open)}` };
            }
        }
        return { isOpen: false };
    }

    // If it's a 24-hour day, always open
    if (todayHours.is_24_hours) {
        return { isOpen: true, closesAt: undefined };
    }

    // Handle overnight hours (e.g., 10:00 AM - 1:00 AM where close < open)
    const isOvernightHours = todayHours.close < todayHours.open;

    let isOpen: boolean;
    if (isOvernightHours) {
        // For overnight hours: open if current time is after opening OR before closing
        isOpen = currentTime >= todayHours.open || currentTime < todayHours.close;
    } else {
        // Normal hours: open if current time is between open and close
        isOpen = currentTime >= todayHours.open && currentTime < todayHours.close;
    }

    if (isOpen) {
        return { isOpen: true, closesAt: formatTimeTo12Hour(todayHours.close) };
    } else if (!isOvernightHours && currentTime < todayHours.open) {
        return { isOpen: false, opensAt: formatTimeTo12Hour(todayHours.open) };
    } else if (isOvernightHours && currentTime >= todayHours.close && currentTime < todayHours.open) {
        // For overnight: we're in the closed window between close and next open
        return { isOpen: false, opensAt: formatTimeTo12Hour(todayHours.open) };
    } else {
        // Already closed today, find next opening
        const todayIndex = days.indexOf(currentDay);
        for (let i = 1; i <= 7; i++) {
            const nextDayIndex = (todayIndex + i) % 7;
            const nextDay = days[nextDayIndex];
            const nextHours = operatingHours.find(h => h.day === nextDay && !h.is_closed);
            if (nextHours) {
                return { isOpen: false, opensAt: `${nextDay.charAt(0).toUpperCase() + nextDay.slice(1)} ${formatTimeTo12Hour(nextHours.open)}` };
            }
        }
        return { isOpen: false };
    }
}

export function isOpenNow(operatingHours?: OperatingHours | null): OpenStatus {
    if (!operatingHours || operatingHours.length === 0) {
        return { isOpen: false };
    }

    const now = new Date();
    const currentDay = WEEKDAYS[now.getDay()];
    const currentTime = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;

    return evaluateOpenStatus(operatingHours, currentDay, currentTime);
}

/**
 * Open state evaluated at Asia/Manila wall-clock time (UTC+8, no DST), for
 * server-rendered cards on a UTC host. Pass `now` to test an absolute instant.
 */
export function isOpenNowInManila(
    operatingHours?: OperatingHours | null,
    now: Date = new Date()
): OpenStatus {
    if (!operatingHours || operatingHours.length === 0) {
        return { isOpen: false };
    }

    const manila = new Date(now.getTime() + MANILA_OFFSET_MS);
    const currentDay = WEEKDAYS[manila.getUTCDay()];
    const currentTime = `${manila.getUTCHours().toString().padStart(2, '0')}:${manila.getUTCMinutes().toString().padStart(2, '0')}`;

    return evaluateOpenStatus(operatingHours, currentDay, currentTime);
}

/**
 * Placeholder URL constant for cafes without uploaded thumbnails
 */
export const CAFE_PLACEHOLDER_URL = "https://cdn.grounds.ph/cafes/placeholder.jpg";

/**
 * Resolve cafe thumbnail - returns actual URL or placeholder image URL
 * When thumbnail === "placeholder", returns the actual placeholder image URL
 */
export const PLACEHOLDER_THUMBNAIL = "placeholder"

/**
 * Cafe cover images are stored nullable so an admin or owner can genuinely clear
 * one. Every read that feeds a list, card, feed or AI tool coalesces the null back
 * to the "placeholder" sentinel, which getCafeThumbnailUrl resolves into the
 * branded placeholder image. Writers keep the real null.
 */
export function toStoredThumbnail(thumbnail: string | null | undefined): string {
    return thumbnail ?? PLACEHOLDER_THUMBNAIL
}

export function getCafeThumbnailUrl(thumbnail: string): string {
    if (thumbnail === "placeholder") {
        return CAFE_PLACEHOLDER_URL;
    }
    return thumbnail;
}

/**
 * Generates a dynamic, personalized description for a cafe if one is missing.
 */
export function getCafeDescription(cafe: Partial<CafeWithRatings> | null | undefined): string {
    if (!cafe) return "";

    // If a valid description exists, use it
    if (cafe.description && cafe.description.trim().length > 10) {
        return cafe.description;
    }

    // Build a dynamic description
    const parts = [];

    // Part 1: Intro & Location
    const style = cafe.coffee_style === "artisan" ? "specialty coffee" : "coffee";
    const location = cafe.city_municipality
        ? `located in ${cafe.city_municipality}`
        : "in your area";
    const capitalizedName = cafe.name ? cafe.name.charAt(0).toUpperCase() + cafe.name.slice(1) : "This cafe";
    parts.push(`${capitalizedName.split('-').slice(0, -1).join('-')} is a ${style} spot ${location}.`);

    // Part 2: Vibe & Suitability
    const activities = [];
    if (cafe.is_work_friendly && cafe.has_wifi) activities.push("getting work done");
    if (cafe.is_pet_friendly) activities.push("hanging out with pets");
    if (cafe.has_outdoor_seating) activities.push("enjoying the outdoors");
    if (activities.length === 0) activities.push("relaxing with a good cup");

    parts.push(`It's a great place for ${activities.join(" and ")}.`);

    // Part 3: Amenities
    const amenities = [];
    if (cafe.has_wifi) amenities.push("WiFi");
    if (cafe.has_sockets) amenities.push("power outlets");
    if (cafe.has_parking) amenities.push("parking");

    if (amenities.length > 0) {
        const amenityText = amenities.length > 1
            ? `${amenities.slice(0, -1).join(", ")} and ${amenities.slice(-1)}`
            : amenities[0];
        parts.push(`They offer ${amenityText} for your convenience.`);
    } else {
        parts.push("Visit them to experience their unique atmosphere firsthand.");
    }

    return parts.join(" ");
}
