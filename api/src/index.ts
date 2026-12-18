import { createApp } from "./app"
import { startServer } from "./server"

const app = createApp()
const running = startServer(app)

console.log(`GroundsPH API listening on port ${running.port}`)
