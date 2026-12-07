import * as database from "../src/server/database.ts"
import { createConnection } from "mysql2/promise"
import { createHash, createPublicKey, verify, randomUUID } from "node:crypto"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect, Layer, Stream } from "effect"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ProjectionCatalog, ProjectionExport, ProjectionManifest } from "../src/shared/local-first.ts"
import { sanitizeMcp, sanitizeRelayUrl, sanitizeSkill, sanitizeThread } from "../src/shared/local-first.ts"
import type { AppData, ServerEvent, Thread } from "../src/shared/schema.ts"
import type { ResourceConfig, Workspace } from "../src/shared/workspaces.ts"
import { createApplication } from "../src/server/application.ts"
import { readDocument, writeDocument } from "../src/server/database.ts"
import { HarnessRuntime } from "../src/server/harness/index.ts"
import { ProjectionStore } from "../src/server/local-first.ts"
import { defaultSettings, Store } from "../src/server/store.ts"
import { WorkspaceHub } from "../src/server/workspaces/hub.ts"
import { fixtureRuntime } from "./fixtures/harness.ts"

type Snapshot = Extract<ServerEvent, { type: "snapshot" }>
const directories: string[] = [], applications: ReturnType<typeof createApplication>[] = []
const directory = () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-projection-"))
  directories.push(dir)
  return dir
}
afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  for (const app of applications.splice(0)) await app.dispose()
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const sourceThread = (id = "thread"): Thread => ({
  id, title: "Completed history", provider: "claude", model: "default", mode: "ask",
  cwd: "/private/backend/root", createdAt: 1, updatedAt: 4, pinnedAt: 2, pinnedOrder: 1,
  projectId: "project", effort: "high", returnedAt: 3,
  session: { provider: "claude", id: "private-native-session", cwd: "/private/session/root" },
  messages: [
    { id: "question", role: "user", text: "Keep the complete question", status: "done", createdAt: 1,
      attachments: [{ id: "file", name: "input.txt", mime: "text/plain", size: 23 }],
      issues: [{ number: 12, title: "Issue", url: "https://github.com/example/repo/issues/12" }] },
    { id: "answer", role: "assistant", text: "Keep the complete answer", status: "done", createdAt: 2,
      provider: "claude", model: "default", durationMs: 42, effort: "high",
      usage: { input: 5, cached: 2, output: 9 },
      parts: [{ type: "text", text: "Keep ordered text" }, { type: "tool", id: "tool", name: "Read", summary: "Read input", status: "done", detail: "Tool details", output: "Complete tool output" }] },
    { id: "partial", role: "assistant", text: "Uncommitted streaming token", status: "streaming", createdAt: 4 }
  ]
})
const snapshot = (threads = [sourceThread()]): Snapshot => ({
  type: "snapshot", threads, settings: { ...defaultSettings, systemPrompt: "private execution instructions", defaultEffort: "high", palette: "B" },
  projects: [{ id: "project", name: "Logical project", path: "/private/project", createdAt: 1, pinnedAt: 2, archivedAt: 3, missing: false }],
  harnesses: [], approvals: {}
})
const resources = (): ResourceConfig => ({
  maxMode: "full", sources: ["https://github.com/example/skills"],
  mcps: [
    { name: "safe", url: "https://mcp.example.com/" },
    { name: "private", url: "https://user:mcp-password@mcp.example.com/tool?key=mcp-query#secret" }
  ],
  skills: [{ name: "safe", source: "https://github.com/example/skills", revision: "revision", content: "private skill instructions", files: { "SKILL.md": "private skill file" }, executables: ["private-command"] }]
})
const manifest = (result: ProjectionExport): ProjectionManifest => JSON.parse(result.manifest.payload)
const threadObject = (result: ProjectionExport, id = "thread"): Thread => JSON.parse(result.objects[manifest(result).threads[id]!]!)
const catalogObject = (result: ProjectionExport): ProjectionCatalog => JSON.parse(result.objects[manifest(result).catalog]!)
const authentic = (result: ProjectionExport, payload = result.manifest.payload) => verify(
  null, Buffer.from(payload), createPublicKey({ key: Buffer.from(result.publicKey, "base64"), format: "der", type: "spki" }), Buffer.from(result.manifest.signature, "base64")
)

describe("signed backend projections", () => {
  it("signs exact scoped manifests, authenticates content digests, and detects tampering", async () => {
    const store = new ProjectionStore(directory())
    const result = await store.export(snapshot(), resources(), { workspaceId: "local", accountId: "owner" })
    expect(authentic(result)).toBe(true)
    expect(Object.keys(manifest(result))).toEqual(["version", "installationId", "workspaceId", "accountId", "issuedAt", "threads", "catalog"])
    expect(manifest(result)).toMatchObject({ version: 1, workspaceId: "local", accountId: "owner" })
    for (const [hash, content] of Object.entries(result.objects)) expect(createHash("sha256").update(content).digest("hex")).toBe(hash)
    expect(authentic(result, JSON.stringify({ ...manifest(result), workspaceId: "another" }))).toBe(false)
    expect(authentic(result, JSON.stringify({ ...manifest(result), accountId: "another" }))).toBe(false)
    const hash = manifest(result).threads.thread!
    expect(createHash("sha256").update(result.objects[hash]! + " ").digest("hex")).not.toBe(hash)
    expect(JSON.stringify(result)).not.toContain(store.disk.value.privateKey)
    const other = await store.export(snapshot(), resources(), { workspaceId: "local", accountId: "member" })
    expect(authentic(other)).toBe(true)
    expect(other.manifest).not.toEqual(result.manifest)
    expect(other.publicKey).toBe(result.publicKey)
  })

  it("preserves completed history and metadata while removing paths, sessions, streaming and arbitrary SDK fields", async () => {
    const dirty = JSON.parse(JSON.stringify(snapshot()))
    dirty.token = "account-secret"
    dirty.approvals = { thread: [{ detail: "approval-secret" }] }
    dirty.harnesses = [{ environment: { API_KEY: "provider-secret" } }]
    dirty.settings.sdk = { token: "settings-secret" }
    dirty.projects[0].environment = { token: "project-secret" }
    const thread = dirty.threads[0]
    thread.sdk = { apiKey: "sdk-secret" }
    thread.messages[0].attachments[0].data = "attachment-bytes"
    thread.messages[0].attachments[0].path = "/private/attachment"
    thread.messages[0].issues[0].token = "issue-secret"
    thread.messages[1].parts[1].request = { token: "tool-secret" }
    thread.messages[1].usage.sdk = "usage-secret"
    thread.messages[1].sessionId = "message-session-secret"
    const source = JSON.stringify(dirty)
    const result = await new ProjectionStore(directory()).export(dirty, resources(), { workspaceId: "local", accountId: "owner" })
    expect(threadObject(result)).toEqual({ ...sanitizeThread(sourceThread()), cwd: "" })
    expect(threadObject(result).messages).toHaveLength(2)
    expect(threadObject(result).messages[1]?.parts?.[1]).toMatchObject({ output: "Complete tool output", detail: "Tool details" })
    expect(catalogObject(result)).toEqual({
      settings: { ...defaultSettings, defaultEffort: "high", palette: "B", systemPrompt: "" },
      projects: [{ id: "project", name: "Logical project", path: "", missing: true, createdAt: 1, pinnedAt: 2, archivedAt: 3 }],
      mcps: [{ name: "private", requiresLocalConfiguration: true }, { name: "safe", url: "https://mcp.example.com/", requiresLocalConfiguration: false }],
      skills: [{ name: "safe", source: "https://github.com/example/skills", revision: "revision" }]
    })
    expect(JSON.stringify(result)).not.toMatch(/\/private\/|secret|private execution|private skill|attachment-bytes|Uncommitted streaming token/)
    expect(JSON.stringify(dirty)).toBe(source)
  })

  it("keeps unchanged exports stable, reuses unchanged objects, and resumes monotonic revisions after restart and clock rollback", async () => {
    const dir = directory(), store = new ProjectionStore(dir), data = snapshot([sourceThread(), sourceThread("second")])
    const scope = { workspaceId: "local", accountId: "owner" }
    const first = await store.export(data, resources(), scope)
    expect(await store.export(data, resources(), scope)).toEqual(first)
    expect(store.disk.value.sequence).toBe(1)
    const streamed: Snapshot = { ...data, approvals: { thread: [{ id: "approval", title: "Secret", detail: "Unsynced", canRemember: false }] }, threads: data.threads.map(thread => ({ ...thread, messages: thread.messages.map(message => message.status === "streaming" ? { ...message, text: "More live tokens", parts: [{ type: "text", text: "Token event" }] } : message) })) }
    expect(await store.export(streamed, resources(), scope)).toEqual(first)
    const changed: Snapshot = { ...data, threads: data.threads.map(thread => thread.id === "thread" ? { ...thread, title: "Changed title" } : thread) }
    vi.spyOn(Date, "now").mockReturnValue(1)
    const second = await store.export(changed, resources(), scope)
    expect(manifest(second).issuedAt).toBeGreaterThan(manifest(first).issuedAt)
    expect(manifest(second).threads.second).toBe(manifest(first).threads.second)
    expect(manifest(second).threads.thread).not.toBe(manifest(first).threads.thread)
    expect(manifest(second).catalog).toBe(manifest(first).catalog)
    const reopened = new ProjectionStore(dir)
    expect(await reopened.export(changed, resources(), scope)).toEqual(second)
    const replay = await reopened.export(data, resources(), scope)
    expect(manifest(replay).issuedAt).toBeGreaterThan(manifest(second).issuedAt)
    expect(reopened.disk.value.sequence).toBe(3)
    expect(manifest(replay).installationId).toBe(manifest(first).installationId)
    expect(replay.publicKey).toBe(first.publicKey)
  })
})

describe("projection URL policy", () => {
  it.each([
    "https://user:password@example.com/", "https://@example.com/", "https://example.com/?", "https://example.com/#",
    "https://example.com/mcp", "https://example.com/secret/..", "https://example.com/./", "http://example.com\\secret", "file:///private/mcp"
  ])("requires local MCP configuration for %s", url => {
    expect(sanitizeMcp({ name: "mcp", url })).toEqual({ name: "mcp", requiresLocalConfiguration: true })
  })
  it("only exports safe source metadata and relay addresses", () => {
    const skill = resources().skills[0]!
    for (const source of ["https://user:password@github.com/org/repo", "https://github.com/org/repo?token=secret", "https://github.com/org/repo#secret", "/private/skill", "file:///private/skill"]) {
      expect(sanitizeSkill({ ...skill, source })).toEqual({ name: "safe", source: "", revision: "revision" })
    }
    for (const url of ["ws://localhost:4000", "ws://127.0.0.1:4000", "ws://[::1]:4000", "wss://relay.example.com/sync"]) expect(sanitizeRelayUrl(url)).toBe(new URL(url).href)
    for (const url of [undefined, "ws://relay.example.com", "wss://user:secret@relay.example.com", "wss://relay.example.com?token=secret", "wss://relay.example.com#", "https://relay.example.com", "ws://127.0.0.1.evil.example.com"]) expect(sanitizeRelayUrl(url)).toBeUndefined()
  })
})

const origin = "http://127.0.0.1:4317"
const startApplication = async (dir: string) => {
  const app = createApplication(dir, "owner-token", Layer.succeed(HarnessRuntime, fixtureRuntime))
  applications.push(app)
  await app.ready()
  return app
}
const http = (app: ReturnType<typeof createApplication>, path: string, method = "GET", body?: unknown, token = "owner-token") => app.handle(new Request(origin + path, {
  method, headers: { host: "127.0.0.1:4317", origin, cookie: `aihub_token=${token}`, "content-type": "application/json" },
  ...(body === undefined ? {} : { body: JSON.stringify(body) })
}))
const sourceData = (): AppData => ({ version: 2, settings: snapshot().settings, projects: snapshot().projects.map(({ missing: _missing, ...project }) => project), threads: [{ ...sourceThread(), messages: sourceThread().messages.filter(message => message.status !== "streaming") }] })

describe("authenticated local-first HTTP export", () => {
  it("saves an otherwise uncommitted completed snapshot before the signer can export it", async () => {
    const dir = directory(), initial = sourceData()
    writeDocument(dir, "data.json", JSON.stringify(initial))
    const hub = new WorkspaceHub(dir, "owner-token", fixtureRuntime)
    try {
      await hub.attachmentsReady
      const chat = await hub.chat("local"), source = await hub.runtime("local").runPromise(Store)
      const next = { ...initial.threads[0]!, title: "Unsaved finish", messages: [...initial.threads[0]!.messages, { id: "finish", role: "assistant" as const, text: "Durable before signing", status: "done" as const, createdAt: 8 }] }
      source.putThread(next)
      expect(JSON.parse(readDocument(dir, "data.json")!).threads[0].title).toBe("Completed history")
      const projection = new ProjectionStore(dir), original = projection.export.bind(projection)
      const signing = vi.spyOn(projection, "export").mockImplementation(async (captured, config, scope) => {
        const persisted = JSON.parse(readDocument(dir, "data.json")!) as AppData
        expect(persisted.threads[0]).toEqual(next)
        expect(captured.threads[0]).toEqual(next)
        return original(captured, config, scope)
      })
      const result = await Effect.runPromise(projection.read(hub, chat, { workspaceId: "local", accountId: "owner" }))
      expect(signing).toHaveBeenCalledOnce()
      expect(threadObject(result).messages.at(-1)?.text).toBe("Durable before signing")
      expect(authentic(result)).toBe(true)
    } finally { await hub.close() }
  })

  it("imports existing SQLite source without losing history or execution configuration, and keeps its signer on restart", async () => {
    const dir = directory(), initial = sourceData()
    writeFileSync(join(dir, "data.json"), JSON.stringify(initial))
    const app = await startApplication(dir)
    const response = await http(app, "/api/local-first")
    expect(response.status).toBe(200)
    expect(response.headers.get("cache-control")).toBe("no-store")
    const first = await response.json() as ProjectionExport
    expect(authentic(first)).toBe(true)
    expect(threadObject(first).messages).toEqual(initial.threads[0]?.messages)
    expect(JSON.parse(readDocument(dir, "data.json")!)).toEqual(initial)
    expect(await (await http(app, "/api/local-first")).json()).toEqual(first)
    expect(JSON.parse(readDocument(dir, "data.json")!).settings.systemPrompt).toBe("private execution instructions")
    await app.dispose()
    applications.splice(applications.indexOf(app), 1)
    const restarted = await startApplication(dir)
    expect(await (await http(restarted, "/api/local-first")).json()).toEqual(first)
    expect(JSON.parse(readDocument(dir, "data.json")!)).toEqual(initial)
  })

  it("enforces auth, origin, account and workspace scope, including removed members, and has no ingest endpoint", async () => {
    const dir = directory()
    writeDocument(dir, "data.json", JSON.stringify(sourceData()))
    const app = await startApplication(dir)
    expect((await http(app, "/api/local-first", "GET", undefined, "invalid")).status).toBe(401)
    expect((await app.handle(new Request(origin + "/api/local-first", { headers: { host: "evil.example.com", cookie: "aihub_token=owner-token" } }))).status).toBe(403)
    const workspace = await (await http(app, "/api/workspaces", "POST", { name: "Other workspace", kind: "server" })).json() as Workspace
    const action = (body: unknown, token = "owner-token") => http(app, `/api/workspaces/action?workspace=${workspace.id}`, "POST", body, token)
    const account = await (await action({ op: "account", name: "Member" })).json() as { id: string; token: string }
    const url = `/api/local-first?workspace=${workspace.id}`
    expect((await http(app, url, "GET", undefined, account.token)).status).toBe(403)
    await action({ op: "invite", accountId: account.id })
    await action({ op: "accept", id: workspace.id }, account.token)
    const owner = await (await http(app, url)).json() as ProjectionExport
    const member = await (await http(app, url, "GET", undefined, account.token)).json() as ProjectionExport
    const local = await (await http(app, "/api/local-first?workspace=local")).json() as ProjectionExport
    expect(manifest(member)).toMatchObject({ workspaceId: workspace.id, accountId: account.id, threads: {} })
    expect(manifest(owner)).toMatchObject({ workspaceId: workspace.id, accountId: "owner", threads: {} })
    expect(manifest(local).threads.thread).toBeDefined()
    expect(owner.manifest).not.toEqual(member.manifest)
    expect((await http(app, "/api/local-first?workspace=local", "GET", undefined, account.token)).status).toBe(403)
    expect((await http(app, "/api/local-first?workspace=missing")).status).toBe(404)
    const injection = { type: "thread", thread: { ...sourceThread(), status: "done", messages: [{ id: "forged", role: "assistant", status: "done", text: "Injected" }] } }
    for (const path of ["/api/local-first", "/api/local-first/events", "/api/local-first/ingest"]) expect([404, 405]).toContain((await http(app, path, "POST", injection)).status)
    expect((await http(app, "/api/worker/jobs/forged", "POST", { offset: 0, events: [{ type: "completed" }], done: true })).status).toBe(401)
    expect((await http(app, "/api/threads/thread", "PATCH", { messages: injection.thread.messages, status: "done", session: { id: "client-session" } })).status).toBe(200)
    expect(threadObject(await (await http(app, "/api/local-first?workspace=local")).json() as ProjectionExport).messages.some(message => message.id === "forged")).toBe(false)
    await action({ op: "member", accountId: account.id, role: "remove" })
    expect((await http(app, url, "GET", undefined, account.token)).status).toBe(403)
  })

  it("projects actual worker completions only after source durability, and never live tokens", async () => {
    const dir = directory(), app = await startApplication(dir)
    vi.stubEnv("AI_HUB_EVOLU_RELAY_URL", "wss://relay.example.com")
    const chat = await app.ready()
    const thread = await (await http(app, "/api/threads", "POST", { provider: "claude", model: "demo-fast" })).json() as Thread
    const result = await http(app, `/api/threads/${thread.id}/messages`, "POST", { text: "Worker history", role: "assistant", status: "done", id: "client-forgery" })
    expect(result.status).toBe(200)
    const pending = await (await http(app, "/api/local-first")).json() as ProjectionExport
    expect(pending.defaultRelayUrl).toBe("wss://relay.example.com/")
    expect(threadObject(pending, thread.id).messages.map(message => message.role)).toEqual(["user"])
    expect(threadObject(pending, thread.id).messages[0]?.id).not.toBe("client-forgery")
    const completed = chat.events.pipe(Stream.filter(event => event.type === "thread" && event.thread.id === thread.id && event.thread.messages.at(-1)?.status === "done"), Stream.take(1), Stream.runCollect)
    const received = Effect.runPromise(completed)
    await received
    const projection = await (await http(app, "/api/local-first")).json() as ProjectionExport
    const final = threadObject(projection, thread.id)
    expect(final.messages.at(-1)).toMatchObject({ role: "assistant", status: "done", text: expect.stringContaining("demo") })
    const persisted = JSON.parse(readDocument(dir, "data.json")!) as AppData
    expect(persisted.threads.find(item => item.id === thread.id)?.messages).toEqual(final.messages)
    expect(manifest(projection).issuedAt).toBeGreaterThan(manifest(pending).issuedAt)
    expect(await (await http(app, "/api/local-first")).json()).toEqual(projection)
  }, 15_000)
})

describe("execution delivery deduplication", () => {
  it("accepts concurrent/retried delivery once, rejects key reuse with another payload, and survives restart", async () => {
    const dir = directory(), app = await startApplication(dir)
    const thread = await (await http(app, "/api/threads", "POST", { provider: "claude", model: "demo-fast" })).json() as Thread
    const path = `/api/threads/${thread.id}/messages`
    const body = { text: "Deliver exactly once", requestId: "stable-device-request" }
    const responses = await Promise.all([http(app, path, "POST", body), http(app, path, "POST", body)])
    expect(responses.map(response => response.status)).toEqual([200, 200])
    expect((await http(app, path, "POST", { ...body, text: "Different payload" })).status).toBe(409)
    expect((await http(app, path, "POST", { text: "Invalid", requestId: "bad/key" })).status).toBe(400)
    const source = JSON.parse(readDocument(dir, "data.json")!) as AppData
    expect(source.threads.find(item => item.id === thread.id)?.messages.filter(message => message.role === "user")).toHaveLength(1)
    expect(source.threads.find(item => item.id === thread.id)?.messages.filter(message => message.role === "assistant")).toHaveLength(1)
    await app.dispose()
    applications.splice(applications.indexOf(app), 1)
    const restarted = await startApplication(dir)
    expect((await http(restarted, path, "POST", body)).status).toBe(200)
    const projection = await (await http(restarted, "/api/local-first")).json() as ProjectionExport
    const messages = threadObject(projection, thread.id).messages
    expect(messages.filter(message => message.role === "user")).toHaveLength(1)
    expect(JSON.stringify(projection)).not.toContain("stable-device-request")
    expect(JSON.stringify(projection)).not.toContain("requestKey")
  }, 15_000)
})


it.skipIf(!process.env.AI_HUB_TEST_MYSQL_URL)("replays existing SQLite history through MySQL and preserves the signer on repeat/restart", async () => {
  const dir = directory(), initial = sourceData(), url = process.env.AI_HUB_TEST_MYSQL_URL!
  writeDocument(dir, "data.json", JSON.stringify(initial))
  const namespace = `test-projection-${randomUUID()}`
  vi.stubEnv("AI_HUB_INSTALLATION", "self-hosted")
  vi.stubEnv("AI_HUB_MYSQL_URL", url)
  vi.stubEnv("AI_HUB_DATABASE_NAMESPACE", namespace)
  const connection = await createConnection(url)
  try {
    const app = await startApplication(dir)
    const exported = await (await http(app, "/api/local-first")).json() as ProjectionExport
    expect(authentic(exported)).toBe(true)
    expect(threadObject(exported).messages).toEqual(initial.threads[0]!.messages)
    expect(JSON.parse(readDocument(dir, "data.json")!)).toEqual(initial)
    await app.dispose()
    applications.splice(applications.indexOf(app), 1)
    const restarted = await startApplication(dir)
    expect(await (await http(restarted, "/api/local-first")).json()).toEqual(exported)
    expect(JSON.parse(readDocument(dir, "data.json")!)).toEqual(initial)
    await restarted.dispose()
    applications.splice(applications.indexOf(restarted), 1)
  } finally {
    await connection.execute("DELETE FROM ai_hub_attachments WHERE namespace=?", [namespace])
    await connection.execute("DELETE FROM ai_hub_documents WHERE namespace=?", [namespace])
    await connection.end()
  }
}, 30_000)


it("returns the exact committed source checkpoint even when the in-memory thread changes during flush", async () => {
  const dir = directory()
  writeDocument(dir, "data.json", JSON.stringify(sourceData()))
  const hub = new WorkspaceHub(dir, "owner-token", fixtureRuntime)
  try {
    await hub.chat("local")
    const source = await hub.runtime("local").runPromise(Store)
    const before = source.thread("thread")!
    const write = database.writeDocument
    vi.spyOn(database, "writeDocument").mockImplementationOnce((sourceDirectory, name, value) => {
      write(sourceDirectory, name, value)
      source.putThread({ ...before, title: "A later in-memory edit" })
    })
    const captured = await hub.runtime("local").runPromise(source.checkpoint)
    expect(captured.threads[0]?.title).toBe(before.title)
    expect(JSON.parse(readDocument(dir, "data.json")!).threads[0].title).toBe(before.title)
    expect(source.thread("thread")?.title).toBe("A later in-memory edit")
    await hub.runtime("local").runPromise(source.save)
    expect(JSON.parse(readDocument(dir, "data.json")!).threads[0].title).toBe("A later in-memory edit")
  } finally { await hub.close() }
})

it("does not acknowledge or reuse a projection revision whose write failed", async () => {
  const dir = directory(), store = new ProjectionStore(dir)
  const before = JSON.parse(readDocument(dir, "local-first.json")!)
  vi.spyOn(store.disk, "save").mockImplementationOnce(() => { throw new Error("fixture disk failure") })
  await expect(store.export(snapshot(), resources(), { workspaceId: "local", accountId: "owner" })).rejects.toThrow("fixture disk failure")
  expect(store.disk.value).toEqual(before)
  expect(JSON.parse(readDocument(dir, "local-first.json")!)).toEqual(before)
  const result = await store.export(snapshot(), resources(), { workspaceId: "local", accountId: "owner" })
  expect(authentic(result)).toBe(true)
  expect(JSON.parse(readDocument(dir, "local-first.json")!).issuedAt).toBe(manifest(result).issuedAt)
})

it("does not launch a duplicate or falsely acknowledge an execution reservation without its runtime", async () => {
  const isolated = new WorkspaceHub(directory(), "fixture", fixtureRuntime)
  try {
    const chat = await isolated.chat("local"), runtime = isolated.runtime("local")
    const thread = await runtime.runPromise(chat.createThread(undefined, "claude", "demo-fast"))
    const source = await runtime.runPromise(Store)
    // As after a write failure between accepting a prompt and attaching its executor.
    source.putThread({ ...thread, messages: [
      { id: "reserved-user", role: "user", text: "Reserved", status: "done", createdAt: 1, requestKey: "owner:reserved-key" },
      { id: "reserved-reply", role: "assistant", text: "", status: "streaming", createdAt: 1 }
    ] })
    const result = await runtime.runPromise(chat.send(thread.id, "Reserved", [], [], undefined, false, "owner:reserved-key").pipe(Effect.flip))
    expect(result.status).toBe(409)
    expect(source.thread(thread.id)?.messages).toHaveLength(2)
    expect(isolated.broker.disk.value.jobs).toHaveLength(0)
  } finally { await isolated.close() }
})
