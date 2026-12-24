export interface AiConfig {
    baseUrl: string
    apiKey: string
    chatModel: string
    excerptModel: string
    ocrModel: string
    configured: boolean
    chatEnabled: boolean
    toolLoopEnabled: boolean
}

export class AiUnavailableError extends Error {
    constructor(message = "AI service is not configured") {
        super(message)
        this.name = "AiUnavailableError"
    }
}

export function normalizeBaseUrl(url: string): string {
    return url.replace(/\/+$/, "").replace(/\/v1$/i, "")
}

export function readAiConfig(env: NodeJS.ProcessEnv = process.env): AiConfig {
    const baseUrl = (env.OPENAI_COMPATIBLE_BASE_URL ?? "").trim()
    const apiKey = (env.OPENAI_COMPATIBLE_API_KEY ?? "").trim()
    const chatFlag = env.CHAT_ENABLED?.trim().toLowerCase()
    const toolLoopFlag = env.AI_TOOL_LOOP_ENABLED?.trim().toLowerCase()
    return {
        baseUrl,
        apiKey,
        chatModel: (env.OPENAI_COMPATIBLE_MODEL ?? "").trim() || "gpt-4o-mini",
        excerptModel: (env.OPENAI_COMPATIBLE_EXCERPT_MODEL ?? "").trim() || "gpt-4o-mini",
        ocrModel: (env.OPENAI_COMPATIBLE_OCR_MODEL ?? "").trim() || "gpt-4o",
        configured: Boolean(baseUrl && apiKey),
        chatEnabled: !(chatFlag === "false" || chatFlag === "0"),
        toolLoopEnabled: !(toolLoopFlag === "false" || toolLoopFlag === "0"),
    }
}

export function requireAiConfig(env: NodeJS.ProcessEnv = process.env): AiConfig & {
    configured: true
} {
    const config = readAiConfig(env)
    if (!config.configured) {
        throw new AiUnavailableError("AI service is not configured")
    }
    return config as AiConfig & { configured: true }
}

export function sanitizeUpstreamError(
    status: number,
    statusText: string,
    body = "",
): string {
    const cleaned = body
        .replace(/sk-[A-Za-z0-9_\-]+/g, "[REDACTED]")
        .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, "Bearer [REDACTED]")
        .replace(/\s+/g, " ")
        .trim()
    const truncated = cleaned.length > 200 ? `${cleaned.slice(0, 200)}…` : cleaned
    if (status <= 0) return truncated
    const head = `${status} ${statusText}`.trim()
    if (!cleaned) return head
    return `${head}: ${truncated}`
}
