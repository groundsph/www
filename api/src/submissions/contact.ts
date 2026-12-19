import { failValidation } from "../query/validation"
import type { RateLimitRule } from "../rate-limit"

export const CONTACT_LIMITS = {
    name: 200,
    email: 320,
    subject: 300,
    message: 10_000,
} as const

export const CONTACT_RATE_LIMIT = {
    scope: "contact",
    limit: 5,
    windowMs: 10 * 60_000,
    code: "rate_limited",
} as const satisfies RateLimitRule

export interface ContactMessage {
    name: string
    email: string
    subject: string
    message: string
}

export type ContactSender = (message: ContactMessage) => Promise<void>

export interface ContactOptions {
    send?: ContactSender
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value)
}

function readString(
    record: Record<string, unknown>,
    field: keyof ContactMessage,
    minLength: number,
): string {
    const raw = record[field]
    if (typeof raw !== "string") {
        failValidation(field, `${field} is required.`)
    }
    const trimmed = raw.trim()
    if (trimmed.length < minLength) {
        failValidation(
            field,
            `${field} must be at least ${minLength} characters.`,
        )
    }
    if (trimmed.length > CONTACT_LIMITS[field]) {
        failValidation(
            field,
            `${field} must be at most ${CONTACT_LIMITS[field]} characters.`,
        )
    }
    return trimmed
}

export function parseContactMessage(body: unknown): ContactMessage {
    if (!isRecord(body)) {
        failValidation("body", "A JSON object body is required.")
    }
    const name = readString(body, "name", 2)
    const email = readString(body, "email", 3)
    if (!EMAIL_RE.test(email)) {
        failValidation("email", "Please enter a valid email address.")
    }
    const subject = readString(body, "subject", 3)
    const message = readString(body, "message", 10)
    return { name, email, subject, message }
}

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;")
}

function contactHtml(message: ContactMessage): string {
    return `<!doctype html>
<html>
  <body style="margin:0;background:#f8f4e1;font-family:system-ui,sans-serif;color:#543310">
    <div style="max-width:600px;margin:0 auto;padding:48px 16px">
      <h1 style="text-align:center;color:#74512d">GroundsPH</h1>
      <div style="background:#fff;border-radius:16px;padding:32px">
        <h2 style="margin-top:0">New Contact Message</h2>
        <p><strong>From</strong><br>${escapeHtml(message.name)} (${escapeHtml(message.email)})</p>
        <p><strong>Subject</strong><br>${escapeHtml(message.subject)}</p>
        <p><strong>Message</strong><br>${escapeHtml(message.message).replace(/\n/g, "<br>")}</p>
      </div>
    </div>
  </body>
</html>`
}

/**
 * Default sender uses Resend's HTTP API. When no key is configured it logs
 * and accepts the message, so a third-party outage never fails the request.
 */
export const defaultContactSender: ContactSender = async (message) => {
    const apiKey = process.env.RESEND_API_KEY
    if (process.env.NODE_ENV === "test" || !apiKey) {
        console.warn(
            "[api] contact message accepted without sending (test environment or RESEND_API_KEY is not configured)",
        )
        return
    }
    const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
            authorization: `Bearer ${apiKey}`,
            "content-type": "application/json",
        },
        body: JSON.stringify({
            from: "GroundsPH Contact <contact@grounds.ph>",
            to: ["adrianbonpin@gmail.com"],
            reply_to: message.email,
            subject: `[GroundsPH Contact] ${message.subject}`,
            html: contactHtml(message),
        }),
        signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) {
        const detail = await response.text().catch(() => "")
        throw new Error(
            `Resend rejected the contact message (${response.status}): ${detail.slice(0, 500)}`,
        )
    }
}
