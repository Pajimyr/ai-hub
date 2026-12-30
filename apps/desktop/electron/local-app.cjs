const { join, resolve, sep } = require("node:path")
const { pathToFileURL } = require("node:url")
const { createServer } = require("node:http")
const { app, net, protocol } = require("electron")
const { getRequestListener } = require("@hono/node-server")

/**
 * Development only: `AI_HUB_DEV_SERVER` (a loopback Vite dev server) serves the UI instead of the
 * built files, so code changes show up immediately (hot reload). The API stays in this process.
 */
const devServer = (() => {
  const value = process.env.AI_HUB_DEV_SERVER
  if (!value || app.isPackaged) return undefined
  try {
    const url = new URL(value)
    return url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ? url.origin : undefined
  } catch { return undefined }
})()
exports.devServer = devServer

exports.registerLocalScheme = () => protocol.registerSchemesAsPrivileged([{
  scheme: "ai-hub", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true }
}])
exports.isLocalApp = value => {
  try { const url = new URL(value); return url.protocol === "ai-hub:" && url.hostname === "app" } catch { return false }
}
/**
 * The app itself is served over the ai-hub:// scheme, which has no network address, so an external
 * caller (curl, a real webhook sender) cannot reach /api/webhooks/* at all. This opens a tiny plain-HTTP
 * listener, scoped to only that path prefix, onto the very same application/data this window uses.
 */
const openWebhookListener = async (application) => {
  const port = process.env.AI_HUB_WEBHOOK_PORT === "0" ? 0 : Number(process.env.AI_HUB_WEBHOOK_PORT ?? 4321)
  if (!port) return undefined
  const host = process.env.AI_HUB_WEBHOOK_HOST ?? "127.0.0.1"
  const listener = getRequestListener(async request => {
    if (!new URL(request.url).pathname.startsWith("/api/webhooks/")) return new Response("Not found", { status: 404 })
    return application.handle(request)
  })
  const server = createServer(listener)
  try {
    await new Promise((settle, reject) => {
      server.once("error", reject)
      server.listen(port, host, () => { server.off("error", reject); settle(undefined) })
    })
  } catch (error) {
    console.error("Webhook listener failed to start:", error?.message ?? String(error))
    return undefined
  }
  const address = server.address()
  return { server, origin: `http://${host}:${typeof address === "object" && address ? address.port : port}` }
}
exports.openLocalApp = async (root, directory, options = {}) => {
  const { createDesktopApplication } = await import(pathToFileURL(join(root, "dist", "web", "desktop-application.js")).href)
  const application = await createDesktopApplication(directory)
  const webhooks = await openWebhookListener(application)
  const publicRoot = resolve(root, "dist", "web", "public")
  const protocols = new Set()
  const handle = async (request) => {
    const url = new URL(request.url)
    if (!exports.isLocalApp(url.href)) return new Response("Forbidden", { status: 403 })
    let response
    if (url.pathname.startsWith("/api/")) response = await application.handle(request)
    else if (devServer) response = await net.fetch(`${devServer}${url.pathname}${url.search}`)
    else {
      const file = resolve(publicRoot, `.${decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname)}`)
      if (!file.startsWith(`${publicRoot}${sep}`)) return new Response("Forbidden", { status: 403 })
      response = await net.fetch(pathToFileURL(file).href)
    }
    const headers = new Headers(response.headers)
    headers.set("Cross-Origin-Opener-Policy", "same-origin")
    headers.set("Cross-Origin-Embedder-Policy", "require-corp")
    headers.set("Cross-Origin-Resource-Policy", "same-origin")
    return new Response(response.body, { status: response.status, headers })
  }
  const attachSession = session => {
    const target = session?.protocol ?? protocol
    if (!protocols.has(target)) { target.handle("ai-hub", request => handle(request)); protocols.add(target) }
  }
  if (options.registerDefault !== false) attachSession()
  return {
    attachSession,
    webhookOrigin: webhooks?.origin,
    async dispose() {
      for (const target of protocols) target.unhandle("ai-hub")
      if (webhooks) await new Promise(settle => webhooks.server.close(settle))
      await application.dispose()
    }
  }
}
