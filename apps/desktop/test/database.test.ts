import { randomUUID } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, expect, it } from "vitest"
import { attachmentFiles } from "../src/server/attachments.ts"
import { databaseLocation, readDocument, writeDocument, closeDatabase, flushDatabase } from "../src/server/database.ts"
import { readToken } from "../src/server/token.ts"
import { Disk } from "../src/server/workspaces/disk.ts"

const dirs: string[] = []
const directory = () => { const dir = mkdtempSync(join(tmpdir(), "hub-db-test-")); dirs.push(dir); return dir }
afterEach(async () => { for (const dir of dirs.splice(0)) { await closeDatabase(dir); rmSync(dir, { recursive: true, force: true }) } })

it("imports legacy state and token, persists restarts and shares one database across isolated workspaces", () => {
  const dir = directory(), other = join(dir, "workspaces", "second")
  mkdirSync(other, { recursive: true })
  writeFileSync(join(dir, "workers.json"), '{"jobs":[1]}')
  writeFileSync(join(dir, "token"), "existing-login\n")
  const disk = new Disk(join(dir, "workers.json"), () => ({ jobs: [] as number[] }))
  disk.value.jobs.push(2); disk.save()
  expect(new Disk(join(dir, "workers.json"), () => ({})).value).toEqual({ jobs: [1, 2] })
  expect(readToken(dir)).toBe("existing-login")
  expect(readToken(dir)).toBe("existing-login")
  expect(existsSync(join(dir, "workers.json"))).toBe(false)
  expect(existsSync(join(dir, "token"))).toBe(false)
  const second = new Disk(join(other, "workers.json"), () => ({ jobs: [3] }))
  expect(second.value.jobs).toEqual([3])
  expect(databaseLocation(other).file).toBe(databaseLocation(dir).file)
  expect(JSON.parse(readDocument(other, "workers.json")!)).toEqual({ jobs: [3] })
  expect(statSync(databaseLocation(dir).file).mode & 0o777).toBe(0o600)
})

it("preserves invalid legacy state instead of silently replacing it", () => {
  const dir = directory(), file = join(dir, "workers.json")
  writeFileSync(file, "broken")
  expect(() => new Disk(file, () => ({}))).toThrow()
  expect(readFileSync(file, "utf8")).toBe("broken")
  expect(readDocument(dir, "workers.json")).toBeUndefined()
})

it("migrates binary attachments, survives reopening and deletes the database content with its thread", async () => {
  const dir = directory(), thread = randomUUID(), id = randomUUID()
  const legacy = join(dir, "attachments", thread, id)
  mkdirSync(legacy, { recursive: true })
  const bytes = Buffer.from([0, 255, 17, 128])
  writeFileSync(join(legacy, "binary.dat"), bytes)
  await attachmentFiles(dir).ready
  expect(existsSync(join(dir, "attachments"))).toBe(false)
  const files = attachmentFiles(dir)
  expect(readFileSync((await files.find(thread, id))!.path)).toEqual(bytes)
  const saved = await files.save(thread, "new.dat", bytes)
  expect(readFileSync((await attachmentFiles(dir).find(thread, saved.id))!.path)).toEqual(bytes)
  expect(await attachmentFiles(join(dir, "workspaces", "other")).find(thread, id)).toBeUndefined()
  await files.removeThread(thread)
  expect(await files.find(thread, id)).toBeUndefined()
  expect(await files.find(thread, saved.id)).toBeUndefined()
})

it("reopens committed Evolu data with the same identity and retains a read-only legacy database backup", async () => {
  const dir = directory()
  const { DatabaseSync } = await import("node:sqlite")
  const sqlite = new DatabaseSync(join(dir, "ai-hub.sqlite"))
  sqlite.exec("CREATE TABLE documents(scope TEXT,name TEXT,value TEXT)")
  sqlite.prepare("INSERT INTO documents VALUES ('local','workers.json',?)").run(JSON.stringify({ workers: [], jobs: [{ id: "job-1", status: "queued", threadId: "thread-1", workspaceId: "local" }] }))
  sqlite.close()
  const imported = readDocument(dir, "workers.json")
  expect(JSON.parse(imported!)).toEqual({ workers: [], jobs: [{ id: "job-1", status: "queued", threadId: "thread-1", workspaceId: "local" }] })
  expect(existsSync(join(dir, "ai-hub.sqlite"))).toBe(false)
  expect(existsSync(join(dir, "ai-hub.sqlite.pre-evolu"))).toBe(true)
  const identity = readFileSync(databaseLocation(dir).file)
  await closeDatabase(dir)
  expect(readDocument(dir, "workers.json")).toBe(imported)
  expect(readFileSync(databaseLocation(dir).file)).toEqual(identity)
})

it("keeps execution worker queues in their own SQLite without creating an Evolu identity", async () => {
  const dir = directory()
  const { WorkerDisk } = await import("../src/server/worker-storage.ts")
  const file = join(dir, "spool.json")
  const first = new WorkerDisk(file, () => ({ jobs: [{ id: "pending", status: "queued" }] }))
  first.value.jobs[0]!.status = "running"
  first.save()
  await first.close()
  const second = new WorkerDisk(file, () => ({ jobs: [] }))
  expect(second.value).toEqual({ jobs: [{ id: "pending", status: "running" }] })
  expect(existsSync(join(dir, "ai-hub.sqlite"))).toBe(true)
  expect(existsSync(join(dir, "evolu"))).toBe(false)
  await second.close()
})

it("stores domain rows under the personal, settings shard and workspace owners", async () => {
  const dir = directory()
  writeDocument(dir, "workspaces.json", JSON.stringify({ accounts: [{ id: "owner", name: "Tester", token: "test-login" }], workspaces: [{ id: "local", name: "Workspace", kind: "local", members: { owner: "owner" }, invitations: [], resources: { mcps: [], skills: [], sources: [], maxMode: "ask" }, pipelines: [{ id: "pipeline-1", name: "Hook", enabled: true, secret: "private-hook-secret", steps: [] }] }], actors: {} }))
  writeDocument(dir, "workers.json", JSON.stringify({ workers: [{ id: "worker-1", ownerId: "owner", name: "Device", workspaces: ["local"], approved: ["local"], roots: ["/projects"], endpoint: "http://worker.example", token: "fixture-shared-token", providerSettings: { claude: { environment: { PRIVATE_KEY: "fixture-private-environment" } } } }], jobs: [] }))
  writeDocument(dir, "data.json", JSON.stringify({ version: 2, projects: [], threads: [{ id: "thread-1", title: "Chat", messages: [{ id: "message-1", role: "user", text: "Hello" }] }], settings: { theme: "light", sendKey: "enter", systemPrompt: "" } }))
  await closeDatabase(dir)
  const E = await import("@evolu/common")
  const { storageSchema } = await import("../src/shared/evolu/storageSchema.ts")
  const { createNodeEvoluRuntime } = await import("../src/server/evolu/runtime.ts")
  const runtime = createNodeEvoluRuntime(join(dir, "evolu"))
  const owner = E.createAppOwner(E.OwnerSecret.orThrow(readFileSync(join(dir, "evolu", "identity"))))
  const db = await runtime.run.ok(E.createEvolu(storageSchema, { appName: E.AppName.orThrow("ai-hub-storage"), appOwner: owner, transports: [] }))
  const query = E.createQueryBuilder(storageSchema)
  try {
    const users = await db.loadQuery(query(q => q.selectFrom("user").selectAll()))
    const workers = await db.loadQuery(query(q => q.selectFrom("worker").selectAll()))
    const workspaces = await db.loadQuery(query(q => q.selectFrom("workspace").selectAll()))
    const links = await db.loadQuery(query(q => q.selectFrom("workspaceWorker").selectAll()))
    const messages = await db.loadQuery(query(q => q.selectFrom("message").selectAll()))
    const settings = await db.loadQuery(query(q => q.selectFrom("settings").selectAll()))
    const pipelines = await db.loadQuery(query(q => q.selectFrom("workspacePipeline").selectAll()))
    expect(users[0]?.ownerId).toBe(owner.id)
    expect(workers[0]?.userId).toBe(users[0]?.id)
    expect(workspaces[0]?.ownerId).not.toBe(owner.id)
    expect(links[0]).toMatchObject({ workerId: workers[0]?.id, workspaceId: workspaces[0]?.id, ownerId: workspaces[0]?.ownerId })
    expect(JSON.parse(String(links[0]?.connection))).toMatchObject({ endpoint: "http://worker.example", token: "fixture-shared-token", approved: true })
    expect(JSON.stringify(links)).not.toContain("fixture-private-environment")
    expect(messages[0]).toMatchObject({ text: "Hello", ownerId: workspaces[0]?.ownerId })
    expect(settings[0]?.ownerId).toBe(E.deriveShardOwner(owner, ["settings", "local"]).id)
    expect(JSON.stringify(pipelines)).not.toContain("private-hook-secret")
  } finally { await db[Symbol.asyncDispose](); await runtime.dispose() }
  expect(JSON.parse(readDocument(dir, "workspaces.json")!).workspaces[0].pipelines[0].secret).toBe("private-hook-secret")
})

it("saves a background document without blocking: a later read sees it and a flush waits for it", async () => {
  const dir = directory()
  const disk = new Disk(join(dir, "workers.json"), () => ({ jobs: [] as number[] }), { background: true })
  for (let index = 1; index <= 20; index++) {
    disk.value.jobs.push(index)
    disk.save()
  }
  // Commands keep their order, so a synchronous read after the posts sees the last save.
  expect(JSON.parse(readDocument(dir, "workers.json")!)).toEqual({ jobs: Array.from({ length: 20 }, (_, index) => index + 1) })
  disk.value.jobs = [42]
  disk.save()
  await flushDatabase(dir)
  expect(new Disk(join(dir, "workers.json"), () => ({})).value).toEqual({ jobs: [42] })
})

it("reports a failed background write from the next flush", async () => {
  const dir = directory()
  writeDocument(dir, "data.json", "not json", { background: true })
  // Let the failed reply arrive before posting the flush, which can collect it immediately.
  await new Promise(resolve => setTimeout(resolve, 75))
  await expect(flushDatabase(dir)).rejects.toThrow()
  // The failure is reported once; the storage keeps working.
  await flushDatabase(dir)
  writeDocument(dir, "workers.json", '{"jobs":[7]}')
  expect(readDocument(dir, "workers.json")).toBe('{"jobs":[7]}')
})
