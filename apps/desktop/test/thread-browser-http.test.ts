import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Layer } from "effect"
import { expect, it, vi } from "vitest"
import { createApplication } from "../src/server/application.ts"
import { HarnessRuntime } from "../src/server/harness/index.ts"
import type { TurnRequest } from "../src/server/harness/types.ts"
import { fixtureRuntime } from "./fixtures/harness.ts"

it("binds browser HTTP access to an existing authenticated workspace thread and injects MCP through a local worker", async () => {
  vi.stubEnv("AI_HUB_BROWSER_NO_SANDBOX", "1")
  const dir = await mkdtemp(join(tmpdir(), "ai-hub-browser-http-"))
  let captured: TurnRequest | undefined
  let received!: () => void
  const execution = new Promise<void>(resolve => { received = resolve })
  const app = createApplication(dir, "owner-token", Layer.succeed(HarnessRuntime, {
    ...fixtureRuntime,
    execute: async (_provider, request) => {
      captured = request
      request.emit({ type: "completed" })
      received()
    }
  }))
  const request = (path: string, body?: unknown, cookie = "owner-token", method = body ? "POST" : "GET") => app.handle(new Request(`http://127.0.0.1${path}`, {
    method, headers: { host: "127.0.0.1", cookie: `aihub_token=${cookie}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {})
  }))
  try {
    const thread = await (await request("/api/threads", { provider: "claude", model: "default" })).json()
    const path = `/api/threads/${thread.id}/browser`
    expect((await request(path, undefined, "wrong-token")).status).toBe(401)
    expect((await request("/api/threads/missing/browser")).status).toBe(404)
    expect(await (await request(path)).json()).toMatchObject({ state: { open: false } })
    expect((await request(path, { action: "open" })).status).toBe(200)
    expect(await (await request(path)).json()).toMatchObject({ state: { open: true } })
    expect((await request(`${path}?workspace=missing`)).status).toBeGreaterThanOrEqual(400)
    expect((await request(`${path}?stream=1`, undefined, "wrong-token")).status).toBe(401)
    expect((await request(`/api/threads/missing/browser?stream=1`)).status).toBe(404)
    const stream = await request(`${path}?stream=1`)
    expect(stream.headers.get("content-type")).toContain("text/event-stream")
    const reader = stream.body!.getReader()
    const first = await reader.read()
    expect(new TextDecoder().decode(first.value)).toContain('"image":')
    await reader.cancel()
    const frame = await (await request(`${path}?frame=1`)).json()
    expect(frame.image).toBeTypeOf("string")
    expect((await request(`/api/threads/${thread.id}/messages`, { text: "Use browser", attachments: [] })).status).toBe(200)
    await execution
    expect(captured?.browserMcp?.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/api\/browser\/mcp$/)
    expect(captured?.browserMcp?.token).toMatch(/^[a-f0-9]{64}$/)
    expect(captured?.instructions).toContain("shared live with the user")
    const view = await (await request("/api/workspaces")).json()
    expect(JSON.stringify(view)).not.toContain(captured!.browserMcp!.token)
    expect((await request(`/api/threads/${thread.id}`, undefined, "owner-token", "DELETE")).status).toBe(200)
    expect((await request(path)).status).toBe(404)
  } finally { await app.dispose(); await rm(dir, { recursive: true, force: true }); vi.unstubAllEnvs() }
}, 20_000)
