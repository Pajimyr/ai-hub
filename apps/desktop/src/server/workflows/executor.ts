import { chmodSync, mkdirSync } from "node:fs"
import { join } from "node:path"
import { Mastra } from "@mastra/core/mastra"
import { LibSQLStore } from "@mastra/libsql"
import { installedPluginSchema, workflowDefinitionSchema, type WorkflowJob, type WorkflowResult } from "../../shared/workflows.ts"
import { WorkerDisk } from "../worker-storage.ts"
import { compileWorkflow } from "./compiler.ts"
import { instantiatePlugin, loadPlugins } from "./plugins.ts"

interface Receipt { job: WorkflowJob; result: WorkflowResult }
interface ActiveRun { controller: AbortController; done: Promise<void>; cancel?: () => Promise<void> }
export interface WorkerWorkflowOptions { sources?: string[]; config?: Record<string, unknown> }
/** Receipt tombstones are local to the worker and outlive command acknowledgement. */
export class WorkerWorkflowExecutor {
  readonly disk: WorkerDisk<{ receipts: Receipt[]; cancelled?: string[] }>
  readonly active = new Map<string, ActiveRun>()
  private stopped = false
  constructor(readonly dataDir: string, readonly options: WorkerWorkflowOptions = {}) {
    this.disk = new WorkerDisk(join(dataDir, "workflow-receipts.json"), () => ({ receipts: [] }))
    for (const receipt of this.disk.value.receipts) if (["queued", "running"].includes(receipt.result.status))
      receipt.result = { ...receipt.result, status: "interrupted", updatedAt: Date.now(), error: "Worker restarted. Side effects may have occurred; this run will not replay automatically." }
    this.disk.save()
  }
  results(): WorkflowResult[] { return structuredClone(this.disk.value.receipts.map(receipt => receipt.result)) }
  async accept(jobs: WorkflowJob[], allowedWorkspaces: string[]): Promise<void> {
    if (this.stopped) throw new Error("Workflow executor is stopped")
    const accepted: Receipt[] = []
    for (const job of jobs) {
      if (!job || !/^[\w-]{1,120}$/.test(job.id) || !/^[\w-]{1,120}$/.test(job.workspaceId) || !allowedWorkspaces.includes(job.workspaceId))
        throw new Error("Invalid workflow run or unauthorized workspace")
      workflowDefinitionSchema.parse(job.definition)
      job.plugins.forEach(plugin => installedPluginSchema.parse(plugin))
      const previous = this.disk.value.receipts.find(receipt => receipt.job.id === job.id)
      if (previous) {
        if (JSON.stringify(previous.job) !== JSON.stringify(job)) throw new Error("Workflow run ID was reused with a different immutable request")
        continue
      }
      if (accepted.some(receipt => receipt.job.id === job.id)) throw new Error("Duplicate workflow job ID in command")
      accepted.push({ job: structuredClone(job), result: { id: job.id, status: this.disk.value.cancelled?.includes(job.id) ? "cancelled" : "queued", updatedAt: Date.now() } })
    }
    this.disk.value.receipts.push(...accepted)
    this.disk.save()
    await this.disk.flush()
    for (const receipt of accepted) {
      if (receipt.result.status === "cancelled") continue
      const state: ActiveRun = { controller: new AbortController(), done: Promise.resolve() }
      this.active.set(receipt.job.id, state)
      state.done = this.execute(receipt, state).finally(() => this.active.delete(receipt.job.id))
    }
  }
  cancel(ids: string[]): void {
    for (const id of ids) {
      if (typeof id !== "string" || !/^[\w-]{1,120}$/.test(id)) continue
      this.disk.value.cancelled ??= []
      if (!this.disk.value.cancelled.includes(id)) this.disk.value.cancelled.push(id)
      this.disk.save()
      const receipt = this.disk.value.receipts.find(candidate => candidate.job.id === id)
      if (!receipt || !["queued", "running", "suspended"].includes(receipt.result.status)) continue
      receipt.result = { ...receipt.result, status: "cancelled", updatedAt: Date.now() }
      this.disk.save()
      this.active.get(id)?.controller.abort()
      void this.active.get(id)?.cancel?.().catch(error => console.error("Workflow cancellation:", String(error)))
    }
  }
  private async execute(receipt: Receipt, active: ActiveRun): Promise<void> {
    const { job } = receipt
    const cancelled = () => receipt.result.status === "cancelled"
    let storage: LibSQLStore | undefined, mastra: Mastra | undefined
    try {
      const context = {
        workspaceId: job.workspaceId, runId: job.id, signal: active.controller.signal,
        config: this.options.config ?? JSON.parse(process.env.AI_HUB_PLUGIN_CONFIG ?? "{}") as Record<string, unknown>,
        secret: (reference: string) => /^[A-Za-z][\w-]{0,79}$/.test(reference) ? process.env[`AI_HUB_PLUGIN_SECRET_${reference}`] : undefined
      }
      const registry = await loadPlugins(job.plugins, join(this.dataDir, "workflow-plugins"), context, this.options)
      if (cancelled() || this.stopped) return
      let input = job.input
      if (job.webhook) {
        const ref = job.webhook.handler
        const plugin = registry.plugins.get(ref.pluginId)
        const exports = plugin ? await instantiatePlugin(plugin, context) : undefined
        if (cancelled() || this.stopped) return
        const handler = exports?.webhooks?.[ref.export]
        if (!handler) throw new Error("Webhook handler is unavailable at the pinned plugin revision")
        input = await handler({ headers: job.webhook.headers, body: job.webhook.body, rawBody: job.webhook.rawBody }, context)
      }
      if (cancelled() || this.stopped) return
      const workflowId = `${job.workspaceId}-${job.definition.id}-r${job.definition.revision}-${job.id}`
      const { workflow } = await compileWorkflow(job.definition, registry, workflowId)
      const directory = join(this.dataDir, "mastra", job.workspaceId)
      mkdirSync(directory, { recursive: true, mode: 0o700 })
      storage = new LibSQLStore({ id: `workflow-${job.id}`, url: `file:${join(directory, `${job.id}.db`)}` })
      await storage.init()
      chmodSync(join(directory, `${job.id}.db`), 0o600)
      mastra = new Mastra({ workflows: { [workflowId]: workflow }, storage, logger: false })
      const run = await mastra.getWorkflow(workflowId).createRun({ runId: job.id, resourceId: job.workspaceId })
      active.cancel = () => run.cancel()
      if (cancelled() || this.stopped) { await run.cancel(); return }
      receipt.result = { id: job.id, status: "running", updatedAt: Date.now() }
      this.disk.save()
      const result = await run.start({ inputData: input })
      if (cancelled() || this.stopped) return
      if (result.status === "success") receipt.result = { id: job.id, status: "success", output: result.result, updatedAt: Date.now() }
      else receipt.result = { id: job.id, status: result.status === "suspended" ? "suspended" : String(result.status) === "canceled" ? "cancelled" : "failed", error: "error" in result ? String(result.error) : `Mastra workflow ${result.status}`, updatedAt: Date.now() }
      this.disk.save()
    } catch (error) {
      if (receipt.result.status !== "cancelled" && !this.stopped) {
        receipt.result = { id: job.id, status: "failed", error: String(error), updatedAt: Date.now() }
        this.disk.save()
      }
    } finally {
      try { await mastra?.shutdown() } catch (error) { console.error("Mastra cleanup:", String(error)) }
      try { await storage?.close() } catch (error) { console.error("Mastra storage cleanup:", String(error)) }
    }
  }
  async close(): Promise<void> {
    this.stopped = true
    for (const receipt of this.disk.value.receipts) if (["queued", "running"].includes(receipt.result.status))
      receipt.result = { ...receipt.result, status: "interrupted", updatedAt: Date.now(), error: "Worker stopped; side effects may have occurred" }
    this.disk.save()
    await Promise.all([...this.active.values()].map(async active => { active.controller.abort(); await active.cancel?.(); await active.done }))
    await this.disk.close()
  }
}
