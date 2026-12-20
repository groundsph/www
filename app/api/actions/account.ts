"use server"

import { headers } from "next/headers"

export interface DeleteOwnAccountResult {
    success: boolean
    error?: string
    code?: string
}

function accountServiceBaseUrl(): string {
    const configured =
        process.env.API_BASE_URL || process.env.NEXT_PUBLIC_API_URL
    if (configured) return configured.replace(/\/+$/, "")
    return process.env.NODE_ENV === "production"
        ? "https://api.grounds.ph"
        : "http://localhost:3001"
}

function deletionErrorMessage(code: string | undefined, message: string | undefined): string {
    if (code === "reauthentication_required") {
        return "Re-authentication is required. Enter your current password, or sign out and sign back in within 5 minutes, then try again."
    }
    if (code === "unauthenticated") {
        return "You must be signed in to delete your account."
    }
    return message || "Unable to delete your account. Please try again."
}

/**
 * Delete the signed-in person's account through the API account service.
 * The API owns re-authentication, anonymisation, content cleanup and the
 * 30-day hard-delete schedule.
 */
export async function deleteOwnAccount(input: {
    confirm: string
    password?: string
}): Promise<DeleteOwnAccountResult> {
    const requestHeaders = await headers()
    const cookie = requestHeaders.get("cookie")
    if (!cookie) {
        return {
            success: false,
            error: "You must be signed in to delete your account.",
            code: "unauthenticated",
        }
    }

    try {
        const response = await fetch(`${accountServiceBaseUrl()}/v1/me`, {
            method: "DELETE",
            headers: {
                "content-type": "application/json",
                cookie,
            },
            body: JSON.stringify({
                confirm: input.confirm,
                ...(input.password ? { password: input.password } : {}),
            }),
            cache: "no-store",
        })

        let payload: {
            error?: { code?: string; message?: string }
        } | null = null
        try {
            payload = (await response.json()) as {
                error?: { code?: string; message?: string }
            }
        } catch {
            payload = null
        }

        if (!response.ok) {
            return {
                success: false,
                error: deletionErrorMessage(
                    payload?.error?.code,
                    payload?.error?.message
                ),
                code: payload?.error?.code,
            }
        }

        return { success: true }
    } catch (error) {
        console.error("Account deletion request failed:", error)
        return {
            success: false,
            error: "Could not reach the account service. Please try again.",
            code: "unavailable",
        }
    }
}
