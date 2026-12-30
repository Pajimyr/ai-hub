import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Layer } from "effect"
import { describe, expect, it } from "vitest"
import { createApplication } from "../src/server/application.ts"
import { HarnessRuntime } from "../src/server/harness/index.ts"
import { fixtureRuntime } from "./fixtures/harness.ts"
import type { TurnRequest } from "../src/server/harness/types.ts"
import type { Decision } from "../src/shared/schema.ts"

const fakeRequest = (overrides: Partial<TurnRequest> = {}): TurnRequest => ({
  model: "default", effort: undefined, prompt: "", files: [], instructions: "", resume: undefined, cwd: "/tmp",
  mode: "full", signal: new AbortController().signal, emit: () => {}, ask: async (): Promise<Decision> => ({ behavior: "allow" }),
  threadId: "thread-1", ...overrides
})

describe("workflows MCP", () => {
  it("lists built-in exports, saves/runs/deletes a workflow for an authorized actor, and rejects an unauthorized one", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ai-hub-workflows-mcp-"))
    const app = createApplication(dir, "owner-token", Layer.succeed(HarnessRuntime, fixtureRuntime))
    try {
      const hub = await app.hub()
      const workflows = await app.workflows()
      const mcp = hub.workflowsMcp!
      const member = hub.disk.value.accounts[0]!.id
      const w = hub.workspace("local")
      w.kind = "server"
      const worker = hub.broker.register(member, "Main")
      Object.assign(worker, { endpoint: "http://127.0.0.1:1", workflowCapability: 1, workflowKeyId: workflows.signingKey(worker.id).keyId, workflowAudience: "fixture-peer", workspaces: ["local"], approved: ["local"] })
      hub.broker.disk.save()
      await workflows.action("local", member, { op: "main-worker", workerId: worker.id })
      const call = async (name: string, args: Record<string, unknown> = {}, request = fakeRequest()) =>
        mcp.turn("local", member, request, () => true, async (next) => {
          const response = await mcp.handle(new Request("http://127.0.0.1/api/workflows/mcp", {
            method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${next.workflowsMcp!.token}` },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })
          }))
          const body = await response.json() as { result: { isError?: boolean; content: { text: string }[] } }
          if (body.result.isError) throw new Error(body.result.content[0]!.text)
          return JSON.parse(body.result.content[0]!.text) as unknown
        })

      const list = await call("workflows_plugins")
      expect(list).toContainEqual(expect.objectContaining({ id: "core", exports: expect.objectContaining({ steps: expect.arrayContaining(["echo", "text", "math", "condition"]) }) }))

      const saved = await call("workflows_save", {
        id: "mcp-demo", name: "MCP demo", enabled: true,
        nodes: [{ id: "step1", kind: "step", pluginId: "core", export: "text", input: { value: "{{input.name}}", case: "upper" } }],
        triggers: [{ id: "manual", kind: "manual", enabled: true }]
      })
      expect(saved).toMatchObject({ id: "mcp-demo", revision: 1 })

      const fetched = await call("workflows_get", { id: "mcp-demo" })
      expect(fetched).toMatchObject({ id: "mcp-demo", name: "MCP demo" })

      const listed = await call("workflows_list")
      expect(listed).toContainEqual(expect.objectContaining({ id: "mcp-demo", steps: 1 }))

      // No main worker is assigned in this fixture, so the run is accepted but stays queued; wait=false returns immediately.
      const run = await call("workflows_run", { id: "mcp-demo", input: { name: "ada" }, wait: false }) as { id: string; status: string }
      expect(run.status).toBe("queued")

      const runs = await call("workflows_runs", { id: "mcp-demo" })
      expect(runs).toContainEqual(expect.objectContaining({ id: run.id, workflowId: "mcp-demo" }))

      await call("workflows_delete", { id: "mcp-demo" })
      expect(await call("workflows_list")).not.toContainEqual(expect.objectContaining({ id: "mcp-demo" }))

      // A plain member (not admin/owner) can still read, but workflows_save must enforce its own authorization.
      const outsider = "stranger"
      hub.disk.value.accounts.push({ id: outsider, name: "Stranger", token: "stranger-token" })
      hub.workspace("local").members[outsider] = "member"
      await expect(mcp.turn("local", outsider, fakeRequest({ threadId: "thread-2" }), () => true, async (next) => {
        const response = await mcp.handle(new Request("http://127.0.0.1/api/workflows/mcp", {
          method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${next.workflowsMcp!.token}` },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "workflows_save", arguments: { id: "nope2", name: "Nope", enabled: true, nodes: [{ id: "s", kind: "step", pluginId: "core", export: "echo", input: {} }], triggers: [] } } })
        }))
        const body = await response.json() as { result: { isError?: boolean; content: { text: string }[] } }
        if (body.result.isError) throw new Error(body.result.content[0]!.text)
      })).rejects.toThrow()

      // Plan mode blocks mutating tools outright.
      await expect(mcp.turn("local", member, fakeRequest({ mode: "plan" }), () => true, async (next) => {
        const response = await mcp.handle(new Request("http://127.0.0.1/api/workflows/mcp", {
          method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${next.workflowsMcp!.token}` },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "workflows_delete", arguments: { id: "mcp-demo" } } })
        }))
        const body = await response.json() as { result: { isError?: boolean; content: { text: string }[] } }
        if (body.result.isError) throw new Error(body.result.content[0]!.text)
      })).rejects.toThrow(/plan mode/)
    } finally { await app.dispose(); rmSync(dir, { recursive: true, force: true }) }
  })
})
