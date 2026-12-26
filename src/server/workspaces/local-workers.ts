import { flushDatabase } from "../database.ts"
import { randomUUID } from "node:crypto"
import { homedir } from "node:os"
import { isAbsolute, join } from "node:path"
import { existsSync, mkdirSync } from "node:fs"
import type { HarnessId } from "../../shared/schema.ts"
import type { LocalWorkerConfig, WorkerInfo } from "../../shared/workspaces.ts"
import type { HarnessRuntime } from "../harness/index.ts"
import type { TurnRequest } from "../harness/types.ts"
import { checkProvider, configuredProviderInfo } from "../harness/settings.ts"
import { Broker } from "./broker.ts"
import { workerDirectory } from "./files.ts"
import { materializeSkills } from "./resources.ts"

/** Managed by the application, using the same queue and SDK execution as external workers. */
export class LocalWorkers {
  private stopped = false
  readonly active = new Map<string, { workerId: string; workspaceId: string; cwd: string; controller: AbortController; done: Promise<void> }>()
  constructor(readonly broker: Broker, readonly runtime: HarnessRuntime["Service"], readonly dataDir: string) {}

  configure(workspaceId: string, ownerId: string, config: LocalWorkerConfig, workerId?: string): WorkerInfo {
    if (!Number.isInteger(config.capacity) || config.capacity < 1 || config.capacity > 64)
      throw new Error("Kapacita musí být 1 až 64")
    if (!config.roots.length || config.roots.some(root => !isAbsolute(root)))
      throw new Error("Vyberte alespoň jeden absolutní adresář")
    for (const root of config.roots) workerDirectory(root, [root])
    if (config.providers.some(id => !this.runtime.infos.some(info => info.id === id)))
      throw new Error("Neznámý provider")
    let worker = this.broker.disk.value.workers.find(w => w.local && (workerId ? w.id === workerId : w.workspaces.includes(workspaceId)))
    if (workerId && !worker) throw new Error("Lokální worker neexistuje")
    if (worker && worker.ownerId !== ownerId) throw new Error("Worker patří jinému provozovateli")
    // Editing a worker (from the device settings) keeps its assignments; only a new worker joins the open workspace.
    const attach = !workerId
    if (!worker) worker = this.broker.register(ownerId, "Lokální worker")
    Object.assign(worker, config, {
      local: true,
      workspaces: attach ? [...new Set([...worker.workspaces, workspaceId])] : worker.workspaces,
      approved: attach ? [...new Set([...worker.approved, workspaceId])] : worker.approved,
      providerIds: config.providers,
      providers: this.runtime.infos.filter(info => config.providers.includes(info.id)).map(info => ({ ...configuredProviderInfo(info, worker!.providerSettings?.[info.id], worker!.providerHealth?.[info.id]?.models), available: worker!.providerHealth?.[info.id]?.available ?? info.available })),
      os: process.platform, lastSeen: config.enabled ? Date.now() : 0
    })
    if (!config.enabled) for (const [id, run] of this.active)
      if (run.workerId === worker.id) { this.broker.cancel(id); run.controller.abort() }
    this.broker.disk.save()
    return this.broker.view().find(info => info.id === worker.id)!
  }

  ensure(workspaceId: string, ownerId: string) {
    if (process.env.AI_HUB_WORK_ROOT) mkdirSync(process.env.AI_HUB_WORK_ROOT, { recursive: true, mode: 0o700 })
    if (!this.broker.disk.value.workers.some(w => w.local && w.workspaces.includes(workspaceId)))
      this.configure(workspaceId, ownerId, { enabled: true, providers: this.runtime.infos.map(p => p.id),
        roots: [...new Set([homedir(), this.dataDir, process.env.AI_HUB_WORK_ROOT].filter((p): p is string => !!p))], capacity: 1 })
  }

  async execute(workspaceId: string, id: HarnessId, request: TurnRequest, workerId?: string) {
    if (this.stopped) throw new Error("Lokální worker je zastavený")
    const worker = this.broker.disk.value.workers.find(w => (!workerId || w.id === workerId) && w.local && w.enabled && w.workspaces.includes(workspaceId) && w.approved.includes(workspaceId) && w.providers.some(p => p.id === id && p.available))
    if (!worker) throw new Error("Zapněte lokální worker a povolte na něm vybraného providera v Nastavení → Workery")
    const cwd = workerDirectory(request.cwd, worker.roots)
    while ([...this.active.values()].filter(r => r.workerId === worker.id).length >= worker.capacity || [...this.active.values()].some(r => r.workerId === worker.id && r.cwd === cwd)) {
      if (request.signal.aborted) return
      if (this.stopped || !worker.enabled || !worker.approved.includes(workspaceId) || !worker.workspaces.includes(workspaceId)) throw new Error("Worker je vypnutý nebo už není přiřazený k workspace")
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    if (request.signal.aborted) return
    if (this.stopped || !worker.enabled || !worker.approved.includes(workspaceId) || !worker.workspaces.includes(workspaceId) || !worker.providers.some(p => p.id === id && p.available)) throw new Error("Provider na lokálním workeru není povolený")
    workerDirectory(request.cwd, worker.roots)
    const controller = new AbortController()
    const signal = AbortSignal.any([request.signal, controller.signal])
    const key = request.replyId ?? randomUUID()
    const done = Promise.resolve().then(async () => {
      await flushDatabase(this.dataDir)
      if (request.project && !existsSync(cwd)) throw new Error("Projekt na workeru neexistuje. Nejdřív připravte Git checkout.")
      mkdirSync(cwd, { recursive: true, mode: 0o700 })
      return this.runtime.execute(id, { ...request, cwd, signal,
        ...(request.browserMcp ? { browserMcp: { ...request.browserMcp, url: new URL(request.browserMcp.url, `http://127.0.0.1:${process.env.PORT ?? 4317}`).href } } : {}),
        ...(request.workflowsMcp ? { workflowsMcp: { ...request.workflowsMcp, url: new URL(request.workflowsMcp.url, `http://127.0.0.1:${process.env.PORT ?? 4317}`).href } } : {}),
        providerSettings: structuredClone(worker.providerSettings?.[id]),
        skillsRoot: request.resources ? materializeSkills(request.resources, join(this.dataDir, "workspaces", workspaceId, "skill-snapshots")) : request.skillsRoot })
    })
    this.active.set(key, { workerId: worker.id, workspaceId, cwd, controller, done })
    try { await done; if (controller.signal.aborted && !request.signal.aborted) throw new Error("Lokální worker byl zastaven") } finally { this.active.delete(key) }
  }

  async tick() {
    for (const worker of this.broker.disk.value.workers.filter(w => w.local && w.enabled)) {
      // Upgrade saved profiles whose health was recorded before model discovery existed.
      for (const id of worker.providerIds ?? []) {
        const settings = worker.providerSettings?.[id]
        if (settings && !worker.providerHealth?.[id]?.models) {
          const health = await checkProvider(id, settings)
          if (worker.providerSettings?.[id] === settings) {
            worker.providerHealth = { ...worker.providerHealth, [id]: health }
            this.broker.disk.save()
          }
        }
      }
      worker.providers = this.runtime.infos.filter(p => worker.providerIds?.includes(p.id)).map(info => ({ ...configuredProviderInfo(info, worker.providerSettings?.[info.id], worker.providerHealth?.[info.id]?.models), available: worker.providerHealth?.[info.id]?.available ?? info.available }))
      const result = this.broker.poll(worker, { capacity: worker.capacity, workspaces: worker.workspaces,
        roots: worker.roots, providers: worker.providers, os: process.platform,
        active: [...this.active].filter(([, run]) => run.workerId === worker.id).map(([id]) => id) })
      await flushDatabase(this.dataDir)
      for (const id of result.cancel) this.active.get(id)?.controller.abort()
      for (const job of result.jobs) {
        // execute owns capacity; avoid counting the job twice while it starts.
        const events = job.events
        const request: TurnRequest = { ...job.request, files: job.request.files.map(({ originalPath, data: _data, ...file }) => ({ ...file, path: originalPath ?? "" })),
          resources: job.resources, signal: new AbortController().signal,
          emit: event => { this.broker.ingest(worker, job.id, events.length, [event]) },
          ask: approval => this.broker.listeners.get(job.id)?.ask(approval) ?? Promise.resolve({ behavior: "deny" }) }
        // The reply ID is also the active job key for cancellation and polling.
        const promise = this.execute(job.workspaceId, job.provider as HarnessId, { ...request, replyId: job.id }, worker.id)
        void promise.catch(error => {
          if (job.status === "running") { job.status = "interrupted"; job.reason = String(error) }
          this.broker.ingest(worker, job.id, events.length, [{ type: "error", message: String(error) }])
        })
          .finally(() => this.broker.ingest(worker, job.id, events.length, [], undefined, true))
      }
    }
  }

  detach(workspaceId: string, workerId: string) {
    for (const [id, run] of this.active) if (run.workspaceId === workspaceId && run.workerId === workerId) { this.broker.cancel(id); run.controller.abort() }
  }

  /** Stops every run of a worker that is being deleted. */
  forget(workerId: string) {
    for (const run of this.active.values()) if (run.workerId === workerId) run.controller.abort()
  }

  async close() {
    this.stopped = true
    for (const run of this.active.values()) run.controller.abort()
    await Promise.allSettled([...this.active.values()].map(run => run.done))
  }
}
