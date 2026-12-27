/** Where the website's server reaches the API. */
export function apiBaseUrl(): string {
    const configured = process.env.API_BASE_URL || process.env.NEXT_PUBLIC_API_URL
    if (configured) return configured.replace(/\/+$/, "")
    return process.env.NODE_ENV === "production"
        ? "https://api.grounds.ph"
        : "http://localhost:3001"
}
