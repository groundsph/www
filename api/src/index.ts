import { app } from "./app"

const port = Number(process.env.PORT ?? 3001)

if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid PORT: ${process.env.PORT}`)
}

app.listen({ port, hostname: "0.0.0.0" })

console.log(`GroundsPH API listening on port ${app.server?.port ?? port}`)
