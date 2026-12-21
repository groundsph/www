"use server"

import { revalidatePath } from "next/cache"
import { headers } from "next/headers"
import { getCurrentUser } from "@/lib/auth"

export interface ClaimResult {
    success: boolean
    error?: string
    alreadySupporter?: boolean
    badgeAwarded?: boolean
    isLifetime?: boolean
}

interface ClaimApiResponse {
    success?: boolean
    already_supporter?: boolean
    badge_awarded?: boolean
    is_lifetime?: boolean
    error?: { code?: string; message?: string }
}

function supporterServiceBaseUrl(): string {
    const configured =
        process.env.API_BASE_URL || process.env.NEXT_PUBLIC_API_URL
    if (configured) return configured.replace(/\/+$/, "")
    return process.env.NODE_ENV === "production"
        ? "https://api.grounds.ph"
        : "http://localhost:3001"
}

function claimErrorMessage(
    status: number,
    code: string | undefined,
    message: string | undefined
): string {
    if (code === "unauthenticated" || status === 401) {
        return "You must be signed in to claim supporter status."
    }
    if (code === "forbidden") {
        return message || "You do not have permission to claim supporter status."
    }
    if (
        code === "validation_failed" ||
        code === "not_found" ||
        code === "malformed_request"
    ) {
        return message || "We could not claim your supporter status. Please try again."
    }
    if (status >= 500) {
        return "The supporter service is unavailable. Please try again."
    }
    return message || "Unable to claim supporter status. Please try again."
}

/**
 * Claim supporter status through the deployed API.
 * The API owns payment linking, supporter status recomputation and badge
 * awards; this action only forwards the browser session cookie and email.
 */
export async function claimSupporterStatus(email: string): Promise<ClaimResult> {
    const user = await getCurrentUser()
    if (!user) {
        return {
            success: false,
            error: "You must be signed in to claim supporter status.",
        }
    }

    let cookie: string | null
    try {
        const requestHeaders = await headers()
        cookie = requestHeaders.get("cookie")
    } catch (error) {
        console.error("[Claim Supporter] Failed to read request headers:", error)
        return {
            success: false,
            error: "You must be signed in to claim supporter status.",
        }
    }
    if (!cookie) {
        return {
            success: false,
            error: "You must be signed in to claim supporter status.",
        }
    }

    try {
        const response = await fetch(
            `${supporterServiceBaseUrl()}/v1/me/supporter/claim`,
            {
                method: "POST",
                headers: {
                    "content-type": "application/json",
                    cookie,
                },
                body: JSON.stringify({ email }),
                cache: "no-store",
            }
        )

        let payload: ClaimApiResponse | null = null
        try {
            payload = (await response.json()) as ClaimApiResponse
        } catch {
            payload = null
        }

        if (!response.ok) {
            return {
                success: false,
                error: claimErrorMessage(
                    response.status,
                    payload?.error?.code,
                    payload?.error?.message
                ),
            }
        }

        revalidatePath("/profile/claim-supporter")

        return {
            success: true,
            alreadySupporter: payload?.already_supporter ?? false,
            badgeAwarded: payload?.badge_awarded ?? false,
            isLifetime: payload?.is_lifetime ?? false,
        }
    } catch (error) {
        console.error("[Claim Supporter] API request failed:", error)
        return {
            success: false,
            error: "The supporter service is unavailable. Please try again.",
        }
    }
}
