import { Elysia, t } from "elysia"
import { contractPlugin, listErrorCodes, type ContractOptions } from "./contract"

const errorCodeListSchema = t.Object({
    errors: t.Array(
        t.Object({
            code: t.String(),
            status: t.Number(),
            retryable: t.Boolean(),
            message: t.String(),
        }),
    ),
})

export type CreateAppOptions = ContractOptions

export function createApp(options: CreateAppOptions = {}) {
    const app = new Elysia({ systemRouter: false })

    app.use(contractPlugin(options))

    app.get("/healthz", () => ({ status: "ok" }))
    app.get("/v1/errors", () => ({ errors: listErrorCodes() }), {
        response: { 200: errorCodeListSchema },
        detail: {
            tags: ["platform"],
            summary: "Published error codes",
        },
    })

    return app
}

export const app = createApp()
