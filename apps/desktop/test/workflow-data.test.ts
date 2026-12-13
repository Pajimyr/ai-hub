import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import * as E from "@evolu/common"
import { openStorage } from "../src/server/evolu/storage.ts"
import { createNodeEvoluRuntime } from "../src/server/evolu/runtime.ts"
import { storageSchema } from "../src/shared/evolu/storageSchema.ts"
import type { InstalledPlugin, WorkflowDefinition, WorkflowRun } from "../src/shared/workflows.ts"
import type { Workspace } from "../src/shared/workspaces.ts"
import { testRelay } from "./fixtures/relay.ts"

const plugin = (revision = "a".repeat(40)): InstalledPlugin => ({
  id: "example", source: "https://example.test/plugin.git", revision, installedAt: 1, installedBy: "alice",
  manifest: { apiVersion: 1, id: "example", name: "Example", entry: "index.mjs", exports: { tools: ["echo"], steps: [], workflows: [], webhooks: [] } }
})
const workflow = (revision = 1): WorkflowDefinition => ({
  id: "example", version: 1, revision, name: `Example ${revision}`, enabled: true,
  nodes: [{ id: "echo", kind: "tool", pluginId: "example", export: "echo", input: { value: "{{input.value}}" } }],
  triggers: [{ id: "manual", kind: "manual", enabled: true }, { id: "hook", kind: "webhook", enabled: true, auth: "bearer", secretRef: "webhook-key" }]
})
const workspace = (id: string, revision = 1): Workspace => ({
  id, name: id, kind: "server", members: { alice: "owner" }, invitations: [],
  resources: { mcps: [], skills: [], sources: [], maxMode: "ask" }, pipelines: [],
  plugins: [plugin()], workflows: [workflow(revision)], mainWorkerId: `worker-${id}`, workflowDispatcherId: "dispatcher-alice"
})
const document = (workspaces: Workspace[], accountId = "alice") => ({ accounts: [{ id: accountId, name: accountId }], workspaces, actors: {} })
type WorkspaceDocument = ReturnType<typeof document>
const read = async (storage: Awaited<ReturnType<typeof openStorage>>) => JSON.parse((await storage.read("local", "workspaces.json"))!) as WorkspaceDocument
const wait = async (predicate: () => Promise<boolean>) => {
  const deadline = Date.now() + 15_000
  while (!await predicate()) {
    if (Date.now() > deadline) throw new Error("Workflow metadata did not converge through the relay")
    await new Promise(resolve => setTimeout(resolve, 40))
  }
}

it("stores plugins and immutable workflow versions under distinct workspace owners and run snapshots under the installation owner", async () => {
  const directory = mkdtempSync(join(tmpdir(), "workflow-data-"))
  const storage = await openStorage(directory)
  const first = workspace("first"), second = workspace("second")
  const run: WorkflowRun = {
    id: "run", workspaceId: first.id, workerId: first.mainWorkerId!, actorId: "alice", eventId: "event", triggerId: "manual",
    definition: workflow(), plugins: [plugin()], input: { value: "hello" }, createdAt: 1, updatedAt: 1, status: "queued"
  }
  try {
    await storage.write("local", "workspaces.json", JSON.stringify(document([first, second])))
    const saved = await read(storage)
    expect(saved.workspaces.map(w => [w.id, w.mainWorkerId, w.plugins?.[0]?.id, w.workflows?.[0]?.revision])).toEqual([
      ["first", "worker-first", "example", 1], ["second", "worker-second", "example", 1]
    ])
    first.plugins = [plugin("b".repeat(40))]
    first.workflows = [workflow(2)]
    await storage.write("local", "workspaces.json", JSON.stringify(document([first, second])))
    await storage.write("local", "workflows.json", JSON.stringify({ runs: [run], scheduleCursors: { "first:example:cron": "2026-01-01T00:00:00Z" } }))
    expect(JSON.parse((await storage.read("local", "workflows.json"))!)).toEqual({ runs: [run], scheduleCursors: { "first:example:cron": "2026-01-01T00:00:00Z" } })
    // Removing the current definition does not erase its audit revisions.
    first.workflows = []
    await storage.write("local", "workspaces.json", JSON.stringify(document([first, second])))
    await storage.close()
    const runtime = createNodeEvoluRuntime(directory)
    const owner = E.createAppOwner(E.OwnerSecret.orThrow(readFileSync(join(directory, "identity"))))
    const db = await runtime.run.ok(E.createEvolu(storageSchema, { appName: E.AppName.orThrow("ai-hub-storage"), appOwner: owner, transports: [] }))
    const query = E.createQueryBuilder(storageSchema)
    try {
      const workspaces = await db.loadQuery(query(q => q.selectFrom("workspace").selectAll()))
      const plugins = await db.loadQuery(query(q => q.selectFrom("workspacePlugin").selectAll()))
      const definitions = await db.loadQuery(query(q => q.selectFrom("workspaceWorkflow").selectAll().where("isDeleted", "is not", E.sqliteTrue)))
      const revisions = await db.loadQuery(query(q => q.selectFrom("workspaceWorkflowRevision").selectAll()))
      const runs = await db.loadQuery(query(q => q.selectFrom("workflowRun").selectAll()))
      const metadata = await db.loadQuery(query(q => q.selectFrom("runtimeState").selectAll()))
      expect(plugins).toHaveLength(2)
      expect(new Set(plugins.map(p => p.id)).size).toBe(2)
      expect(new Set(workspaces.map(w => w.ownerId)).size).toBe(2)
      for (const p of plugins) expect(p.ownerId).toBe(workspaces.find(w => w.id === p.workspaceId)?.ownerId)
      expect(definitions).toHaveLength(1)
      expect(revisions).toHaveLength(3)
      expect(revisions.map(r => [r.workspaceId, r.revision])).toEqual(expect.arrayContaining(plugins.map(p => [p.workspaceId, 1])))
      expect(runs[0]?.ownerId).toBe(owner.id)
      expect(JSON.parse(String(runs[0]?.payload)).plugins[0].revision).toBe("a".repeat(40))
      expect(JSON.stringify(metadata)).not.toContain('"nodes"')
      expect(JSON.stringify(metadata)).not.toContain('"runs"')
    } finally { await db[Symbol.asyncDispose](); await runtime.dispose() }
  } finally { await storage.close(); rmSync(directory, { recursive: true, force: true }) }
})

it("rejects rewriting an existing workflow revision or storing inline plugin and trigger secrets", async () => {
  const directory = mkdtempSync(join(tmpdir(), "workflow-immutable-"))
  const storage = await openStorage(directory)
  const original = workspace("team")
  try {
    await storage.write("local", "workspaces.json", JSON.stringify(document([original])))
    const changed = structuredClone(original)
    changed.workflows![0]!.name = "Changed without revision"
    await expect(storage.write("local", "workspaces.json", JSON.stringify(document([changed])))).rejects.toThrow("immutable")
    expect((await read(storage)).workspaces[0]?.workflows?.[0]?.name).toBe("Example 1")
    const inlinePluginSecret = { ...original, plugins: [{ ...plugin(), secret: "never-in-evolu" }] }
    await expect(storage.write("local", "workspaces.json", JSON.stringify(document([inlinePluginSecret])))).rejects.toThrow()
    const inlineTriggerSecret = structuredClone(original)
    Object.assign(inlineTriggerSecret.workflows![0]!.triggers[1]!, { secret: "never-in-evolu" })
    await expect(storage.write("local", "workspaces.json", JSON.stringify(document([inlineTriggerSecret])))).rejects.toThrow()
    const saved = (await storage.read("local", "workspaces.json"))!
    expect(saved).not.toContain("never-in-evolu")
    expect(saved).toContain("webhook-key")
  } finally { await storage.close(); rmSync(directory, { recursive: true, force: true }) }
})

it("syncs workspace workflow configuration through a real Evolu relay without sharing dispatch history or another workspace", async () => {
  const directory = mkdtempSync(join(tmpdir(), "workflow-sync-"))
  const relay = await testRelay(directory)
  const alice = await openStorage(join(directory, "alice")), bob = await openStorage(join(directory, "bob"))
  try {
    await alice.setRelays([relay.url])
    await alice.write("local", "workspaces.json", JSON.stringify(document([workspace("team"), workspace("private")])))
    await alice.write("local", "workers.json", JSON.stringify({ workers: [{ id: "worker-team", ownerId: "alice", name: "Workflow worker", workspaces: ["team"], approved: ["team"], roots: [], providers: [], capacity: 1, workflowCapability: 1, endpoint: "http://worker.test", token: "worker-connection-token" }], jobs: [] }))
    await alice.write("local", "workflows.json", JSON.stringify({ runs: [{ id: "private-run", workspaceId: "team", definition: workflow(), workerId: "worker-team", status: "queued" }], scheduleCursors: {} }))
    await bob.write("local", "workspaces.json", JSON.stringify(document([], "bob")))
    await bob.write("local", "workflows.json", JSON.stringify({ runs: [], scheduleCursors: {} }))
    await bob.write("local", "workers.json", JSON.stringify({ workers: [], jobs: [] }))
    const code = await alice.exportInvitation("team", "Team")
    await bob.importInvitation(code, "bob", "Bob")
    await wait(async () => (await read(bob)).workspaces.find(w => w.id === "team")?.workflows?.[0]?.revision === 1)
    const received = await read(bob)
    expect(received.workspaces.map(w => w.id)).toEqual(["team"])
    expect(received.workspaces[0]).toMatchObject({ mainWorkerId: "worker-team", workflowDispatcherId: "dispatcher-alice", plugins: [plugin()], workflows: [workflow()] })
    await wait(async () => JSON.parse((await bob.read("local", "workers.json"))!).workers[0]?.workflowCapability === 1)
    expect(JSON.parse((await bob.read("local", "workflows.json"))!)).toEqual({ runs: [], scheduleCursors: {} })
    const updated = await read(alice)
    updated.workspaces.find(w => w.id === "team")!.workflows = [workflow(2)]
    updated.workspaces.find(w => w.id === "team")!.mainWorkerId = "worker-changed"
    await alice.write("local", "workspaces.json", JSON.stringify(updated))
    await wait(async () => {
      const current = (await read(bob)).workspaces.find(w => w.id === "team")
      return current?.workflows?.[0]?.revision === 2 && current.mainWorkerId === "worker-changed"
    })
    expect((await read(bob)).workspaces[0]?.mainWorkerId).toBe("worker-changed")
    // A cached older definition cannot silently replace a newer synchronized revision.
    await expect(bob.write("local", "workspaces.json", JSON.stringify(received))).rejects.toThrow("stale")
    expect((await read(bob)).workspaces[0]?.workflows?.[0]?.revision).toBe(2)
    expect((await read(bob)).workspaces[0]?.mainWorkerId).toBe("worker-changed")
  } finally { await alice.close(); await bob.close(); await relay.close(); rmSync(directory, { recursive: true, force: true }) }
}, 40_000)
