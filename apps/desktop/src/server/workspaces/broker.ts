import { flushDatabase, readDocument } from "../database.ts"
import type { HarnessRuntime } from "../harness/index.ts"
import { publicProviderSettings } from "../../shared/provider-settings.ts"
import { randomBytes, randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import { join, posix, win32 } from "node:path"
import type { Decision, HarnessRuntimeInfo } from "../../shared/schema.ts"
import type { ResourceConfig, WorkerInfo, WorkRun } from "../../shared/workspaces.ts"
import type { ApprovalRequest, HarnessEvent, TurnRequest } from "../harness/types.ts"
import type { WorkerCommand, WorkerPoll } from "./protocol.ts"
import { sameToken } from "../guard.ts"
import { Disk } from "./disk.ts"
import type { SystemMetrics } from "../../shared/metrics.ts"

export interface Job extends WorkRun {
  request: Omit<TurnRequest, "signal" | "emit" | "ask" | "files"> & {
    files: { originalPath?: string; id: string; name: string; mime: string; size: number; data: string }[]
  }
  resources: ResourceConfig
  events: HarnessEvent[]
  approval?: { id: string; request: ApprovalRequest; decision?: Decision }
  /** When the Hub first saw the job finished; its bulky data is dropped a while after. */
  finishedAt?: number
  /** Events dropped from a finished job; offsets from the worker still count them. */
  compacted?: number
}
const FINISHED = new Set<Job["status"]>(["done", "interrupted", "abandoned", "cancelled"])
/** Long enough for a restarted Hub to recover a reply from the job's events. */
const KEEP_FINISHED = 10 * 60_000
interface Worker extends WorkerInfo {
  token: string
  pendingCommand?: WorkerCommand
}
interface BrokerData {
  workers: Worker[]
  jobs: Job[]
}
export class Broker {
  workflowDispatch?: {
    sign(command: WorkerCommand, recipient: WorkerInfo & { token: string }): void
    revokeWorker(workerId: string, workspaceId?: string): void
    downgradeActor(workspaceId: string, accountId: string, role: "admin" | "member"): void
    revokeActor(workspaceId: string, accountId: string): void
    remove(workerId: string): string[]
    command(workerId: string, poll: typeof WorkerPoll.Type): import("../../shared/workflows.ts").WorkflowCommand
    ingest(workerId: string, results: import("../../shared/workflows.ts").WorkflowResult[]): void
    revalidate(workerId: string, command: import("../../shared/workflows.ts").WorkflowCommand): void
    rejected(workerId: string, command: import("../../shared/workflows.ts").WorkflowCommand): void
  }
  readonly disk: Disk<BrokerData>
  readonly listeners = new Map<
    string,
    { emit: TurnRequest["emit"]; ask: TurnRequest["ask"]; offset: number; signal?: AbortSignal }
  >()
  constructor(
    readonly dataDir: string,
    readonly changed: () => void = () => {}
  ) {
    // Saved on every worker sync; the sync flushes before it sends anything that relies on the save.
    this.disk = new Disk(join(dataDir, "workers.json"), () => ({ workers: [], jobs: [] }), { background: true })
    // Publish connection details for assignments created before this projection existed.
    this.disk.save(true)
  }
  register(ownerId: string, name: string) {
    const worker: Worker = {
      id: randomUUID(),
      token: randomBytes(32).toString("hex"),
      name,
      ownerId,
      capacity: 1,
      workspaces: [],
      approved: [],
      roots: [],
      providers: [],
      lastSeen: 0
    }
    this.disk.value.workers.push(worker)
    this.disk.save()
    return worker
  }
  private sharedRefreshedAt = 0
  /** Refresh only borrowed connections; preserve this process's pending commands and queues. */
  refreshShared() {
    // UI polling and nested worker views share one refresh within the relay polling interval.
    const now = Date.now()
    // Reading blocks the process; borrowed workers change rarely.
    if (now - this.sharedRefreshedAt < 2000) return
    this.sharedRefreshedAt = now
    const saved = readDocument(this.dataDir, "workers.json")
    if (!saved) return
    const received = (JSON.parse(saved) as BrokerData).workers.filter(worker => worker.shared)
    const owned = this.disk.value.workers.filter(worker => !worker.shared)
    const borrowed = received.filter(worker => !owned.some(own => own.id === worker.id)).map(worker => {
      const existing = this.disk.value.workers.find(old => old.shared && old.id === worker.id)
      // Shared assignments carry authorization; live capabilities come from the worker.
      if (!existing) return worker
      const live = existing.lastSeen ? {
        providers: existing.providers, providerHealth: existing.providerHealth,
        roots: existing.roots, workspaceRoots: existing.workspaceRoots,
        capacity: existing.capacity, os: existing.os, workflowCapability: existing.workflowCapability, workflowKeyId: existing.workflowKeyId, workflowKeyIds: existing.workflowKeyIds, workflowAudience: existing.workflowAudience
      } : {}
      return Object.assign(existing, worker, live, { lastSeen: existing.lastSeen })
    })
    this.disk.value.workers = [...owned, ...borrowed]
  }
  authenticate(token: string) {
    return this.disk.value.workers.find((w) => sameToken(w.token, token))
  }
  view() {
    this.refreshShared()
    return this.disk.value.workers.map(({ token: _token, pendingCommand: _pendingCommand, ...w }) => ({ ...w, providerSettings: publicProviderSettings(w.providerSettings) }))
  }
  revoke(workerId: string, workspaceId: string) {
    this.workflowDispatch?.revokeWorker(workerId, workspaceId)
    const worker = this.disk.value.workers.find((w) => w.id === workerId)
    if (worker) worker.approved = worker.approved.filter((id) => id !== workspaceId)
    for (const job of this.disk.value.jobs)
      if (job.workspaceId === workspaceId && job.workerId === workerId && job.status === "running")
        job.status = "cancelled"
    this.disk.save()
  }
  /** Forgets a worker. Its unfinished jobs are cancelled; it can no longer authenticate. */
  remove(workerId: string) {
    const worker = this.disk.value.workers.find((w) => w.id === workerId)
    if (!worker) return
    const cancelled = this.disk.value.jobs
      .filter((j) => (j.workerId === workerId || j.requestedWorker === workerId) && ["running", "queued", "interrupted"].includes(j.status))
      .map((j) => j.id)
    cancelled.push(...(this.workflowDispatch?.remove(workerId) ?? []))
    for (const id of cancelled) this.cancel(id)
    this.disk.value.workers = this.disk.value.workers.filter((w) => w !== worker)
    this.disk.save()
    return { worker, cancelled }
  }
  cancel(id: string) {
    const job = this.disk.value.jobs.find((j) => j.id === id)
    if (job && ["running", "queued", "interrupted"].includes(job.status)) {
      job.status = "cancelled"
      this.disk.save()
    }
  }
  poll(worker: Worker, input: typeof WorkerPoll.Type) {
    if (!Number.isInteger(input.capacity) || input.capacity < 1 || input.capacity > 64)
      throw new Error("Kapacita musí být 1 až 64")
    Object.assign(worker, {
      workflowCapability: input.workflowCapability,
      workflowAudience: input.workflowAudience,
      workflowKeyId: input.workflowKeyId,
      workflowKeyIds: input.workflowKeyIds ? [...input.workflowKeyIds] : undefined,
      capacity: input.capacity,
      workspaces: [...new Set([...input.workspaces, ...(worker.configuredWorkspaces ?? [])])],
      roots: input.roots,
      workspaceRoots: input.workspaceRoots,
      ...(input.providerHealth ? { providerHealth: input.providerHealth } : {}),
      providers: worker.providerIds ? input.providers.filter(p => worker.providerIds!.includes(p.id)) : input.providers,
      os: input.os,
      lastSeen: Date.now()
    })
    if (input.metrics) this.metrics.set(worker.id, input.metrics)
    // A worker restarted without the agent. Its original job is never silently reassigned.
    for (const job of this.disk.value.jobs)
      if (job.workerId === worker.id && job.status === "running" && !input.active.includes(job.id)) {
        job.status = "interrupted"
        job.reason = "Worker nemůže navázat na původního agenta"
      }
    const cancel = this.disk.value.jobs
      .filter(
        (j) =>
          j.workerId === worker.id &&
          (j.status === "cancelled" ||
            j.status === "abandoned" ||
            !worker.workspaces.includes(j.workspaceId) ||
            !worker.approved.includes(j.workspaceId))
      )
      .map((j) => j.id)
    let free = Math.max(0, worker.capacity - input.active.length - (input.workflowActive?.length ?? 0))
    const jobs: Job[] = []
    for (const job of this.disk.value.jobs.toSorted((a, b) => a.createdAt - b.createdAt)) {
      if (
        job.status !== "queued" ||
        !worker.workspaces.includes(job.workspaceId) ||
        !worker.approved.includes(job.workspaceId)
      )
        continue
      if (job.requestedWorker && job.requestedWorker !== worker.id) continue
      const provider = worker.providers.find(
        (p) => p.id === job.provider && p.available && p.models.some((m) => m.id === job.request.model)
      )
      const roots = worker.workspaceRoots?.[job.workspaceId] ?? worker.roots
      const paths = worker.os === "win32" ? win32 : posix
      const allowed = (cwd: string) => roots.some(root => {
        const relative = paths.relative(root, cwd)
        return relative === "" || (!paths.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${paths.sep}`))
      })
      let cwd = job.request.cwd
      if (!job.request.project && !allowed(cwd) && roots[0])
        cwd = paths.join(roots[0], "ai-hub-workspaces", job.workspaceId, "threads", job.threadId)
      if (!provider || !allowed(cwd)) {
        if (job.requestedWorker === worker.id) {
          job.status = "interrupted"
          job.reason = !provider ? `Worker nenabízí model ${job.request.model} pro ${job.provider}` : "Worker nemá přístup k adresáři projektu. Vyberte cestu dostupnou na workeru."
        }
        continue
      }
      job.request = { ...job.request, cwd }
      // A project directory and its native session have one writer at a time.
      if (
        this.disk.value.jobs.some(
          (j) => j.status === "running" && j.workerId === worker.id && j.request.cwd === cwd
        )
      )
        continue
      if (free-- <= 0) break
      job.workerId = worker.id
      job.status = "running"
      delete job.reason
      jobs.push(job)
    }
    this.compact()
    this.disk.save()
    return {
      jobs,
      workspaces: worker.workspaces,
      providerSettings: worker.providerSettings,
      cancel,
      decisions: this.disk.value.jobs
        .filter((j) => j.workerId === worker.id && j.approval?.decision)
        .map((j) => ({ jobId: j.id, ...j.approval }))
    }
  }
  ingest(
    worker: Worker,
    id: string,
    offset: number,
    events: readonly HarnessEvent[],
    approval?: Job["approval"],
    done?: boolean
  ) {
    const job = this.disk.value.jobs.find((j) => j.id === id && j.workerId === worker.id)
    if (!job) throw new Error("Běh nepatří workeru")
    // Its events were already delivered and dropped; nothing the worker resends is new.
    if (job.compacted !== undefined) return { offset: Math.max(offset + events.length, job.compacted) }
    if (!Number.isInteger(offset) || offset < 0 || offset > job.events.length)
      throw new Error("Neplatné pořadí událostí")
    job.events.push(...events.slice(Math.max(0, job.events.length - offset)))
    if (approval && job.approval?.id !== approval.id)
      job.approval = { id: approval.id, request: approval.request }
    if (done && job.status === "running") job.status = "done"
    this.disk.save()
    return { offset: job.events.length }
  }
  /**
   * workers.json is saved several times a second while workers sync, synchronously in the Hub's
   * process. Every event and attachment of every past job made it grow with each turn until saving
   * froze the app, so a finished job keeps only its summary.
   */
  compact(now = Date.now()) {
    for (const job of this.disk.value.jobs) {
      if (!FINISHED.has(job.status) || job.compacted !== undefined) continue
      job.finishedAt ??= now
      if (now - job.finishedAt < KEEP_FINISHED || this.listeners.has(job.id)) continue
      job.compacted = job.events.length
      job.events = []
      job.request = { ...job.request, files: job.request.files.map((file) => ({ ...file, data: "" })) }
    }
  }
  deliver(job: Job) {
    const listener = this.listeners.get(job.id)
    if (!listener || job.status === "abandoned" || job.status === "cancelled") return
    for (const event of job.events.slice(listener.offset)) listener.emit(event)
    listener.offset = job.events.length
    if (job.approval && !job.approval.decision && !this.asking.has(job.approval.id)) {
      const approval = job.approval
      this.asking.add(approval.id)
      void listener
        .ask(approval.request)
        .then((decision) => {
          if (job.approval?.id === approval.id && !listener.signal?.aborted) {
            approval.decision = decision
            this.disk.save()
          }
        })
        .finally(() => this.asking.delete(approval.id))
    }
  }
  readonly asking = new Set<string>()
  /** Latest machine load reported by each remote worker; kept in memory only, it is stale after a restart anyway. */
  readonly metrics = new Map<string, SystemMetrics>()
  runtime(
    workspaceId: string,
    infos: ReadonlyArray<HarnessRuntimeInfo>,
    context: (threadId: string) => {
      threadId: string
      actorId: string
      workerId?: string
      resources: ResourceConfig
    }
  ): HarnessRuntime["Service"] {
    const providerInfo = (info: HarnessRuntimeInfo) => {
      const providerId = info.id
      const offerings = this.disk.value.workers.filter(worker => worker.approved.includes(workspaceId) && worker.workspaces.includes(workspaceId) && (!worker.local || worker.enabled))
        .flatMap(worker => worker.providers.filter(p => p.id === providerId && p.available))
      if (!offerings.length) return undefined
      const models = new Map(offerings.flatMap(p => p.models).map(m => [m.id, m]))
      return { ...info, available: true, models: [...models.values()] }
    }
    const previous = (threadId: string) =>
      this.disk.value.jobs.findLast((j) => j.workspaceId === workspaceId && j.threadId === threadId)
    return {
      remote: true,
      canRecover: (threadId, replyId) => this.disk.value.jobs.some(job => job.workspaceId === workspaceId && job.threadId === threadId && job.request.replyId === replyId),
      canResume: (threadId) => !["abandoned", "interrupted"].includes(previous(threadId)?.status ?? ""),
      interrupt: (threadId) => {
        const job = previous(threadId)
        if (job) this.cancel(job.id)
      },
      get infos() { return infos.flatMap(info => { const offered = providerInfo(info); return offered ? [offered] : [] }) },
      commands: async () => [],
      execute: async (providerId, request) => {
        const ctx = context(request.threadId ?? "")
        const approved = this.disk.value.workers.filter(worker => worker.approved.includes(workspaceId) && worker.workspaces.includes(workspaceId))
        if (!approved.length) throw new Error("Workspace nemá přiřazený worker. Otevřete Nastavení → Workery.")
        const prior = previous(ctx.threadId)
        if (request.resume && !prior && approved.length > 1 && !ctx.workerId) throw new Error("Nativní session nemá jednoznačný worker. Vyberte původní worker nebo začněte novou konverzaci.")
        const requestedWorker = ctx.workerId ?? (prior?.status !== "abandoned" ? prior?.workerId : undefined)
        if (requestedWorker && !approved.some(worker => worker.id === requestedWorker)) throw new Error("Zvolený nebo původní worker není přiřazený k tomuto workspace. Vyberte přiřazený worker pro nový běh.")
        if (
          ctx.workerId &&
          prior?.workerId &&
          ctx.workerId !== prior.workerId &&
          !["abandoned", "done"].includes(prior.status)
        )
          throw new Error("Před přesunem na jiný worker nejdřív výslovně opusťte původní běh")
        const existing = this.disk.value.jobs.find(
          (j) =>
            j.workspaceId === workspaceId &&
            j.threadId === ctx.threadId &&
            j.request.replyId === request.replyId &&
            request.replyId
        )
        const job: Job = existing ?? {
          id: randomUUID(),
          workspaceId,
          threadId: ctx.threadId,
          actorId: ctx.actorId,
          provider: providerId,
          createdAt: Date.now(),
          status: "queued",
          reason: "Čeká na dostupný schválený worker se správným agentem a adresářem",
          ...(requestedWorker ? { requestedWorker } : {}),
          resources: structuredClone(ctx.resources),
          events: [],
          request: {
            execution: request.execution,
            replyId: request.replyId,
            project: request.project,
            threadId: request.threadId,
            model: request.model,
            effort: request.effort,
            prompt: request.prompt,
            instructions: request.instructions,
            ...(request.browserMcp ? { browserMcp: request.browserMcp } : {}),
            ...(request.workflowsMcp ? { workflowsMcp: request.workflowsMcp } : {}),
            resume: request.resume,
            cwd: request.cwd,
            mode: request.mode,
            files: request.files.map(({ path, ...file }) => ({
              ...file,
              originalPath: path,
              data: readFileSync(path).toString("base64")
            }))
          }
        }
        if (!existing) {
          this.disk.value.jobs.push(job)
          this.disk.save()
        }
        this.listeners.set(job.id, {
          emit: request.emit,
          ask: request.ask,
          offset: 0,
          signal: request.signal
        })
        try {
          while (!["done", "interrupted", "abandoned", "cancelled"].includes(job.status)) {
            if (request.signal.aborted) break
            await flushDatabase(this.dataDir)
            this.deliver(job)
            await new Promise((resolve) => setTimeout(resolve, 200))
          }
          await flushDatabase(this.dataDir)
          this.deliver(job)
          if (job.status !== "done" && !request.signal.aborted)
            throw new Error(job.reason ?? "Běh byl přerušen. Nový pokus spusťte výslovně.")
        } finally {
          this.listeners.delete(job.id)
        }
      }
    }
  }
}
