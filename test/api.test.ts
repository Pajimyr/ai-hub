import { mkdtemp, rm, readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Layer } from "effect"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createApplication } from "../src/server/application.ts"
import { Providers } from "../src/server/providers/index.ts"
import { claudeProvider } from "../src/server/providers/claude.ts"
import { codexProvider } from "../src/server/providers/codex.ts"
import { demoProvider } from "../src/server/providers/demo.ts"
import type { ServerEvent, Thread } from "../src/shared/schema.ts"

let directory: string
let app: ReturnType<typeof createApplication>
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
  app = createApplication(directory, "test", providers)
  await app.ready()
})
afterAll(async () => {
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

describe("restored backend inside Next.js", () => {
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

  it("stores and downloads actual attachments through the Effect file response", async () => {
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
})
