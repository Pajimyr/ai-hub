const { createServer } = require("node:http")
const { randomBytes, timingSafeEqual } = require("node:crypto")
const { Readable } = require("node:stream")
const { pipeline } = require("node:stream/promises")

const cookieName = "__Host-aihub_mobile"
const unauthorized = () => Response.json({ error: "Mobilní přístup vyžaduje platný párovací kód." }, { status: 401 })

function mobileOrigin(value) {
  const url = new URL(value)
  if (url.protocol !== "https:" || url.origin !== value) {
    throw new Error("AI_HUB_MOBILE_ORIGIN musí být HTTPS origin bez cesty a koncového lomítka.")
  }
  return url
}

function mobileHandler(origin, token, serve) {
  const secret = Buffer.from(token)
  const valid = value => {
    if (!value) return false
    const input = Buffer.from(value)
    return input.length === secret.length && timingSafeEqual(input, secret)
  }
  return async request => {
    const url = new URL(request.url)
    const source = request.headers.get("origin")
    const safeMethod = request.method === "GET" || request.method === "HEAD"
    if (url.origin !== origin.origin || request.headers.get("host") !== origin.host ||
      (source && source !== origin.origin) || request.headers.get("sec-fetch-site") === "cross-site") {
      return new Response("Forbidden", { status: 403 })
    }

    const bearer = request.headers.get("authorization")?.match(/^Bearer (\S+)$/)?.[1]
    const cookie = request.headers.get("cookie")?.split(/;\s*/).find(value => value.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1)
    if (!valid(bearer) && !valid(cookie)) return unauthorized()
    if (!safeMethod && !valid(bearer) && source !== origin.origin) {
      return new Response("Forbidden", { status: 403 })
    }

    if (url.pathname === "/mobile/connect" && request.method === "GET") {
      if (!valid(bearer)) return unauthorized()
      // The token travels in the initial request header and never enters a URL.
      const target = new URL("/mobile/app", origin)
      const workspace = url.searchParams.get("workspace")
      if (workspace) target.searchParams.set("workspace", workspace)
      const thread = url.searchParams.get("thread")
      if (thread) target.hash = encodeURIComponent(thread)
      return new Response(null, {
        status: 303,
        headers: {
          location: target.pathname + target.search + target.hash,
          "set-cookie": `${cookieName}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict`
        }
      })
    }

    if (url.pathname.startsWith("/api/identity/") || url.pathname === "/api/browser/mcp" || url.pathname === "/api/login") {
      return new Response("Not found", { status: 404 })
    }
    const headers = new Headers(request.headers)
    headers.delete("authorization")
    headers.delete("cookie")
    return serve(new Request(request, { headers }))
  }
}

async function startMobileBridge(configuredOrigin, port, serve) {
  const origin = mobileOrigin(configuredOrigin)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Neplatný AI_HUB_MOBILE_PORT.")
  const token = randomBytes(32).toString("base64url")
  const handle = mobileHandler(origin, token, serve)
  const server = createServer(async (req, res) => {
    const abort = new AbortController()
    res.on("close", () => abort.abort())
    try {
      if (!req.url?.startsWith("/") || req.url.startsWith("//")) {
        res.writeHead(400).end()
        return
      }
      const body = req.method === "GET" || req.method === "HEAD" ? undefined : Readable.toWeb(req)
      const response = await handle(new Request(origin.origin + req.url, {
        method: req.method,
        headers: req.headers,
        body,
        duplex: "half",
        signal: abort.signal
      }))
      for (const [name, value] of response.headers) res.setHeader(name, value)
      res.setHeader("Cache-Control", "no-store")
      res.setHeader("Referrer-Policy", "no-referrer")
      res.writeHead(response.status)
      if (response.body) await pipeline(Readable.fromWeb(response.body), res)
      else res.end()
    } catch {
      if (!abort.signal.aborted) {
        if (res.headersSent) res.destroy()
        else res.writeHead(500).end("Mobilní připojení selhalo.")
      }
    }
  })
  await new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(port, "127.0.0.1", resolve)
  })
  return {
    token,
    async dispose() {
      const closed = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
      server.closeAllConnections()
      await closed
    }
  }
}

module.exports = { mobileOrigin, mobileHandler, startMobileBridge }
