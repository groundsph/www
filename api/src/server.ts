export interface ListenableApp {
    listen: (options: {
        port: number
        hostname: string
        maxRequestBodySize?: number
    }) => unknown
    stop: (closeActiveConnections?: boolean) => Promise<unknown>
    server: { port?: number } | null
}

export interface StartServerOptions {
    port?: number
    hostname?: string
    installSignalHandlers?: boolean
    shutdownTimeoutMs?: number
}

export interface RunningServer {
    port: number
    shutdown: () => Promise<void>
    dispose: () => void
}

export function startServer(
    app: ListenableApp,
    options: StartServerOptions = {},
): RunningServer {
    const port = options.port ?? Number(process.env.PORT ?? 3001)
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
        throw new Error(`Invalid PORT: ${options.port ?? process.env.PORT}`)
    }
    const hostname = options.hostname ?? "0.0.0.0"

    app.listen({
        port,
        hostname,
        // The application enforces its own JSON envelope on oversized bodies.
        // Bun's server-level limit would answer with a bare empty 413 first.
        maxRequestBodySize: Infinity,
    })

    const actualPort = app.server?.port ?? port
    let shuttingDown = false
    let removeSignalHandlers: (() => void) | undefined

    const shutdown = async (): Promise<void> => {
        if (shuttingDown) return
        shuttingDown = true
        try {
            await app.stop(false)
        } finally {
            removeSignalHandlers?.()
        }
    }

    if (options.installSignalHandlers !== false) {
        const timeoutMs = options.shutdownTimeoutMs ?? 10_000
        const handleSignal = (signal: "SIGTERM" | "SIGINT") => {
            void (async () => {
                let timer: ReturnType<typeof setTimeout> | undefined
                try {
                    await Promise.race([
                        shutdown(),
                        new Promise<never>((_, reject) => {
                            timer = setTimeout(
                                () => reject(new Error(`graceful shutdown timed out after ${signal}`)),
                                timeoutMs,
                            )
                            timer.unref?.()
                        }),
                    ])
                    process.exit(0)
                } catch (error) {
                    console.error("[api] graceful shutdown failed", error)
                    process.exit(1)
                } finally {
                    if (timer) clearTimeout(timer)
                }
            })()
        }
        const onTerm = () => handleSignal("SIGTERM")
        const onInt = () => handleSignal("SIGINT")
        process.once("SIGTERM", onTerm)
        process.once("SIGINT", onInt)
        removeSignalHandlers = () => {
            process.off("SIGTERM", onTerm)
            process.off("SIGINT", onInt)
        }
    }

    return {
        port: actualPort,
        shutdown,
        dispose: () => removeSignalHandlers?.(),
    }
}
