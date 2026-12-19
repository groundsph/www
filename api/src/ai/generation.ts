import {
    AiUnavailableError,
    normalizeBaseUrl,
    readAiConfig,
    requireAiConfig,
} from "./config"

export interface ChatHistoryMessage {
    role: string
    content: string
}

export interface ChatGenerationInput {
    message: string
    messageId: string
    conversationId: string
    sessionId: string
    subjectKey: string
    history: ChatHistoryMessage[]
    context?: unknown
    clientContext?: unknown
}

export interface ChatGenerationResult {
    content: string
    toolCalls?: unknown
}

export type ChatEventEmitter = (
    eventType: string,
    data: Record<string, unknown>,
) => Promise<void> | void

export type ChatGenerator = (
    input: ChatGenerationInput,
    emit: ChatEventEmitter,
) => Promise<ChatGenerationResult>

export type ExcerptGenerator = (content: string) => Promise<string>

export type ModelLister = () => Promise<string[]>

interface UpstreamMessage {
    role: "system" | "user" | "assistant"
    content: string
}

function buildChatMessages(input: ChatGenerationInput): UpstreamMessage[] {
    const messages: UpstreamMessage[] = [
        {
            role: "system",
            content:
                "You are the GroundsPH assistant. Help people discover cafes, menus and coffee in the Philippines. Be concise and only recommend real listed cafes when grounded data is available.",
        },
    ]
    if (input.clientContext !== undefined) {
        messages.push({
            role: "system",
            content: `Client context: ${JSON.stringify(input.clientContext)}`,
        })
    }
    if (input.context !== undefined) {
        messages.push({
            role: "system",
            content: `Page context: ${JSON.stringify(input.context)}`,
        })
    }
    for (const entry of input.history.slice(-20)) {
        if (entry.role !== "user" && entry.role !== "assistant") continue
        if (typeof entry.content !== "string" || entry.content.length === 0) continue
        messages.push({ role: entry.role, content: entry.content })
    }
    messages.push({ role: "user", content: input.message })
    return messages
}

function extractDeltaContent(parsed: unknown): string | null {
    if (!parsed || typeof parsed !== "object") return null
    const record = parsed as {
        choices?: Array<{
            delta?: { content?: unknown }
            message?: { content?: unknown }
        }>
    }
    const choice = record.choices?.[0]
    const value = choice?.delta?.content ?? choice?.message?.content
    if (typeof value === "string") return value
    if (Array.isArray(value)) {
        const joined = value
            .map((part) =>
                part && typeof part === "object" && "text" in part
                    ? String((part as { text?: unknown }).text ?? "")
                    : "",
            )
            .join("")
        return joined
    }
    return null
}

export const defaultChatGenerator: ChatGenerator = async (input, emit) => {
    const config = requireAiConfig()
    const url = `${normalizeBaseUrl(config.baseUrl)}/v1/chat/completions`
    const response = await fetch(url, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${config.apiKey}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify({
            model: config.chatModel,
            messages: buildChatMessages(input),
            stream: true,
            max_tokens: 1000,
            temperature: 0.7,
            reasoning_effort: "none",
        }),
        signal: AbortSignal.timeout(120_000),
    })
    if (!response.ok) {
        throw new Error(`Chat provider responded with ${response.status}`)
    }

    const contentType = response.headers.get("content-type") ?? ""
    let content = ""
    if (contentType.includes("text/event-stream") && response.body) {
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ""
        const handleLine = async (line: string) => {
            const normalized = line.replace(/\r$/, "")
            if (!normalized.startsWith("data:")) return
            const payload = normalized.slice(5).trim()
            if (!payload || payload === "[DONE]") return
            let parsed: unknown
            try {
                parsed = JSON.parse(payload)
            } catch {
                return
            }
            const delta = extractDeltaContent(parsed)
            if (typeof delta === "string" && delta.length > 0) {
                content += delta
                await emit("delta", { type: "delta", delta })
            }
        }
        for (;;) {
            const chunk = await reader.read()
            if (chunk.done) break
            buffer += decoder.decode(chunk.value, { stream: true })
            let newline = buffer.indexOf("\n")
            while (newline >= 0) {
                const line = buffer.slice(0, newline)
                buffer = buffer.slice(newline + 1)
                await handleLine(line)
                newline = buffer.indexOf("\n")
            }
        }
        if (buffer.trim().length > 0) await handleLine(buffer)
    } else {
        const payload = (await response.json()) as unknown
        const delta = extractDeltaContent(payload)
        if (typeof delta === "string") {
            content = delta
            if (content.length > 0) await emit("delta", { type: "delta", delta: content })
        }
    }

    if (content.trim().length === 0) {
        content = "I don't have a response for that right now. Could you rephrase your question?"
    }
    return { content }
}

export const defaultExcerptGenerator: ExcerptGenerator = async (content) => {
    const config = requireAiConfig()
    const url = `${normalizeBaseUrl(config.baseUrl)}/v1/chat/completions`
    const response = await fetch(url, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${config.apiKey}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify({
            model: config.excerptModel,
            messages: [
                {
                    role: "system",
                    content:
                        "You are a helpful assistant. Generate a concise 2-3 sentence excerpt summarizing the following blog post content.",
                },
                {
                    role: "user",
                    content: `Generate an excerpt for this blog post with max length of 250 characters:\n\n${content}`,
                },
            ],
            max_tokens: 150,
            temperature: 0.7,
            reasoning_effort: "none",
        }),
        signal: AbortSignal.timeout(30_000),
    })
    if (!response.ok) {
        throw new Error(`Failed to generate excerpt: ${response.status} ${response.statusText}`)
    }
    const payload = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>
    }
    const excerpt = payload.choices?.[0]?.message?.content?.trim()
    if (!excerpt) throw new Error("No excerpt generated")
    return excerpt
}

export const defaultModelLister: ModelLister = async () => {
    const config = requireAiConfig()
    const response = await fetch(`${normalizeBaseUrl(config.baseUrl)}/v1/models`, {
        method: "GET",
        headers: {
            Authorization: `Bearer ${config.apiKey}`,
            "Content-Type": "application/json",
        },
        signal: AbortSignal.timeout(30_000),
    })
    if (!response.ok) {
        throw new Error(`Failed to fetch models: ${response.status} ${response.statusText}`)
    }
    const payload = (await response.json()) as { data?: Array<{ id?: unknown }> }
    return (payload.data ?? [])
        .map((model) => model.id)
        .filter((id): id is string => typeof id === "string" && id.length > 0)
}

export function isAiUnavailable(error: unknown): boolean {
    return error instanceof AiUnavailableError
}

export function aiConfigured(): boolean {
    return readAiConfig().configured
}
