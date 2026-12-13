const { join, resolve, sep } = require("node:path")
const { pathToFileURL } = require("node:url")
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
  const handle = async (request) => {
    const url = new URL(request.url)
    if (!exports.isLocalApp(url.href)) return new Response("Forbidden", { status: 403 })
    let response
    if (url.pathname.startsWith("/api/")) response = await application.handle(request)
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
  return { attachSession, async dispose() {
    for (const target of protocols) target.unhandle("ai-hub")
    await application.dispose()
  } }
}
