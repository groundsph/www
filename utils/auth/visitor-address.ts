/**
 * Carries the visitor's address across the website's hop to the API. Cloudflare
 * overwrites CF-Connecting-IP with the website server's address on the way in,
 * so the website names the visitor in a header signed with BETTER_AUTH_SECRET,
 * which both services hold and no browser does.
 */
import { createHmac, timingSafeEqual } from "node:crypto"
import { isIP } from "node:net"

export const VISITOR_ADDRESS_HEADER = "x-grounds-visitor"

const MAX_AGE_MS = 5 * 60 * 1000

function signature(address: string, issuedAt: string): Buffer {
    const secret = process.env.BETTER_AUTH_SECRET
    if (!secret) throw new Error("Set BETTER_AUTH_SECRET: it signs the visitor's address.")
    return createHmac("sha256", secret)
        .update(`${VISITOR_ADDRESS_HEADER}|${address}|${issuedAt}`)
        .digest()
}

/** The visitor's address as the edge in front of this service reported it. */
export function visitorAddress(headers: Headers): string | null {
    for (const name of ["cf-connecting-ip", "x-forwarded-for"]) {
        const value = headers.get(name)?.trim()
        if (value && isIP(value)) return value
    }
    return null
}

export function signVisitorAddress(address: string): string {
    const issuedAt = String(Date.now())
    return `${address}|${issuedAt}|${signature(address, issuedAt).toString("hex")}`
}

export function verifiedVisitorAddress(headers: Headers): string | null {
    const [address, issuedAt, signed] = headers.get(VISITOR_ADDRESS_HEADER)?.split("|") ?? []
    if (!address || !issuedAt || !signed || !isIP(address)) return null
    if (!(Math.abs(Date.now() - Number(issuedAt)) <= MAX_AGE_MS)) return null
    const expected = signature(address, issuedAt)
    const given = Buffer.from(signed, "hex")
    return given.length === expected.length && timingSafeEqual(given, expected) ? address : null
}
