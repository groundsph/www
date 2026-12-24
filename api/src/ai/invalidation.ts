/**
 * Conversation invalidation for the AI chat stream.
 *
 * The invalidated set and listeners are per-process in-memory state. That is
 * sufficient for the current single-container API deployment, where the chat
 * generation and its SSE stream run in the same process. A multi-replica
 * deployment would need a shared signal (for example a database flag or
 * pub/sub) so a delete handled by one worker also stops streams and in-flight
 * generation on the others.
 */

const MAX_REMEMBERED_CONVERSATIONS = 2_000

const invalidatedConversations = new Set<string>()
const invalidationListeners = new Map<string, Set<() => void>>()

/** Whether a conversation was deleted in this process and its work must be dropped. */
export function isConversationInvalidated(conversationId: string): boolean {
    return invalidatedConversations.has(conversationId)
}

/**
 * Mark a conversation deleted so active streams close and in-flight generation
 * stops persisting events, usage or completions for it.
 */
export function invalidateConversation(conversationId: string): void {
    if (!invalidatedConversations.has(conversationId)) {
        invalidatedConversations.add(conversationId)
        if (invalidatedConversations.size > MAX_REMEMBERED_CONVERSATIONS) {
            const oldest = invalidatedConversations.values().next().value
            if (oldest !== undefined) invalidatedConversations.delete(oldest)
        }
    }
    const listeners = invalidationListeners.get(conversationId)
    if (!listeners) return
    invalidationListeners.delete(conversationId)
    for (const listener of [...listeners]) {
        try {
            listener()
        } catch {
            // One failing listener must not block the rest of the invalidation.
        }
    }
}

/** Run a callback once when the conversation is invalidated; returns an unsubscribe. */
export function onConversationInvalidated(
    conversationId: string,
    listener: () => void,
): () => void {
    if (invalidatedConversations.has(conversationId)) {
        try {
            listener()
        } catch {
            // ignore
        }
        return () => {}
    }
    const listeners = invalidationListeners.get(conversationId) ?? new Set<() => void>()
    invalidationListeners.set(conversationId, listeners)
    listeners.add(listener)
    return () => {
        const current = invalidationListeners.get(conversationId)
        if (!current) return
        current.delete(listener)
        if (current.size === 0) invalidationListeners.delete(conversationId)
    }
}
