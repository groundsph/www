"use client"

import { usePathname } from "next/navigation"
import Script from "next/script"
import { PASSWORD_RESET_PATH } from "@/utils/password-reset"

/**
 * Rybbit records the query string of every page it sees. It is not loaded on a
 * direct visit to the reset page, and skips that path if already running.
 */
export default function Analytics() {
    if (usePathname() === PASSWORD_RESET_PATH) return null

    return (
        <Script
            src='https://stat.ranio.xyz/api/script.js'
            data-site-id='5'
            data-skip-patterns={JSON.stringify([PASSWORD_RESET_PATH])}
            strategy='afterInteractive'
        />
    )
}
