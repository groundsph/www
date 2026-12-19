const waiters = new Map<string, Set<() => void>>()

/** Wake any streams awaiting new events for a message. */
export function notifyMessage(messageId: string): void {
    const listeners = waiters.get(messageId)
    if (!listeners) return
    for (const listener of [...listeners]) {
        try {
            listener()
        } catch {
            // A closing stream must not break the generation task.
        }
    }
}

export function waitForMessageSignal(
    messageId: string,
    timeoutMs: number,
): Promise<void> {
    return new Promise((resolve) => {
        const listeners = waiters.get(messageId) ?? new Set<() => void>()
        waiters.set(messageId, listeners)
        let settled = false
        const finish = () => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            listeners.delete(finish)
            if (listeners.size === 0) waiters.delete(messageId)
            resolve()
        }
        const timer = setTimeout(finish, Math.max(1, timeoutMs))
        listeners.add(finish)
    })
}
