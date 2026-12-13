import { createServer } from "node:http"
import { getRequestListener } from "@hono/node-server"
import { getApplication } from "./runtime.ts"

if (process.env.AI_HUB_MYSQL_URL) throw new Error("MySQL již není backend. Nejdřív spusťte npm run migrate:mysql a potom odstraňte AI_HUB_MYSQL_URL.")
const app = await getApplication()
const port = Number(process.env.PORT ?? 4317)
const host = process.env.AI_HUB_HOST ?? process.env.HOSTNAME ?? "127.0.0.1"
const api = getRequestListener((request) => app.handle(request))
const vite = process.env.NODE_ENV === "production" ? undefined : await (async () => {
  // Keep the development-only dependency out of the production server bundle.
  const packageName = "vite"
  const { createServer: createViteServer } = await import(packageName) as typeof import("vite")
  return createViteServer({ server: { middlewareMode: true }, appType: "spa" })
})()
const server = createServer((request, response) => {
  response.setHeader("Cross-Origin-Opener-Policy", "same-origin")
  response.setHeader("Cross-Origin-Embedder-Policy", "require-corp")
  if (vite && !request.url?.startsWith("/api/")) vite.middlewares(request, response)
  else void api(request, response)
})
server.listen(port, host)
let stopping = false
async function shutdown() {
  if (stopping) return
  stopping = true
  const force = setTimeout(() => process.exit(1), 5000)
  force.unref()
  server.close()
  await vite?.close()
  await app.dispose()
  server.closeAllConnections()
  clearTimeout(force)
  if (process.connected) process.disconnect?.()
}
process.once("SIGINT", () => { void shutdown() })
process.once("SIGTERM", () => { void shutdown() })
