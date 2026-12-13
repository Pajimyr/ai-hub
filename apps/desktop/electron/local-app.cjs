const { join, resolve, sep } = require("node:path")
const { pathToFileURL } = require("node:url")
const { startMobileBridge } = require("./mobile-bridge.cjs")
const { net, protocol } = require("electron")

exports.registerLocalScheme = () => protocol.registerSchemesAsPrivileged([{
  scheme: "ai-hub", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true }
}])
exports.isLocalApp = value => {
  try { const url = new URL(value); return url.protocol === "ai-hub:" && url.hostname === "app" } catch { return false }
}
exports.openLocalApp = async (root, directory, options = {}) => {
  const { createDesktopApplication } = await import(pathToFileURL(join(root, "dist", "web", "desktop-application.js")).href)
  const application = await createDesktopApplication(directory)
  const publicRoot = resolve(root, "dist", "web", "public")
  const protocols = new Set()
  const handle = async (request, mobile = false) => {
    const url = new URL(request.url)
    if (!mobile && !exports.isLocalApp(url.href)) return new Response("Forbidden", { status: 403 })
    let response
    if (url.pathname.startsWith("/api/")) response = await application.handle(request, mobile)
    else {
      const file = resolve(publicRoot, `.${decodeURIComponent(url.pathname === "/" || (mobile && url.pathname === "/mobile/app") ? "/index.html" : url.pathname)}`)
      if (!file.startsWith(`${publicRoot}${sep}`)) return new Response("Forbidden", { status: 403 })
      response = await net.fetch(pathToFileURL(file).href)
    }
    const headers = new Headers(response.headers)
    if (mobile && !url.pathname.startsWith("/api/") && !response.ok) return new Response("Not found", { status: 404 })
    if (mobile && !url.pathname.startsWith("/api/")) headers.set("Content-Security-Policy", "frame-ancestors 'none'")
    headers.set("Cross-Origin-Opener-Policy", "same-origin")
    headers.set("Cross-Origin-Embedder-Policy", "require-corp")
    headers.set("Cross-Origin-Resource-Policy", "same-origin")
    return new Response(response.body, { status: response.status, headers })
  }
  const attachSession = session => {
    const target = session?.protocol ?? protocol
    if (!protocols.has(target)) { target.handle("ai-hub", request => handle(request)); protocols.add(target) }
  }
  const mobile = options.mobileOrigin
    ? await startMobileBridge(options.mobileOrigin, Number(process.env.AI_HUB_MOBILE_PORT ?? 4319), request => handle(request, true))
    : undefined
  if (options.registerDefault !== false) attachSession()
  return { attachSession, mobile, async dispose() {
    await mobile?.dispose()
    for (const target of protocols) target.unhandle("ai-hub")
    await application.dispose()
  } }
}
