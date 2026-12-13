import { createServer } from "node:http"
import { once } from "node:events"
import { afterAll, beforeAll, expect, it, vi } from "vitest"
import { ThreadBrowsers, browserUrl } from "../src/server/browser/service.ts"
import { BrowserMcp } from "../src/server/browser/mcp.ts"
import type { TurnRequest } from "../src/server/harness/types.ts"

const html = `<!doctype html><title>Browser fixture</title><label>Name<input id="name"></label><input type="password" value="hidden-password"><button onclick="this.textContent='Clicked';localStorage.setItem('test','thread-one')">Click me</button>`
const server = createServer((_request, response) => { response.setHeader("content-type", "text/html"); response.end(html) })
let origin: string
const browsers = new ThreadBrowsers()
const mcp = new BrowserMcp(browsers)
const ask = vi.fn<TurnRequest["ask"]>().mockResolvedValue({ behavior: "allow" })
const turn = (mode: TurnRequest["mode"]): TurnRequest => ({ threadId: "one", model: "default", mode, effort: undefined, prompt: "", instructions: "", files: [], resume: undefined, cwd: "/tmp", signal: new AbortController().signal, ask, emit: () => {} })
beforeAll(async () => {
  vi.stubEnv("AI_HUB_BROWSER_NO_SANDBOX", "1")
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("Missing fixture address")
  origin = `http://127.0.0.1:${address.port}`
})
afterAll(async () => { await browsers.dispose(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); vi.unstubAllEnvs() })

it("runs a real Chromium page with navigation, snapshot, input, screenshots and isolated thread storage", async () => {
  await browsers.action("workspace", "one", { action: "open", url: origin })
  expect(browsers.state("workspace", "one")).toMatchObject({ open: true, url: `${origin}/`, title: "Browser fixture" })
  const snapshot = await browsers.action("workspace", "one", { action: "snapshot" })
  expect(snapshot).toContain('button "Click me"')
  expect(snapshot).not.toContain("hidden-password")
  await browsers.action("workspace", "one", { action: "fill", selector: "#name", text: "Tomáš" })
  await browsers.action("workspace", "one", { action: "click", selector: "role=button[name='Click me']" })
  expect(await browsers.action("workspace", "one", { action: "evaluate", expression: "document.querySelector('#name').value" })).toBe("Tomáš")
  expect(await browsers.action("workspace", "one", { action: "snapshot" })).toContain('button "Clicked"')
  const image = await browsers.action("workspace", "one", { action: "screenshot" })
  expect(Buffer.from(String(image), "base64").subarray(0, 2).toString("hex")).toBe("ffd8")
  for (const [workspace, thread] of [["workspace", "two"], ["other-workspace", "one"]]) {
    await browsers.action(workspace!, thread!, { action: "open", url: origin })
    expect(await browsers.action(workspace!, thread!, { action: "evaluate", expression: "localStorage.getItem('test')" })).toBeNull()
    await browsers.close(workspace!, thread!)
  }
  await browsers.close("workspace", "two")
  expect(browsers.state("workspace", "one").open).toBe(true)
  await expect(browsers.action("workspace", "one", { action: "navigate", url: "file:///etc/passwd" })).rejects.toThrow("HTTP")
}, 30_000)

it("implements MCP initialization, tool discovery, permission checks and turn capability revocation", async () => {
  let credential = ""
  const call = (method: string, params: unknown = {}, token = credential) => mcp.handle(new Request(`${origin}/api/browser/mcp`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }))
  await mcp.turn("workspace", turn("plan"), () => true, async request => {
    credential = request.browserMcp!.token
    expect(request.instructions).toContain("ai_hub_browser")
    expect((await (await call("initialize", { protocolVersion: "2025-03-26" })).json()).result.protocolVersion).toBe("2025-03-26")
    expect((await (await call("tools/list")).json()).result.tools).toEqual(expect.arrayContaining([expect.objectContaining({ name: "browser_open" })]))
    expect((await call("tools/list", {}, "wrong-token")).status).toBe(401)
    expect((await (await call("tools/call", { name: "browser_click", arguments: { selector: "button" } })).json()).result.isError).toBe(true)
    expect((await (await call("tools/call", { name: "browser_snapshot", arguments: {} })).json()).result.content[0].text).toContain("Clicked")
  })
  expect((await call("tools/list")).status).toBe(401)
  const controller = new AbortController()
  await mcp.turn("workspace", { ...turn("ask"), signal: controller.signal }, () => true, async request => {
    credential = request.browserMcp!.token
    ask.mockResolvedValueOnce({ behavior: "deny" })
    expect((await (await call("tools/call", { name: "browser_fill", arguments: { selector: "#name", text: "Denied" } })).json()).result.isError).toBe(true)
    expect(ask).toHaveBeenCalled()
    expect(await browsers.action("workspace", "one", { action: "evaluate", expression: "document.querySelector('#name').value" })).toBe("Tomáš")
    const forged = await mcp.handle(new Request(`${origin}/api/browser/mcp`, { headers: { origin: "https://evil.test", authorization: `Bearer ${credential}` } }))
    expect(forged.status).toBe(403)
    controller.abort()
    expect((await call("tools/list")).status).toBe(401)
  })
}, 15_000)

it("rejects unsafe URLs and credentials in URLs", () => {
  expect(browserUrl("localhost:3000")).toBe("http://localhost:3000/")
  expect(() => browserUrl("https://user:pass@example.com")).toThrow()
  expect(() => browserUrl("file:///tmp/test.html")).toThrow()
})


it("streams lossless HiDPI frames promptly after manual pointer input and releases capture on cancel", async () => {
  await browsers.action("workspace", "stream", { action: "open", url: origin })
  await browsers.action("workspace", "stream", { action: "resize", width: 640, height: 480 })
  const reader = browsers.frames("workspace", "stream").getReader()
  const next = async () => {
    const result = await reader.read()
    if (!result.value) throw new Error("Missing frame")
    const frame = JSON.parse(new TextDecoder().decode(result.value).slice(6))
    const png = Buffer.from(frame.image, "base64")
    expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a")
    return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) }
  }
  try {
    let resolution = await next()
    while (resolution.width !== 1280) resolution = await next()
    console.log("stream resolution", resolution)
    expect(resolution).toEqual({ width: 1280, height: 960 })

    const started = performance.now()
    await browsers.action("workspace", "stream", { action: "pointer", phase: "down", x: 30, y: 15 })
    await browsers.action("workspace", "stream", { action: "pointer", phase: "up", x: 30, y: 15 })
    await browsers.action("workspace", "stream", { action: "type", text: "Instant" })
    await next()
    const elapsed = performance.now() - started
    console.log("input to frame ms", Math.round(elapsed))
    expect(elapsed).toBeLessThan(500)
    expect(await browsers.action("workspace", "stream", { action: "evaluate", expression: "document.querySelector('#name').value" })).toBe("Instant")
    await browsers.action("workspace", "stream", { action: "evaluate", expression: "document.addEventListener('mousemove', event => { document.body.dataset.drag = String(event.buttons) })" })
    await browsers.action("workspace", "stream", { action: "pointer", phase: "down", x: 10, y: 80 })
    await browsers.action("workspace", "stream", { action: "pointer", phase: "move", x: 100, y: 90 })
    expect(await browsers.action("workspace", "stream", { action: "evaluate", expression: "document.body.dataset.drag" })).toBe("1")
    await browsers.action("workspace", "stream", { action: "pointer", phase: "up", x: 100, y: 90 })
  } finally { await reader.cancel(); await browsers.close("workspace", "stream") }
}, 15_000)
