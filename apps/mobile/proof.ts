import { registeredWorkerEndpoints, registeredConnectionBlocked, relevantWorkers } from "./src/worker-discovery.ts"
import { parseConnections } from "./src/connection-store.ts"
import { libraryRows, plainPreview, threadActivity } from "./src/library.ts"
import { writeDraft } from "./src/drafts.ts"
import { CredentialQueue } from "./src/credential-queue.ts"
import { spawn, type ChildProcess } from "node:child_process"
import { once } from "node:events"
import { deviceHash } from "../desktop/src/server/device-worker.ts"
import { WorkerAuthorizationError, workerRequest } from "./src/worker-client.ts"
import { installPolyfills } from "@evolu/common-mobile/polyfills"
installPolyfills()
import * as E from "@evolu/common-mobile"
import { DatabaseSync } from "node:sqlite"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import assert from "node:assert/strict"
import { openMobileReplica } from "./src/evolu-runtime.ts"
import { lockManager } from "./src/locks.ts"
import { openStorage } from "../desktop/src/server/evolu/storage.ts"
import { readReplicaView } from "./src/replica-view.ts"
import { parseRelay } from "./src/identity.ts"
import { testRelay } from "../desktop/test/fixtures/relay.ts"

// Stock SQLite, no Evolu extension and no SQLCipher. Same queries as Expo driver.
const driver: E.CreateSqliteDriver = (_name, options) => () => {
  assert.equal(options?.mode, "memory")
  const db = new DatabaseSync(":memory:")
  let closed = false
  const close = () => { if (!closed) { closed = true; db.close() } }
  return E.ok({
    exec: q => {
      const s = db.prepare(q.sql)
      return s.columns().length ? { rows: s.all(...q.parameters) as E.SqliteRow[], changes: 0 }
        : { rows: [], changes: Number(s.run(...q.parameters).changes) }
    },
    iterate: (q, onRow) => { for (const row of db.prepare(q.sql).iterate(...q.parameters)) if (!onRow(row as E.SqliteRow)) break },
    export: () => { throw new Error("No export in proof") },
    deleteDatabase: close, [Symbol.dispose]: close
  })
}
// Multiple subscribed owners can project the same workspace/source ID.
const display = await readReplicaView({
  refreshOwners: async () => {},
  rows: async (table: string) => table === "workspace" ? [
    { sourceId: "local", name: "Personal", kind: "local" },
    { sourceId: "local", name: "Personal", kind: "local" },
    { sourceId: null, name: "Incomplete", kind: "local" },
  ] : table === "thread" ? [
    { sourceId: "same", title: "Personal", scope: "local:data.json:threads" },
    { sourceId: "same", title: "Personal", scope: "local:data.json:threads" },
    { sourceId: "same", title: "Team", scope: "workspaces/team:data.json:threads" },
  ] : [],
} as unknown as Awaited<ReturnType<typeof openMobileReplica>>)
assert.equal(display.workspaces.length, 1)
assert.equal(display.threads.length, 2)
assert.deepEqual(display.threads.map(t => t.scope), ["local", "workspaces/team"])
console.log("PASS library deduplicates subscribed sources without merging workspace scopes")

assert.equal(plainPreview("## **Odpověď**\n```ts\nconst answer = 42\n```\n[Dokumentace](https://example.com)"), "Odpověď const answer = 42 Dokumentace")
assert.equal(threadActivity('{"updatedAt":200,"createdAt":100,"token":"excluded"}'), 200)
assert.equal(threadActivity('{"createdAt":100}'), 100)
assert.equal(threadActivity("incomplete"), undefined)
const library = libraryRows({ threads: [
  { id: "old", title: "Older", scope: "local", updatedAt: 10 },
  { id: "same", title: "Recent", scope: "local", updatedAt: 20 },
  { id: "unknown", title: "No timestamp", scope: "local" },
  { id: "same", title: "Other workspace", scope: "workspaces/team", updatedAt: 30 },
], messages: [
  { id: "a", threadId: "same", scope: "local", text: "**Latest**", position: 2, role: "assistant" },
  { id: "b", threadId: "same", scope: "local", text: "Older", position: 1, role: "user" },
  { id: "c", threadId: "same", scope: "workspaces/team", text: "Must stay scoped", position: 99, role: "assistant" },
]}, "local")
assert.deepEqual(library.map(row => row.id), ["same", "old", "unknown"])
assert.equal(library[0]?.preview, "Latest")
console.log("PASS library previews strip Markdown, stay scoped and sort by real activity")
let drafts: ReadonlyMap<string | undefined, string> = new Map()
drafts = writeDraft(drafts, undefined, "new conversation")
drafts = writeDraft(drafts, "thread-a", "first draft")
assert.equal(drafts.get("thread-b") ?? "", "")
drafts = writeDraft(drafts, "thread-b", "second draft")
// A send completing after navigation clears only the key captured by that send.
drafts = writeDraft(drafts, "thread-a", "")
assert.equal(drafts.get("thread-b"), "second draft")
assert.equal(drafts.get(undefined), "new conversation")
assert.equal(drafts.get("thread-a") ?? "", "")
console.log("PASS drafts and asynchronous clearing are isolated by thread, including new compose")

// Synthetic desktop registration payloads, including deliberately broad credentials.
const registered = [
  { id: "stable-hp", backendId: "hp", ownerId: "account", name: "HP", enabled: 1, endpoint: "https://hp.example.com", payload: JSON.stringify({ workspaces: ["team"], token: "broad-secret" }) },
  { id: "personal", ownerId: "account", name: "Personal", enabled: 1, endpoint: "http://localhost:4318" },
  { id: "disabled", ownerId: "account", name: "Disabled", enabled: 0 },
  { id: "foreign", ownerId: "other", name: "Unrelated", enabled: 1 },
]
const assignments = [{ workerId: "stable-hp", workspaceId: "stable-team", name: "HP", payload: JSON.stringify({ workspaceId: "team", workerId: "hp" }), connection: JSON.stringify({ enabled: true, endpoint: "https://hp.example.com", token: "broad-secret" }) }]
assert.deepEqual(relevantWorkers(registered, assignments, "team", "account"), [
  { id: "hp", name: "HP", endpoint: "https://hp.example.com" }, { id: "personal", name: "Personal", endpoint: undefined },
])
assert.deepEqual(relevantWorkers(registered, assignments, "different", "account").map(w => w.name), ["Personal"])
assert(!JSON.stringify(relevantWorkers(registered, assignments, "team", "account")).includes("secret"))
assert.equal(relevantWorkers([], assignments, "team", "account")[0]?.name, "HP")
assert.equal(relevantWorkers([{ ...registered[0], enabled: 0 }], assignments, "team", "account").length, 0)
assert(registeredConnectionBlocked("https://hp.example.com", ["https://hp.example.com"], relevantWorkers(registered, assignments, "different", "account")))
assert(!registeredConnectionBlocked("https://legacy.example.com", ["https://hp.example.com"], []))
assert.equal(relevantWorkers([], [{ ...assignments[0], ownerId: "unrelated-owner" }], "team", "account", undefined, "team-owner").length, 0)
const disabledShared = [{ ...assignments[0], connection: JSON.stringify({ enabled: false, endpoint: "https://shared.example.com" }) }]
assert(registeredConnectionBlocked("https://shared.example.com", registeredWorkerEndpoints([], disabledShared, "account"), relevantWorkers([], disabledShared, "team", "account")))
assert.equal(relevantWorkers(registered, [{ workerId: "stable-hp", workspaceId: "team" }], "team", "account").filter(worker => worker.name === "HP").length, 1)
const legacy = { endpoint: "https://hp.example.com", token: "device-only", workspaceId: "team", receipt: { runId: "pending", threadId: "thread", createdAt: 123 } }
assert.throws(() => parseConnections('{"version":3}'))
assert.throws(() => parseConnections(JSON.stringify({ version: 2, connections: { other: legacy } })))
const migrated = parseConnections(JSON.stringify(legacy))
migrated.connections.other = { endpoint: "https://other.example.com", token: "other-device", workspaceId: "other" }
assert.deepEqual(parseConnections(JSON.stringify(migrated)).connections.team, legacy)
delete migrated.connections.other
assert.deepEqual(parseConnections(JSON.stringify(migrated)).connections.team?.receipt, legacy.receipt)
console.log("PASS scoped worker discovery excludes unrelated/disabled workers and broad credentials; legacy vault migration preserves grants and receipts across workspaces")

const credentials = new CredentialQueue()
let storedCredential: string | undefined, enter!: () => void, release!: () => void
const entered = new Promise<void>(resolve => { enter = resolve })
const gate = new Promise<void>(resolve => { release = resolve })
const writing = credentials.save(0, async () => { enter(); await gate; storedCredential = "synthetic-token" })
await entered
const forgetting = credentials.forget(async () => { storedCredential = undefined })
const lateWriteRejected = credentials.save(0, async () => { storedCredential = "late-token" }).then(() => false, () => true)
release(); await Promise.all([writing, forgetting])
assert(await lateWriteRejected); assert.equal(storedCredential, undefined)
console.log("PASS in-flight credential writes cannot undo device sign-out")
const root = mkdtempSync(join(tmpdir(), "ai-hub-mobile-proof-"))
const relay = await testRelay(join(root, "relay"))
const secret = E.createOwnerSecret({ randomBytes: E.createRandomBytes() })
const mnemonic = E.ownerSecretToMnemonic(secret)
const directory = join(root, "desktop")
mkdirSync(join(directory, "identity-parent"), { recursive: true })
writeFileSync(join(directory, "identity"), secret, { mode: 0o600 })
assert.equal(parseRelay(" wss://relay.example.com "), "wss://relay.example.com/")
for (const input of ["http://relay.example.com", "ws://relay.example.com", "wss://user:pass@relay.example.com", "wss://relay.example.com/?ownerId=foreign", "wss://relay.example.com/#fragment"]) assert.throws(() => parseRelay(input))
let desktop: Awaited<ReturnType<typeof openStorage>> | undefined
let executionWorker: ChildProcess | undefined
let mobile: Awaited<ReturnType<typeof openMobileReplica>> | undefined
try {
  desktop = await openStorage(directory)
  await desktop.setRelays([relay.url])
  await desktop.write("local", "workspaces.json", JSON.stringify({ accounts: [{ id: E.createAppOwner(secret).id, name: "Synthetic", firstName: "Test", lastName: "Account", nickname: "Synthetic" }], workspaces: ["local", "team"].map(id => ({ id, name: `Synthetic ${id}`, kind: id === "local" ? "local" : "server", members: { [E.createAppOwner(secret).id]: "owner" }, invitations: [], resources: { mcps: [], skills: [], sources: [], maxMode: "full" }, pipelines: [] })), actors: {} }))
  await desktop.write("local", "data.json", JSON.stringify({ projects: [], threads: [{ id: "synthetic-thread", title: "Relay proof", messages: [{ id: "synthetic-message", role: "user", text: "Encrypted conversation" }] }], settings: { theme: "dark", sendKey: "enter", systemPrompt: "private settings" } }))
  await desktop.write("workspaces/team", "data.json", JSON.stringify({ projects: [], threads: [{ id: "team-thread", title: "Shared conversation", messages: [{ id: "team-message", role: "user", text: "Shared encrypted conversation" }] }], settings: { theme: "dark", sendKey: "enter", systemPrompt: "team private settings" } }))
  await desktop.write("local", "workers.json", JSON.stringify({ workers: [
    { id: "registered-hp", ownerId: E.createAppOwner(secret).id, name: "Registered HP", enabled: true, local: false, endpoint: "https://registered-hp.example.com", token: "synthetic-coordinator-never-import", workspaces: ["team"], approved: ["team"], roots: [root], providers: ["claude"], capacity: 1 },
    { id: "other-workspace", ownerId: E.createAppOwner(secret).id, name: "Other workspace", enabled: true, local: false, workspaces: ["unrelated"], roots: [], providers: [], capacity: 1 },
  ], jobs: [] }))
  const invitation = await desktop.exportInvitation("team", "Synthetic team")
  mobile = await openMobileReplica(mnemonic, [relay.url], driver, lockManager)
  const wait = async (label: string, predicate: () => Promise<boolean>) => {
    const deadline = Date.now() + 20000
    while (!await predicate()) { if (mobile?.error()) throw new Error(JSON.stringify(mobile.error())); if (Date.now() > deadline) throw new Error(`Timed out: ${label}`); await new Promise(resolve => setTimeout(resolve, 100)) }
    console.log(`PASS ${label}`)
  }
  await wait("desktop → legacy mobile workspace, profile, shared owner and conversation", async () => {
    await mobile!.refreshOwners()
    return (await mobile!.rows("message")).some(row => "text" in row && row.text === "Encrypted conversation")
      && (await mobile!.rows("workspace")).length > 0 && (await mobile!.rows("user")).length > 0
  })
  await wait("shared workspace and derived settings shards", async () => {
    await mobile!.refreshOwners()
    return (await mobile!.rows("message")).some(row => "text" in row && row.text === "Shared encrypted conversation") && (await mobile!.rows("settings")).length === 2
  })
  await wait("desktop worker registration and workspace assignment → mobile discovery without coordinator credentials", async () => {
    const found = relevantWorkers(await mobile!.rows("worker"), await mobile!.rows("workspaceWorker"), "team", mobile!.ownerId)
    return found.some(worker => worker.name === "Registered HP" && worker.endpoint === "https://registered-hp.example.com") && !found.some(worker => worker.name === "Other workspace") && !JSON.stringify(found).includes("coordinator")
  })
  const view = await readReplicaView(mobile)
  assert.equal(view.profile?.nickname, "Synthetic")
  assert.equal(view.workspaces.length, 2)
  assert.equal(view.messages.find(row => row.threadId === "team-thread")?.scope, "workspaces/team")
  assert(!JSON.stringify(view).includes("private settings"))

  const nativeTurn = { workspaceId: "team", threadId: "native-thread", runId: "native-run", provider: "claude" as const, model: "demo-fast", cwd: root, mode: "ask" as const, prompt: "Synthetic native worker turn", createdAt: Date.now() }
  let workspaceDocument = JSON.parse((await desktop.read("local", "workspaces.json"))!)
  workspaceDocument.workspaces.find((item: { id: string }) => item.id === "team").resources.maxMode = "plan"
  await desktop.write("local", "workspaces.json", JSON.stringify(workspaceDocument))
  await wait("workspace permission mode reaches native replica", async () => await mobile!.workspaceMode("team") === "plan")
  await assert.rejects(mobile.writeTurn(nativeTurn, { text: "", status: "streaming" }), /permission mode/)
  assert(!(await mobile.rows("thread")).some(row => row.sourceId === "native-thread"))
  workspaceDocument = JSON.parse((await desktop.read("local", "workspaces.json"))!)
  workspaceDocument.workspaces.find((item: { id: string }) => item.id === "team").resources.maxMode = "full"
  await desktop.write("local", "workspaces.json", JSON.stringify(workspaceDocument))
  await wait("workspace permits scoped native turn", async () => await mobile!.workspaceMode("team") === "full")
  await mobile.writeTurn(nativeTurn, { text: "", status: "streaming" })
  await wait("legacy onComplete + visibility → desktop receives native chat mutation", async () => {
    const document = JSON.parse((await desktop!.read("workspaces/team", "data.json"))!)
    return document.threads.some((thread: { id: string; messages: { text: string }[] }) => thread.id === "native-thread" && thread.messages.some(message => message.text === nativeTurn.prompt))
  })
  const grants = join(root, "devices.json")
  writeFileSync(grants, JSON.stringify([{ id: "synthetic-device", tokenHash: deviceHash("synthetic-device-token"), accountId: mobile.ownerId, workspaceId: "team", roots: [root], providers: ["claude"], maxMode: "ask" }]), { mode: 0o600 })
  let workerUrl = "", workerLogs = ""
  executionWorker = spawn(process.execPath, ["--import", "tsx", "test/fixtures/worker.ts"], { cwd: join(import.meta.dirname, "../desktop"), stdio: ["ignore", "pipe", "pipe"], env: {
    ...process.env, AI_HUB_WORKER_HOST: "127.0.0.1", AI_HUB_WORKER_PORT: "0", AI_HUB_WORKER_TOKEN: "synthetic-admin-token", AI_HUB_WORKER_DATA: join(root, "execution-worker"), AI_HUB_WORKER_ROOTS: root, AI_HUB_WORKER_DEVICES_FILE: grants
  } })
  executionWorker.stdout!.on("data", data => { workerLogs += String(data); const port = /listening on 127\.0\.0\.1:(\d+)/.exec(workerLogs)?.[1]; if (port) workerUrl = `http://127.0.0.1:${port}` })
  executionWorker.stderr!.on("data", data => { workerLogs += String(data) })
  await wait("independent worker starts without Electron/Hub", async () => !!workerUrl)
  const connection = { endpoint: workerUrl, token: "synthetic-device-token" }
  await assert.rejects(workerRequest({ ...connection, token: "synthetic-admin-token" }, mobile.ownerId, "team"), WorkerAuthorizationError)
  await assert.rejects(workerRequest(connection, mobile.ownerId, "different"), WorkerAuthorizationError)
  console.log("PASS mobile distinguishes device authorization from missing worker and refuses coordinator tokens or other workspace grants")
  let workerState = await workerRequest(connection, mobile.ownerId, "team", { action: "submit", turn: { ...nativeTurn, version: 1, accountId: mobile.ownerId, instructions: await mobile.instructions("team", "native-thread") } })
  await wait("native client invokes scoped worker protocol and receives completed output", async () => {
    workerState = await workerRequest(connection, mobile!.ownerId, "team")
    return workerState.runs[0]?.status === "done"
  })
  const answer = workerState.runs[0]!.events.flatMap(event => event.type === "delta" ? [event.text] : []).join("")
  assert(answer.includes(nativeTurn.prompt))
  await mobile.writeTurn(nativeTurn, { text: answer, status: "done" })
  await wait("worker answer → native replica → relay → desktop conversation", async () => {
    const document = JSON.parse((await desktop!.read("workspaces/team", "data.json"))!)
    return document.threads.some((thread: { id: string; messages: { role: string; text: string }[] }) => thread.id === "native-thread" && thread.messages.some(message => message.role === "assistant" && message.text === answer))
  })
  assert.equal((await mobile.rows("settings")).length, 2)
  await desktop.close(); desktop = undefined
  await mobile.close(); mobile = undefined
  mobile = await openMobileReplica(mnemonic, [relay.url], driver, lockManager)
  await wait("fresh device restores conversation with desktop storage stopped (no Electron)", async () => {
    await mobile!.refreshOwners()
    return (await mobile!.rows("message")).some(row => "text" in row && row.text === "Encrypted conversation")
  })
  await mobile.close(); mobile = undefined
  const recipientSecret = E.createOwnerSecret({ randomBytes: E.createRandomBytes() })
  const recipientDirectory = join(root, "recipient")
  mkdirSync(recipientDirectory, { recursive: true })
  writeFileSync(join(recipientDirectory, "identity"), recipientSecret, { mode: 0o600 })
  desktop = await openStorage(recipientDirectory)
  await desktop.setRelays([relay.url])
  await desktop.importInvitation(invitation, E.createAppOwner(recipientSecret).id, "Recipient")
  mobile = await openMobileReplica(E.ownerSecretToMnemonic(recipientSecret), [relay.url], driver, lockManager)
  await wait("invited account restores only the authorized shared workspace", async () => {
    await mobile!.refreshOwners()
    return (await mobile!.rows("message")).some(row => "text" in row && row.text === "Shared encrypted conversation")
  })
  assert(!(await mobile.rows("message")).some(row => "text" in row && row.text === "Encrypted conversation"))
  console.log("PASS personal conversation remains isolated from invited account")

} finally {
  if (executionWorker && executionWorker.exitCode === null && executionWorker.signalCode === null) {
    const exited = once(executionWorker, "exit"); executionWorker.kill("SIGTERM"); await exited
  }
  await mobile?.close()
  await desktop?.close()
  await relay.close()
  rmSync(root, { recursive: true, force: true })
}
