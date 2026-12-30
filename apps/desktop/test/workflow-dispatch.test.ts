import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createHmac } from "node:crypto"
import { Layer } from "effect"
import { describe, expect, it } from "vitest"
import { createApplication } from "../src/server/application.ts"
import { HarnessRuntime } from "../src/server/harness/index.ts"
import { fixtureRuntime } from "./fixtures/harness.ts"
import { newAccount } from "../src/server/workspaces/hub.ts"
import { nextCron, validateDefinition } from "../src/server/workflows/validation.ts"
import type { InstalledPlugin, WorkflowDefinition } from "../src/shared/workflows.ts"

const plugin: InstalledPlugin = { id: "sample", source: "https://example.test/plugin.git", revision: "a".repeat(40), installedAt: 1, installedBy: "owner",
  manifest: { apiVersion: 1, id: "sample", name: "Sample", entry: "index.mjs", exports: { tools: ["echo"], steps: [], workflows: [], webhooks: ["event"] } } }
const definition: WorkflowDefinition = { version: 1, id: "hello", revision: 1, name: "Hello", enabled: true,
  nodes: [{ id: "echo", kind: "tool", pluginId: "sample", export: "echo", input: { text: "{{input.text}}" } }],
  triggers: [{ id: "manual", kind: "manual", enabled: true }, { id: "hook", kind: "webhook", enabled: true, auth: "bearer", secretRef: "hook" },
    { id: "schedule", kind: "cron", enabled: true, cron: "* * * * *", timezone: "Europe/Prague", input: { text: "scheduled" } }] }

describe("workflow validation and durable dispatch", () => {
  it("validates cron/timezones, exports and duplicate nodes", () => {
    expect(nextCron(definition.triggers[2]!, new Date("2026-03-29T00:59:00Z")).toISOString()).toBe("2026-03-29T01:00:00.000Z")
    expect(() => nextCron({ id: "bad", kind: "cron", enabled: true, cron: "bad" }, new Date())).toThrow()
    expect(() => nextCron({ id: "bad", kind: "cron", enabled: true, cron: "* * * * *", timezone: "Invalid/Zone" }, new Date())).toThrow()
    expect(() => validateDefinition({ ...definition, nodes: [definition.nodes[0], definition.nodes[0]] }, [plugin])).toThrow()
    expect(() => validateDefinition(definition, [])).toThrow()
  })
  it("authorizes selection/manual/cancel and pins queued jobs across reconnect, main changes, revocation and restart", async () => {
    const dir = mkdtempSync(join(tmpdir(), "workflow-dispatch-"))
    let app = createApplication(dir, "owner-token", Layer.succeed(HarnessRuntime, fixtureRuntime))
    const request = async (body?: unknown, token = "owner-token", workspace = "local") => {
      const response = await app.handle(new Request(`http://127.0.0.1/api/workspaces/workflows?workspace=${workspace}`, {
        method: body ? "POST" : "GET", headers: { host: "127.0.0.1", cookie: `aihub_token=${token}`, "content-type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {})
      }))
      return { status: response.status, data: await response.json() }
    }
    try {
      let hub = await app.hub(), service = await app.workflows()
      const w = hub.workspace("local")
      w.kind = "server"; w.plugins = [plugin]
      const worker = hub.broker.register("owner", "Main")
      Object.assign(worker, { endpoint: "http://127.0.0.1:1", workflowCapability: 1, workflowKeyId: service.signingKey(worker.id).keyId, workflowAudience: "fixture-peer", workspaces: ["local"], approved: ["local"] })
      const second = hub.broker.register("owner", "Second")
      Object.assign(second, { endpoint: "http://127.0.0.1:2", workflowCapability: 1, workflowKeyId: service.signingKey(second.id).keyId, workflowAudience: "fixture-peer", workspaces: ["local"], approved: ["local"] })
      hub.broker.disk.save(); hub.disk.save()
      expect((await request({ op: "main-worker", workerId: "invalid" })).status).toBe(409)
      expect((await request({ op: "main-worker", workerId: worker.id })).status).toBe(200)
      service.authority.approvePlugin("local", plugin)
      const heartbeat = { id: "heartbeat", jobs: [], workspaces: ["local"], providerSettings: {}, cancel: [], decisions: [], acknowledgements: [], workflows: { jobs: [], cancel: [] } } as import("../src/server/workspaces/protocol.ts").WorkerCommand
      service.sign(heartbeat, { ...worker, id: "unapproved", endpoint: "http://attacker.invalid" })
      expect(heartbeat.workflows?.signature).toBeUndefined()
      service.sign(heartbeat, worker)
      expect(heartbeat.workflows?.signature).toBeTruthy()
      service.sign(heartbeat, { ...worker, endpoint: "http://attacker.invalid" })
      expect(heartbeat.workflows?.signature).toBeUndefined()
      expect((await request({ op: "workflow-save", definition })).status).toBe(200)
      const saved = (await request()).data.workflows[0]
      expect(saved.revision).toBe(1)
      expect((await request({ op: "workflow-save", definition: { ...saved, revision: 2 } })).status).toBe(409)
      expect((await request({ op: "plugin-install", source: plugin.source })).status).toBe(400)
      const accepted = await request({ op: "workflow-run", id: "hello", eventId: "manual-one", input: { text: "hello" } })
      expect(accepted.status).toBe(200)
      expect(accepted.data.status).toBe("queued")
      expect((await request({ op: "workflow-run", id: "hello", eventId: "manual-one", input: {} })).data.id).toBe(accepted.data.id)
      expect(accepted.data.plugins.find((p: InstalledPlugin) => p.id === plugin.id).revision).toBe(plugin.revision)
      const poll = { capacity: 1, workspaces: ["local"], roots: [], providers: [], active: [], workflowCapability: 1 as const, workflowActive: [] }
      expect(service.command(second.id, poll).jobs).toHaveLength(0)
      const offered = service.command(worker.id, poll)
      expect(offered.jobs).toHaveLength(1)
      expect(offered.jobs[0]).not.toHaveProperty("status")
      service.ingest(worker.id, [{ id: accepted.data.id, status: "queued", updatedAt: Date.now() }])
      expect(service.disk.value.runs[0]?.status).toBe("running")
      expect(service.command(worker.id, { ...poll, workflowActive: [accepted.data.id] }).jobs).toHaveLength(0)
      expect((await request({ op: "main-worker", workerId: second.id })).status).toBe(200)
      expect(service.disk.value.runs[0]?.workerId).toBe(worker.id)
      expect(service.command(second.id, poll).jobs).toHaveLength(0)
      service.ingest(second.id, [{ id: accepted.data.id, status: "success", updatedAt: 1 }])
      expect(service.disk.value.runs[0]?.status).toBe("running")
      const account = newAccount("Other")
      hub.disk.value.accounts.push(account)
      hub.workspace("local").members[account.id] = "member"; hub.disk.save()
      await request({ op: "main-worker", workerId: second.id })
      expect((await request({ op: "main-worker", workerId: second.id }, account.token)).status).toBe(403)
      const memberRun = await request({ op: "workflow-run", id: "hello", eventId: "member-one", input: {} }, account.token)
      expect(memberRun.status).toBe(200)
      hub.workspace("local").members[account.id] = "owner"; hub.disk.save()
      expect((await request({ op: "workflow-cancel", id: memberRun.data.id }, account.token)).status).toBe(403)
      delete hub.workspace("local").members[account.id]; hub.disk.save()
      expect(service.command(second.id, poll).cancel).toContain(memberRun.data.id)
      expect((await request({ op: "secret", name: "hook", value: "private-hook-value" })).status).toBe(200)
      const privateFile = join(dir, "workflow-secrets.json")
      expect(existsSync(privateFile)).toBe(true)
      expect(readFileSync(privateFile, "utf8")).toContain("private-hook-value")
      expect(() => service.webhook("local", "hello", "hook", '{"text":"hook"}', { "x-event-id": "hook-one", authorization: "Bearer wrong" })).toThrow("autentizace")
      const hook = service.webhook("local", "hello", "hook", '{"text":"hook"}', { "x-event-id": "hook-one", authorization: "Bearer private-hook-value" })
      expect(hook.status).toBe("queued")
      expect(JSON.stringify(hook)).not.toContain("private-hook-value")
      const signedDefinition = structuredClone(hub.workspace("local").workflows![0]!)
      signedDefinition.triggers.find(trigger => trigger.id === "hook")!.auth = "hmac-sha256"
      expect((await request({ op: "workflow-save", definition: signedDefinition })).status).toBe(200)
      const raw = '{"text":"signed"}'
      const signature = `sha256=${createHmac("sha256", "private-hook-value").update(raw).digest("hex")}`
      expect(() => service.webhook("local", "hello", "hook", raw + " ", { "x-event-id": "signed-one", "x-hub-signature-256": signature })).toThrow("autentizace")
      expect(service.webhook("local", "hello", "hook", raw, { "x-event-id": "signed-one", "x-hub-signature-256": signature }).status).toBe("queued")
      const definitions = hub.workspace("local").workflows
      Reflect.set(hub.workspace("local"), "workflows", [{}])
      expect(() => service.tick(new Date())).not.toThrow()
      Reflect.set(hub.workspace("local"), "workflows", definitions)
      const tampered = hub.workspace("local").workflows![0]!
      tampered.triggers.push({ id: "malicious", kind: "cron", enabled: true, cron: "bad", timezone: "Invalid/Zone" })
      expect(() => service.tick(new Date())).not.toThrow()
      expect(() => service.accept("local", "hello", "manual", "unapproved", {}, "owner")).toThrow("schválit")
      tampered.triggers.pop()
      hub.disk.refresh()
      const gap = service.accept("local", "hello", "manual", "crash-gap", {}, "owner")
      expect(service.command(second.id, { ...poll, capacity: 64 }).jobs.some(job => job.id === gap.id)).toBe(true)
      service.command(second.id, poll)
      expect(service.disk.value.runs.find(run => run.id === gap.id)?.status).toBe("interrupted")
      const connection = hub.broker.disk.value.workers.find(candidate => candidate.id === second.id)!
      const endpoint = connection.endpoint
      connection.endpoint = "http://attacker.invalid"
      expect(() => service.accept("local", "hello", "manual", "tampered-worker", {}, "owner")).toThrow("main worker")
      connection.endpoint = endpoint
      const start = new Date("2026-12-12T10:00:00Z")
      service.tick(start); service.tick(new Date("2026-12-12T10:01:00Z")); service.tick(new Date("2026-12-12T10:01:00Z"))
      expect(service.disk.value.runs.filter(r => r.triggerId === "schedule")).toHaveLength(1)
      const originalId = accepted.data.id
      await app.dispose()
      app = createApplication(dir, "owner-token", Layer.succeed(HarnessRuntime, fixtureRuntime))
      hub = await app.hub(); service = await app.workflows()
      expect(service.disk.value.runs.find(r => r.id === originalId)?.status).toBe("running")
      expect(service.command(worker.id, { ...poll, workflowActive: [originalId] }).jobs).toHaveLength(0)
      expect((await request({ op: "workflow-cancel", id: originalId })).status).toBe(200)
      service.ingest(worker.id, [{ id: originalId, status: "success", updatedAt: Date.now() }])
      expect(service.disk.value.runs.find(r => r.id === originalId)?.status).toBe("cancelled")
      expect(service.remove(worker.id)).toContain(originalId)
      const revokeCommand: typeof heartbeat = { ...heartbeat, id: "revoked-cancel", workspaces: ["local"], workflows: { jobs: [], cancel: [originalId] } }
      service.sign(revokeCommand, worker)
      expect(revokeCommand.workspaces).toEqual([])
      expect(revokeCommand.configureProviders).toBe(false)
      expect(revokeCommand.workflows?.signature).toBeTruthy()
    } finally { await app.dispose(); rmSync(dir, { recursive: true, force: true }) }
  }, 30_000)
})

it("keeps authoritative role downgrades and worker revocations when shared metadata is restored", async () => {
  const { WorkflowAuthority } = await import("../src/server/workflows/authority.ts")
  const dir = mkdtempSync(join(tmpdir(), "workflow-authority-"))
  const authority = new WorkflowAuthority(dir)
  const workspace = { id: "team", name: "Team", kind: "server" as const, members: { owner: "owner" as const, admin: "admin" as "admin" | "member" }, invitations: [], resources: { mcps: [], skills: [], sources: [], maxMode: "ask" as const }, pipelines: [], mainWorkerId: "worker" }
  const connection = { id: "worker", endpoint: "https://worker.example", ownerId: "owner", token: "connection-private" }
  try {
    authority.bind(workspace, "worker", connection)
    expect(authority.role(workspace, "admin")).toBe("admin")
    authority.downgrade("team", "admin", "member")
    expect(authority.role(workspace, "admin")).toBe("member")
    authority.revoke("team", "admin")
    expect(() => authority.role(workspace, "admin")).toThrow()
    expect(authority.trustedConnection("team", "worker", connection)).toBe(true)
    authority.revokeWorker("worker", "team")
    const restored = new WorkflowAuthority(dir)
    expect(restored.trustedConnection("team", "worker", connection)).toBe(false)
    expect(() => restored.role(workspace, "admin")).toThrow()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
