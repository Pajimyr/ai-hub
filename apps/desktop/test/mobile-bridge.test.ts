import { createRequire } from "node:module"
import { describe, expect, it, vi } from "vitest"

const require = createRequire(import.meta.url)
const { mobileHandler, mobileOrigin } = require("../electron/mobile-bridge.cjs") as {
  mobileOrigin(value: string): URL
  mobileHandler(origin: URL, token: string, serve: (request: Request) => Promise<Response>): (request: Request) => Promise<Response>
}

const origin = "https://hub.example.org"
const address = (path: string) => new URL(path, origin)
const token = "test-token"
const host = { host: "hub.example.org" }
const authorization = { authorization: `Bearer ${token}` }
const cookie = { cookie: `__Host-aihub_mobile=${token}` }
const setup = () => {
  const serve = vi.fn(async (_request: Request) => new Response("ok"))
  return { serve, handle: mobileHandler(mobileOrigin(origin), token, serve) }
}

describe("Electron mobile bridge", () => {
  it("accepts only a configured HTTPS origin", () => {
    expect(() => mobileOrigin("http://hub.example.org")).toThrow()
    expect(() => mobileOrigin(`${origin}/prefix`)).toThrow()
  })

  it("pairs the browser without exposing the token in the URL", async () => {
    const { handle } = setup()
    const result = await handle(new Request(address("/mobile/connect?workspace=shared&thread=t1"), {
      headers: { ...host, ...authorization },
    }))
    expect(result.status).toBe(303)
    expect(result.headers.get("location")).toBe("/mobile/app?workspace=shared#t1")
    expect(result.headers.get("set-cookie")).toContain("Path=/; Secure; HttpOnly; SameSite=Strict")
  })

  it("requires authentication and rejects requests for other hosts and origins", async () => {
    const { serve, handle } = setup()
    expect((await handle(new Request(address("/api/events"), { headers: host }))).status).toBe(401)
    expect((await handle(new Request(address("/api/events"), {
      headers: { ...authorization, host: "other.example.org" },
    }))).status).toBe(403)
    expect((await handle(new Request(address("/api/events"), {
      headers: { ...host, ...cookie, origin: "https://other.example.org" },
    }))).status).toBe(403)
    expect(serve).not.toHaveBeenCalled()
  })

  it("blocks identity and internal credentials and forwards authenticated payloads", async () => {
    const { serve, handle } = setup()
    expect((await handle(new Request(address("/api/identity/open"), { headers: { ...host, ...authorization } }))).status).toBe(404)
    expect((await handle(new Request(address("/api/browser/mcp"), { headers: { ...host, ...authorization } }))).status).toBe(404)
    expect((await handle(new Request(address("/api/threads"), { method: "POST", headers: { ...host, ...cookie } }))).status).toBe(403)
    const result = await handle(new Request(address("/api/threads"), {
      method: "POST", headers: { ...host, ...authorization, "content-type": "application/json" }, body: "{}",
    }))
    expect(result.status).toBe(200)
    const forwarded = serve.mock.calls[0]?.[0]
    expect(forwarded?.headers.get("authorization")).toBeNull()
    expect(await forwarded?.json()).toEqual({})
  })
})
