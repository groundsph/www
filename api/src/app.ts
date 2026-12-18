import { Elysia } from "elysia"

export function createApp() {
    return new Elysia({ systemRouter: false }).get("/healthz", () => ({ status: "ok" }))
}

export const app = createApp()
