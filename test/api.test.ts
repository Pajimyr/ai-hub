import * as native from "../src/server/harness.ts"
import { mkdtemp, rm, readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Layer } from "effect"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { createNextApi } from "../src/server/next-api.ts"
import { getApplication } from "../src/server/runtime.ts"
import { readdir } from "node:fs/promises"
import { resolve, relative } from "node:path"
import { Providers } from "../src/server/providers/index.ts"
import { claudeProvider } from "../src/server/providers/claude.ts"
import { codexProvider } from "../src/server/providers/codex.ts"
import { demoProvider } from "../src/server/providers/demo.ts"
import type { ServerEvent, Thread } from "../src/shared/schema.ts"

let directory: string
let app: ReturnType<typeof createNextApi> & { handler: (request: Request) => Promise<Response> }
const shared = globalThis as typeof globalThis & { aiHubApplication?: ReturnType<typeof getApplication> }
const previous = shared.aiHubApplication
const routes: Array<{ pattern: RegExp; names: string[]; handlers: Record<string, (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>> }> = []
const loadRoutes = async (routeDirectory: string) => {
  for (const entry of await readdir(routeDirectory, { withFileTypes: true })) {
    const path = resolve(routeDirectory, entry.name)
    if (entry.isDirectory()) await loadRoutes(path)
    else if (entry.name === "route.ts") {
      const names: string[] = []
      const route = relative(resolve("src/app"), routeDirectory).replaceAll("\\", "/")
      const pattern = new RegExp(`^/${route.replace(/\[([^\]]+)\]/g, (_, name: string) => { names.push(name); return "([^/]+)" })}$`)
      routes.push({ pattern, names, handlers: await import(path) })
    }
  }
}
const origin = "http://127.0.0.1:4317"
const providers = Layer.succeed(Providers, {
  claude: claudeProvider(false, []), codex: codexProvider(false, []), demo: demoProvider
})

const request = (path: string, method = "GET", body?: unknown, authenticated = true) => app.handler(new Request(`${origin}${path}`, {
  method,
  headers: { host: "127.0.0.1:4317", origin, ...(authenticated ? { cookie: "aihub_token=test" } : {}), "content-type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body)
}))

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "ai-hub-api-"))
  const api = createNextApi(directory, "test", providers)
  shared.aiHubApplication = Promise.resolve(api)
  await loadRoutes(resolve("src/app/api"))
  app = { ...api, async handler(incoming) {
    for (const route of routes) {
      const match = route.pattern.exec(new URL(incoming.url).pathname)
      if (!match) continue
      const handler = route.handlers[incoming.method]
      if (!handler) return new Response(null, { status: 405 })
      const params = Object.fromEntries(route.names.map((name, index) => [name, decodeURIComponent(match[index + 1]!)]))
      return handler(incoming, { params: Promise.resolve(params) })
    }
    return new Response(null, { status: 404 })
  } }
  await app.ready()
})
afterAll(async () => {
  shared.aiHubApplication = previous
  await app.dispose()
  await rm(directory, { recursive: true, force: true })
})

/** Read the real SSE stream, including events emitted by the restored demo provider. */
const events = async () => {
  const response = await request("/api/events")
  const reader = response.body!.getReader()
  let pending = ""
  const decoder = new TextDecoder()
  const next = async (predicate: (event: ServerEvent) => boolean): Promise<ServerEvent> => {
    for (;;) {
      const end = pending.indexOf("\n\n")
      if (end < 0) {
        const chunk = await reader.read()
        if (chunk.done) throw new Error("SSE closed before the expected event")
        pending += decoder.decode(chunk.value, { stream: true })
        continue
      }
      const line = pending.slice(0, end)
      pending = pending.slice(end + 2)
      if (!line.startsWith("data: ")) continue
      const event = JSON.parse(line.slice(6)) as ServerEvent
      if (predicate(event)) return event
    }
  }
  return { next, close: () => reader.cancel() }
}

describe("native Next.js API route handlers", () => {
  it("keeps authentication, token login and the original origin guard", async () => {
    expect((await request("/api/ping", "GET", undefined, false)).status).toBe(401)
    const login = await request("/api/login?token=test", "GET", undefined, false)
    expect(login.status).toBe(303)
    expect(login.headers.get("set-cookie")).toContain("aihub_token=test")
    expect(login.headers.get("location")).toBe("/")
    const forbidden = await app.handler(new Request(`${origin}/api/threads`, {
      method: "POST", headers: { host: "127.0.0.1:4317", origin: "https://example.com", cookie: "aihub_token=test", "content-type": "application/json" }, body: "{}"
    }))
    expect(forbidden.status).toBe(403)
  })

  it("creates threads, streams real demo replies and saves them on disk", async () => {
    const response = await request("/api/threads", "POST", { provider: "demo", model: "demo-fast" })
    expect(response.status).toBe(200)
    const thread = await response.json() as Thread
    const stream = await events()
    try {
      await stream.next((event) => event.type === "snapshot")
      expect((await request(`/api/threads/${thread.id}/messages`, "POST", { text: "Ahoj", attachments: [] })).status).toBe(200)
      const final = await stream.next((event) => event.type === "thread" && event.thread.id === thread.id && event.thread.messages.at(-1)?.status === "done")
      expect(final.type === "thread" && final.thread.messages.at(-1)?.text).toContain("demo")
      // Saving settings is serialized behind the completed turn's save.
      await request(`/api/threads/${thread.id}`, "PATCH", { title: "Uložená konverzace" })
      const saved = JSON.parse(await readFile(join(directory, "data.json"), "utf8"))
      expect(saved.threads.find((entry: Thread) => entry.id === thread.id).title).toBe("Uložená konverzace")
    } finally { await stream.close() }
  })

  it("stores and downloads actual attachments through the native streaming response", async () => {
    const thread = await (await request("/api/threads", "POST", { provider: "demo", model: "demo-fast" })).json() as Thread
    const uploaded = await request(`/api/threads/${thread.id}/attachments`, "POST", { name: "poznamka.txt", data: Buffer.from("Obsah přílohy").toString("base64") })
    expect(uploaded.status).toBe(200)
    const attachment = await uploaded.json() as { id: string }
    const downloaded = await request(`/api/threads/${thread.id}/attachments/${attachment.id}`)
    expect(downloaded.status).toBe(200)
    expect(await downloaded.text()).toBe("Obsah přílohy")
  })

  it("runs the original approval flow and resumes the blocked turn", async () => {
    const thread = await (await request("/api/threads", "POST", { provider: "demo", model: "demo-fast" })).json() as Thread
    const stream = await events()
    try {
      await stream.next((event) => event.type === "snapshot")
      await request(`/api/threads/${thread.id}/messages`, "POST", { text: "/tool" })
      const asked = await stream.next((event) => event.type === "approvals" && event.threadId === thread.id && event.approvals.length > 0)
      if (asked.type !== "approvals") throw new Error("Expected approvals")
      const approval = asked.approvals[0]!
      expect(approval.title).toBe("Demo chce spustit příkaz")
      expect((await request(`/api/threads/${thread.id}/approvals/${approval.id}`, "POST", { behavior: "allow" })).status).toBe(200)
      await stream.next((event) => event.type === "thread" && event.thread.id === thread.id && event.thread.messages.at(-1)?.status === "done")
    } finally { await stream.close() }
  })
  it("preserves validation, project management and the remaining thread endpoints", async () => {
    expect((await request("/api/login?token=wrong", "GET", undefined, false)).status).toBe(401)
    expect((await request("/api/threads", "POST", { provider: "unknown" })).status).toBe(400)
    expect((await request("/api/commands?provider=unknown")).status).toBe(400)
    expect((await request(`/api/commands?provider=demo&cwd=${encodeURIComponent(directory)}`)).status).toBe(200)
    expect((await request(`/api/folders?path=${encodeURIComponent(directory)}`)).status).toBe(200)
    const projectResponse = await request("/api/projects", "POST", { path: directory })
    expect(projectResponse.status).toBe(200)
    const project = await projectResponse.json() as { id: string }
    expect((await request(`/api/projects/${project.id}`, "PATCH", { name: "Test" })).status).toBe(200)
    const thread = await (await request("/api/threads", "POST", { provider: "demo", model: "demo-fast", projectId: project.id })).json() as Thread
    expect((await request(`/api/threads/${thread.id}/interrupt`, "POST", {})).status).toBe(200)
    expect((await request(`/api/threads/${thread.id}/attachments/missing`)).status).toBe(404)
    expect((await request(`/api/threads/${thread.id}/attachments/missing/preview`)).status).toBe(404)
    expect((await request("/api/settings", "PUT", { defaultProvider: "demo", defaultModel: "demo-fast", defaultMode: "ask", systemPrompt: "", sendKey: "enter", theme: "dark" })).status).toBe(200)
    expect((await request(`/api/threads/${thread.id}`, "DELETE", {})).status).toBe(200)
    expect((await request(`/api/projects/${project.id}`, "DELETE", {})).status).toBe(200)
  })

  it("authenticates and validates harness controls and rejects unsupported commands", async () => {
    const thread = await (await request("/api/threads", "POST", { provider: "demo", model: "demo-fast" })).json() as Thread
    const path = `/api/threads/${thread.id}/harness`
    expect((await request(path, "GET", undefined, false)).status).toBe(401)
    expect(await (await request(path)).json()).toMatchObject({ available: true, capabilities: {} })
    expect((await request(`${path}?section=invalid`)).status).toBe(400)
    expect((await request(`${path}?sessionId=../secret`)).status).toBe(400)
    expect((await request(`${path}?section=sessions`)).status).toBe(409)
    expect((await request(path, "POST", { action: "runTurn", message: "hello" })).status).toBe(409)
    expect((await request(path, "POST", { action: "forkSession" })).status).toBe(400)
    expect((await request("/api/threads/missing/harness")).status).toBe(404)
  })

  it("resumes and forks into persisted threads without replacing the source conversation", async () => {
    const caps = vi.spyOn(native, "harnessCapabilities").mockReturnValue({ resumeSession: true, forkSession: true, sessionHistory: true })
    const history = vi.spyOn(native, "nativeHistory").mockResolvedValue([{ id: "old", role: "user", text: "Native history" }])
    const fork = vi.spyOn(native, "forkNativeSession").mockResolvedValue("forked-session")
    try {
      const source = await (await request("/api/threads", "POST", { provider: "demo", model: "demo-fast" })).json() as Thread
      const path = `/api/threads/${source.id}/harness`
      expect((await request(path, "POST", { action: "resumeSession", sessionId: "../invalid" })).status).toBe(400)
      for (const action of ["resumeSession", "forkSession"]) {
        const response = await request(path, "POST", { action, sessionId: "native-session" })
        expect(response.status).toBe(200)
        const { thread } = await response.json() as { thread: Thread }
        expect(thread.id).not.toBe(source.id)
        expect(thread.cwd).toBe(source.cwd)
        expect(thread.session?.id).toBe(action === "forkSession" ? "forked-session" : "native-session")
        expect(thread.messages[0]?.text).toBe("Native history")
        const saved = JSON.parse(await readFile(join(directory, "data.json"), "utf8")) as { threads: Thread[] }
        expect(saved.threads.find((entry) => entry.id === source.id)?.messages).toEqual([])
        expect(saved.threads.some((entry) => entry.id === thread.id)).toBe(true)
      }
      expect(history).toHaveBeenCalledWith("demo", source.cwd, "native-session")
      expect(fork).toHaveBeenCalledWith("demo", source.cwd, "native-session")
    } finally { caps.mockRestore(); history.mockRestore(); fork.mockRestore() }
  })

})
