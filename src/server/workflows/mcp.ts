import { randomUUID } from "node:crypto"
import { terminalWorkflowStatuses } from "../../shared/workflows.ts"
import type { TurnRequest } from "../harness/types.ts"
import type { Workflows } from "./service.ts"

const definitions = [
  ["list", "List this workspace's workflows: id, name, enabled, trigger summary, step count.", {}, [], false],
  ["get", "Read one workflow's full definition (nodes, triggers, templated input).", { id: { type: "string" } }, ["id"], false],
  ["plugins", "List available plugins and their tool/step/workflow/webhook exports, including the always-available 'core' built-ins (echo, text, math, condition). Use pluginId/kind/export from here as node.pluginId/node.kind/node.export.", {}, [], false],
  ["runs", "List recent runs, optionally filtered by workflow id.", { id: { type: "string" }, limit: { type: "number" } }, [], false],
  ["save", "Create or update a workflow. For an update, pass the current 'revision' from workflows_get (optimistic concurrency); omit it to create a new workflow. Node input is JSON where strings may contain {{input.x}} (the run's input) or {{outputs.stepId.x}} (an earlier step's output), resolved before the step runs.",
    { id: { type: "string" }, name: { type: "string" }, enabled: { type: "boolean" }, revision: { type: "number" },
      nodes: { type: "array", items: { type: "object", properties: { id: { type: "string" }, kind: { type: "string", enum: ["tool", "step", "workflow"] }, pluginId: { type: "string" }, export: { type: "string" }, input: {} }, required: ["id", "kind", "pluginId", "export", "input"] } },
      triggers: { type: "array", items: { type: "object", properties: { id: { type: "string" }, kind: { type: "string", enum: ["manual", "webhook", "cron"] }, enabled: { type: "boolean" }, cron: { type: "string" }, timezone: { type: "string" }, input: {}, auth: { type: "string", enum: ["none", "bearer", "hmac-sha256"] }, secretRef: { type: "string" } }, required: ["id", "kind", "enabled"] } }
    }, ["id", "name", "enabled", "nodes", "triggers"], true],
  ["delete", "Delete a workflow.", { id: { type: "string" } }, ["id"], true],
  ["run", "Run a workflow's manual trigger with the given input and, by default, wait up to 25s for it to finish. Pass wait=false to return immediately with the queued run.", { id: { type: "string" }, input: {}, wait: { type: "boolean" } }, ["id"], true]
] as const
export const WORKFLOWS_INSTRUCTIONS = "\nThe internal ai_hub_workflows MCP manages this workspace's automation workflows (Mastra-backed, plugin steps). Start with workflows_plugins to see available step exports, then workflows_list/workflows_get before workflows_save. workflows_run executes real side effects on the main worker."
interface Capability { workspaceId: string; actorId: string; request: TurnRequest; valid: () => boolean }

/** Stateless Streamable HTTP MCP. Credentials are scoped to one active agent turn and act as that turn's actor. */
export class WorkflowsMcp {
  private capabilities = new Map<string, Capability>()
  constructor(readonly workflows: Workflows) {}
  async turn<A>(workspaceId: string, actorId: string, request: TurnRequest, valid: () => boolean, execute: (request: TurnRequest) => Promise<A>): Promise<A> {
    if (!request.threadId) return execute(request)
    const token = randomUUID()
    this.capabilities.set(token, { workspaceId, actorId, request, valid })
    try { return await execute({ ...request, workflowsMcp: { url: "/api/workflows/mcp", token }, instructions: request.instructions + WORKFLOWS_INSTRUCTIONS }) }
    finally { this.capabilities.delete(token) }
  }
  async handle(request: Request): Promise<Response> {
    const token = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? ""
    const capability = this.capabilities.get(token)
    const origin = request.headers.get("origin")
    if (origin && origin !== (process.env.AI_HUB_PUBLIC_ORIGIN ?? new URL(request.url).origin)) return new Response("Forbidden Origin", { status: 403 })
    if (!capability || capability.request.signal.aborted || !capability.valid()) return new Response("Workflows capability expired", { status: 401 })
    if (request.method === "DELETE") return new Response(null, { status: 200 })
    if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST, DELETE" } })
    if (!request.headers.get("content-type")?.startsWith("application/json")) return new Response("Expected JSON", { status: 415 })
    const raw = await request.text()
    if (raw.length > 256_000) return new Response("Request too large", { status: 413 })
    let input: { jsonrpc?: string; id?: string | number; method?: string; params?: { protocolVersion?: string; name?: string; arguments?: unknown } }
    try { input = JSON.parse(raw) } catch { return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 }) }
    if (!input || input.jsonrpc !== "2.0" || typeof input.method !== "string") return new Response("Invalid JSON-RPC", { status: 400 })
    if (input.id === undefined) return new Response(null, { status: 202 })
    const reply = (result: unknown) => Response.json({ jsonrpc: "2.0", id: input.id, result })
    if (input.method === "initialize") return reply({ protocolVersion: ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"].includes(input.params?.protocolVersion ?? "") ? input.params!.protocolVersion : "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "ai-hub-workflows", version: "1.0.0" } })
    if (input.method === "ping") return reply({})
    if (input.method === "tools/list") return reply({ tools: definitions.map(([action, description, properties, required, mutates]) => ({ name: `workflows_${action}`, description, inputSchema: { type: "object", properties, required, additionalProperties: false }, annotations: { readOnlyHint: !mutates, openWorldHint: false } })) })
    if (input.method !== "tools/call") return Response.json({ jsonrpc: "2.0", id: input.id, error: { code: -32601, message: "Method not found" } })
    try {
      const definition = definitions.find(([action]) => `workflows_${action}` === input.params?.name)
      if (!definition) throw new Error("Unknown workflows tool")
      const [action, , , required, mutates] = definition
      const args = (input.params?.arguments ?? {}) as Record<string, unknown>
      if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("Expected tool arguments")
      for (const name of required) if (!(name in args)) throw new Error(`Missing ${name}`)
      if (mutates) {
        if (capability.request.mode === "plan") throw new Error("Workflow changes are disabled in plan mode; use workflows_list/get/plugins/runs.")
        if (capability.request.mode !== "full") {
          const decision = await capability.request.ask({ title: `Workflow: ${action}`, detail: JSON.stringify(args), canRemember: false })
          if (decision.behavior !== "allow") throw new Error("Workflow action denied by the user")
        }
      }
      if (capability.request.signal.aborted || !capability.valid()) throw new Error("Workflows capability expired")
      const result = await this.run(action, capability, args)
      return reply({ content: [{ type: "text", text: (typeof result === "string" ? result : JSON.stringify(result) ?? "null").slice(0, 60_000) }] })
    } catch (error) { return reply({ isError: true, content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }] }) }
  }
  private async run(action: string, capability: Capability, args: Record<string, unknown>): Promise<unknown> {
    const { workspaceId, actorId } = capability
    switch (action) {
      case "list": {
        const state = this.workflows.state(workspaceId, actorId)
        return state.workflows.map(workflow => ({ id: workflow.id, name: workflow.name, enabled: workflow.enabled, revision: workflow.revision,
          steps: workflow.nodes.length, triggers: workflow.triggers.map(trigger => ({ id: trigger.id, kind: trigger.kind, enabled: trigger.enabled })) }))
      }
      case "plugins": {
        const state = this.workflows.state(workspaceId, actorId)
        return state.plugins.map(plugin => ({ id: plugin.id, name: plugin.manifest.name, source: plugin.source, exports: plugin.manifest.exports }))
      }
      case "get": {
        const found = this.workflows.state(workspaceId, actorId).workflows.find(workflow => workflow.id === args.id)
        if (!found) throw new Error(`Workflow ${String(args.id)} neexistuje`)
        return found
      }
      case "runs": {
        const limit = Math.max(1, Math.min(Number(args.limit) || 20, 100))
        return this.workflows.state(workspaceId, actorId).runs
          .filter(run => !args.id || run.definition.id === args.id)
          .toSorted((a, b) => b.createdAt - a.createdAt).slice(0, limit)
          .map(run => ({ id: run.id, workflowId: run.definition.id, triggerId: run.triggerId, status: run.status, output: run.output, error: run.error, createdAt: run.createdAt, updatedAt: run.updatedAt }))
      }
      case "save": {
        const definition = { version: 1, revision: 1, ...args }
        await this.workflows.action(workspaceId, actorId, { op: "workflow-save", definition })
        return this.workflows.state(workspaceId, actorId).workflows.find(workflow => workflow.id === args.id)
      }
      case "delete":
        await this.workflows.action(workspaceId, actorId, { op: "workflow-delete", id: args.id })
        return { ok: true }
      case "run": {
        const run = await this.workflows.action(workspaceId, actorId, { op: "workflow-run", id: args.id, eventId: randomUUID(), input: args.input ?? {} })
        if (args.wait === false || !("id" in (run as object))) return run
        const id = (run as { id: string }).id
        const deadline = Date.now() + 25_000
        let current = run
        while (!terminalWorkflowStatuses.includes((current as { status: typeof terminalWorkflowStatuses[number] }).status) && Date.now() < deadline) {
          await new Promise(resolve => setTimeout(resolve, 500))
          current = this.workflows.state(workspaceId, actorId).runs.find(candidate => candidate.id === id) ?? current
        }
        return current
      }
      default: throw new Error("Unknown workflows tool")
    }
  }
}
