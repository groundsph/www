import { CHAT_TOOLS, getChatSystemPrompt } from "@/utils/ai/tool-definitions"
import {
    AiUnavailableError,
    normalizeBaseUrl,
    readAiConfig,
    requireAiConfig,
} from "./config"
import {
    ToolValidationError,
    executeTool,
    parseToolArguments,
    type ToolExecutionContext,
} from "./tool-registry"
import {
    buildChatCafeCards,
    buildChatCrawlDraft,
    buildLastListCrawl,
    describeLastList,
    isLastListCrawlRequest,
    toCard,
    type ChatCafeList,
    type PersistedToolCall,
} from "./tool-events"
import {
    loadCafeDetails,
    loadCafeDetailsBySlug,
    loadEventCards,
    loadMenuItemCards,
    loadPostCards,
} from "./cards"

/** Total messages per model turn, including the current user message. */
export const MAX_CHAT_HISTORY_MESSAGES = 20
/** Hard cap on tool calls in one assistant turn. */
export const MAX_CHAT_TOOL_CALLS = 6
/** Per-call timeout for an executed tool lookup. */
export const TOOL_CALL_TIMEOUT_MS = 60_000
/** Per-call timeout for an upstream model completion request. */
export const MODEL_CALL_TIMEOUT_MS = 60_000
export const PARTIAL_TOOL_LOOP_COPY =
    "I needed to look up more information than expected. Here's what I found so far."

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
    /** The cafes the person last saw in this conversation. */
    lastList?: ChatCafeList | null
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

export interface ChatGenerationRuntime {
    toolLoopEnabled?: boolean
    databaseUrl?: string
    siteBase?: string
    toolCallTimeoutMs?: number
    modelCallTimeoutMs?: number
    now?: () => Date
}

export type ChatGenerator = (
    input: ChatGenerationInput,
    emit: ChatEventEmitter,
    runtime?: ChatGenerationRuntime,
) => Promise<ChatGenerationResult>

export type ExcerptGenerator = (content: string) => Promise<string>

export type ModelLister = () => Promise<string[]>

interface UpstreamToolCall {
    id: string
    type: "function"
    function: {
        name: string
        arguments: string
    }
}

interface UpstreamMessage {
    role: "system" | "user" | "assistant" | "tool"
    content: string | null
    tool_calls?: UpstreamToolCall[]
    tool_call_id?: string
    name?: string
}

function buildChatMessages(
    input: ChatGenerationInput,
    systemPrompt: string,
): UpstreamMessage[] {
    const messages: UpstreamMessage[] = [{ role: "system", content: systemPrompt }]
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
    if (input.lastList) {
        messages.push({ role: "system", content: describeLastList(input.lastList) })
    }
    const prior = input.history.filter(
        (entry) =>
            (entry.role === "user" || entry.role === "assistant") &&
            typeof entry.content === "string" &&
            entry.content.length > 0,
    )
    const priorLimit = Math.max(0, MAX_CHAT_HISTORY_MESSAGES - 1)
    for (const entry of prior.slice(-priorLimit)) {
        messages.push({ role: entry.role as "user" | "assistant", content: entry.content })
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

function stripThinkingTags(text: string): string {
    return text.replace(/<[\s\S]*?<\/think>\s*/gi, "").trim()
}

function normalizeToolCalls(raw: unknown): UpstreamToolCall[] {
    if (!Array.isArray(raw)) return []
    const normalized: UpstreamToolCall[] = []
    raw.forEach((entry, index) => {
        if (!entry || typeof entry !== "object") return
        const record = entry as {
            id?: unknown
            function?: { name?: unknown; arguments?: unknown }
        }
        const name = typeof record.function?.name === "string" ? record.function.name : ""
        if (name.length === 0) return
        const rawArgs = record.function?.arguments
        const args =
            typeof rawArgs === "string"
                ? rawArgs
                : rawArgs === undefined || rawArgs === null
                  ? "{}"
                  : JSON.stringify(rawArgs)
        normalized.push({
            id:
                typeof record.id === "string" && record.id.length > 0
                    ? record.id
                    : `call_${index + 1}`,
            type: "function",
            function: { name, arguments: args },
        })
    })
    return normalized
}

async function emitGroundedEvents(
    records: PersistedToolCall[],
    message: string,
    emit: ChatEventEmitter,
    context: ToolExecutionContext,
): Promise<void> {
    const lookup = { databaseUrl: context.databaseUrl, siteBase: context.siteBase }
    const [detailsResult, menuItemsResult, eventsResult, postsResult] =
        await Promise.allSettled([
            loadCafeDetails(records, lookup),
            loadMenuItemCards(records, lookup),
            loadEventCards(records, lookup),
            loadPostCards(records, lookup),
        ])
    const logFailure = (label: string, result: PromiseSettledResult<unknown>) => {
        if (result.status === "rejected") {
            console.error(
                `[api] chat ${label} card lookup failed`,
                result.reason instanceof Error
                    ? result.reason.message
                    : String(result.reason),
            )
        }
    }
    logFailure("cafe", detailsResult)
    logFailure("menu item", menuItemsResult)
    logFailure("event", eventsResult)
    logFailure("post", postsResult)
    const details =
        detailsResult.status === "fulfilled"
            ? detailsResult.value
            : new Map<string, Record<string, unknown>>()
    const menuItems =
        menuItemsResult.status === "fulfilled" ? menuItemsResult.value : []
    const events = eventsResult.status === "fulfilled" ? eventsResult.value : []
    const posts = postsResult.status === "fulfilled" ? postsResult.value : []
    const { cafes, cardContext, params } = buildChatCafeCards(records, details)
    if (cafes.length > 0) {
        await emit("cafes", {
            type: "cafes",
            cafes,
            ...(cardContext ? { cardContext } : {}),
        })
    }
    if (menuItems.length > 0) {
        await emit("menuItems", { type: "menuItems", menuItems })
    }
    if (events.length > 0) {
        await emit("events", { type: "events", events })
    }
    if (posts.length > 0) {
        await emit("posts", { type: "posts", posts })
    }
    const crawlDraft = buildChatCrawlDraft(cafes, params, message)
    if (crawlDraft) {
        await emit("crawlDraft", { type: "crawlDraft", crawlDraft })
    }
}

async function runLegacyStreamingGeneration(
    config: ReturnType<typeof requireAiConfig>,
    input: ChatGenerationInput,
    emit: ChatEventEmitter,
): Promise<ChatGenerationResult> {
    const url = `${normalizeBaseUrl(config.baseUrl)}/v1/chat/completions`
    const response = await fetch(url, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${config.apiKey}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify({
            model: config.chatModel,
            messages: buildChatMessages(input, getChatSystemPrompt(config.chatModel)),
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

async function callModelWithTools(
    messages: UpstreamMessage[],
    config: ReturnType<typeof requireAiConfig>,
    timeoutMs: number,
): Promise<{ content: string | null; toolCalls: UpstreamToolCall[] }> {
    const url = `${normalizeBaseUrl(config.baseUrl)}/v1/chat/completions`
    const controller = new AbortController()
    const timeoutError = new Error("The chat provider timed out")
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
            controller.abort()
            reject(timeoutError)
        }, timeoutMs)
    })

    try {
        const response = await Promise.race([
            fetch(url, {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${config.apiKey}`,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({
                    model: config.chatModel,
                    messages,
                    tools: CHAT_TOOLS,
                    tool_choice: "auto",
                    stream: false,
                    max_tokens: 1000,
                    temperature: 0.7,
                    reasoning_effort: "none",
                }),
                signal: controller.signal,
            }),
            timeoutPromise,
        ])
        if (!response.ok) {
            throw new Error(`Chat provider responded with ${response.status}`)
        }
        const payload = await Promise.race([response.json(), timeoutPromise]) as {
            choices?: Array<{
                message?: {
                    content?: unknown
                    reasoning_content?: unknown
                    thinking?: unknown
                    tool_calls?: unknown
                }
            }>
        }
        const message = payload.choices?.[0]?.message
        if (!message) return { content: null, toolCalls: [] }
        let content = ""
        if (typeof message.content === "string") {
            content = stripThinkingTags(message.content)
        } else if (Array.isArray(message.content)) {
            content = stripThinkingTags(
                message.content
                    .map((part) =>
                        part && typeof part === "object" && "text" in part
                            ? String((part as { text?: unknown }).text ?? "")
                            : "",
                    )
                    .join(""),
            )
        }
        if (!content) {
            const reasoning =
                typeof message.reasoning_content === "string"
                    ? message.reasoning_content
                    : typeof message.thinking === "string"
                      ? message.thinking
                      : ""
            if (reasoning.trim()) content = stripThinkingTags(reasoning)
        }
        return {
            content: content || null,
            toolCalls: normalizeToolCalls(message.tool_calls),
        }
    } catch (error) {
        if (error === timeoutError) throw timeoutError
        if (
            error instanceof Error &&
            (error.name === "AbortError" || error.name === "TimeoutError")
        ) {
            throw timeoutError
        }
        throw error
    } finally {
        if (timer) clearTimeout(timer)
    }
}

async function withTimeout<T>(
    promise: Promise<T>,
    timeoutMs: number,
    message: string,
): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        return await Promise.race([
            promise,
            new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new Error(message)), timeoutMs)
            }),
        ])
    } finally {
        if (timer) clearTimeout(timer)
    }
}

function parseParamsOrNull(raw: unknown): unknown {
    if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw
    if (typeof raw !== "string") return null
    try {
        const parsed = JSON.parse(raw)
        return parsed && typeof parsed === "object" && !Array.isArray(parsed)
            ? parsed
            : null
    } catch {
        return null
    }
}

async function runToolLoopGeneration(
    config: ReturnType<typeof requireAiConfig>,
    input: ChatGenerationInput,
    emit: ChatEventEmitter,
    runtime: ChatGenerationRuntime,
): Promise<ChatGenerationResult> {
    if (input.lastList && isLastListCrawlRequest(input.message)) {
        const details = await loadCafeDetailsBySlug(
            input.lastList.cafes.map((cafe) => cafe.slug),
            { databaseUrl: runtime.databaseUrl ?? process.env.DATABASE_URL },
        )
        const freshCafes = input.lastList.cafes.flatMap((cafe) => {
            const detail = details.get(cafe.slug)
            return detail ? [toCard(detail)] : []
        })
        const lastListCrawl = buildLastListCrawl(
            freshCafes.length > 0 ? { cafes: freshCafes } : null,
            input.message,
        )
        if (lastListCrawl) {
            const { crawlDraft, reply } = lastListCrawl
            await emit("crawlDraft", { type: "crawlDraft", crawlDraft })
            await emit("delta", { type: "delta", delta: reply })
            return { content: reply }
        }
    }
    const messages = buildChatMessages(input, getChatSystemPrompt(config.chatModel))
    const toolTimeoutMs = Math.max(
        1,
        runtime.toolCallTimeoutMs ?? TOOL_CALL_TIMEOUT_MS,
    )
    const modelTimeoutMs = Math.max(
        1,
        runtime.modelCallTimeoutMs ?? MODEL_CALL_TIMEOUT_MS,
    )
    const toolContext: ToolExecutionContext = {
        databaseUrl: runtime.databaseUrl ?? process.env.DATABASE_URL,
        siteBase: runtime.siteBase,
        now: runtime.now,
        clientContext: input.clientContext,
        message: input.message,
    }
    const records: PersistedToolCall[] = []
    let executedCalls = 0

    for (;;) {
        const response = await callModelWithTools(messages, config, modelTimeoutMs)
        if (response.toolCalls.length === 0) {
            const content = response.content ?? ""
            await emitGroundedEvents(records, input.message, emit, toolContext)
            const finalContent =
                content.trim().length > 0
                    ? content
                    : "I don't have a response for that right now. Could you rephrase your question?"
            await emit("delta", { type: "delta", delta: finalContent })
            return { content: finalContent, toolCalls: records }
        }

        const remainingBudget = MAX_CHAT_TOOL_CALLS - executedCalls
        if (remainingBudget <= 0) break
        const callsToProcess = response.toolCalls.slice(0, remainingBudget)
        const assistantToolCalls = callsToProcess.map((call) => ({
            id: call.id,
            type: "function" as const,
            function: { ...call.function },
        }))
        messages.push({
            role: "assistant",
            content: response.content ?? "",
            tool_calls: assistantToolCalls,
        })

        for (const call of callsToProcess) {
            executedCalls += 1
            const toolName = call.function.name
            const rawArguments = call.function.arguments
            await emit("progress", {
                type: "progress",
                message: `Searching ${toolName}...`,
                step: executedCalls + 1,
            })

            let result: unknown
            let record: PersistedToolCall
            try {
                const params = parseToolArguments(toolName, rawArguments, toolContext)
                await emit("tool", {
                    type: "tool",
                    toolName,
                    params,
                })
                result = (
                    await withTimeout(
                        executeTool(toolName, params, toolContext),
                        toolTimeoutMs,
                        `Tool ${toolName} timed out after ${toolTimeoutMs}ms`,
                    )
                ).result
                record = { id: call.id, toolName, params, result }
            } catch (error) {
                if (error instanceof ToolValidationError) {
                    const validationError = {
                        code: "validation_failed" as const,
                        message: error.message,
                        issues: error.issues,
                    }
                    result = { error: validationError }
                    record = {
                        id: call.id,
                        toolName,
                        params: parseParamsOrNull(rawArguments),
                        result,
                        error: validationError,
                    }
                    await emit("tool", {
                        type: "tool",
                        toolName,
                        params: parseParamsOrNull(rawArguments),
                        error: validationError,
                    })
                } else {
                    const message =
                        error instanceof Error ? error.message : "Tool execution failed"
                    const toolError = {
                        code: "tool_error" as const,
                        message,
                    }
                    result = { error: toolError }
                    record = {
                        id: call.id,
                        toolName,
                        params: parseParamsOrNull(rawArguments),
                        result,
                        error: toolError,
                    }
                    await emit("tool", {
                        type: "tool",
                        toolName,
                        params: parseParamsOrNull(rawArguments),
                        error: toolError,
                    })
                }
            }
            records.push(record)
            messages.push({
                role: "tool",
                content: JSON.stringify(result),
                tool_call_id: call.id,
                name: toolName,
            })
        }

        if (executedCalls >= MAX_CHAT_TOOL_CALLS) break
    }

    await emitGroundedEvents(records, input.message, emit, toolContext)
    await emit("delta", { type: "delta", delta: PARTIAL_TOOL_LOOP_COPY })
    return { content: PARTIAL_TOOL_LOOP_COPY, toolCalls: records }
}

export const defaultChatGenerator: ChatGenerator = async (input, emit, runtime = {}) => {
    const config = requireAiConfig()
    const toolLoopEnabled = runtime.toolLoopEnabled ?? config.toolLoopEnabled
    if (!toolLoopEnabled) {
        return runLegacyStreamingGeneration(config, input, emit)
    }
    return runToolLoopGeneration(config, input, emit, runtime)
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
