import { ThreadBrowsers } from "../browser/service.ts"
import { BrowserMcp } from "../browser/mcp.ts"
import { databaseConfig, flushDatabase } from "../database.ts"
import { attachmentFiles } from "../attachments.ts"
import { randomBytes, randomUUID } from "node:crypto"
import { join } from "node:path"
import { NodeServices } from "@effect/platform-node"
import { Context, Layer, ManagedRuntime } from "effect"
import type { PermissionMode, Settings } from "../../shared/schema.ts"
import {
  canManage,
  modeRank,
  type Account,
  type ResourceConfig,
  type Role,
  type Workspace,
  type LocalWorkerConfig,
  type WorkspacesView
} from "../../shared/workspaces.ts"
import { Chat, ChatLive } from "../chat.ts"
import { HarnessRuntime } from "../harness/index.ts"
import { migrateAppData, StoreLive } from "../store.ts"
import { Broker } from "./broker.ts"
import { validateProviderSettings } from "./provider-settings.ts"
import { checkProvider, configuredProviderInfo } from "../harness/settings.ts"
import type { HarnessId } from "../../shared/schema.ts"
import type { ProviderSettings } from "../../shared/provider-settings.ts"
import { RemoteWorkers } from "./remote-workers.ts"
import { LocalWorkers } from "./local-workers.ts"
import { sameToken } from "../guard.ts"
import { Disk } from "./disk.ts"
import type { SystemMetrics } from "../../shared/metrics.ts"
import { SystemMonitor } from "../system-metrics.ts"
import { Workbench, workbenchStatus } from "../workbench/index.ts"
import type { WorkbenchRequest } from "../../shared/workbench.ts"
import type { WorkflowsMcp } from "../workflows/mcp.ts"

interface Identity extends Account {
  token: string
}
interface HubData {
  accounts: Identity[]
  workspaces: Workspace[]
  workerAssignmentsMigrated?: boolean
  actors: Record<string, { actorId: string; workerId?: string }>
}
export const emptyResources = (): ResourceConfig => ({ mcps: [], skills: [], sources: [], maxMode: "full" })
export class HubError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message)
  }
}
const requireName = (name: string) => {
  const trimmed = name.trim()
  if (!trimmed || trimmed.length > 100) throw new HubError(400, "Název musí mít 1 až 100 znaků")
  return trimmed
}

const runtimeFor = (dataDir: string, providers: HarnessRuntime["Service"]) =>
  ManagedRuntime.make(
    ChatLive.pipe(
      Layer.provide(
        Layer.mergeAll(StoreLive(dataDir, providers.queued || providers.remote), Layer.succeed(HarnessRuntime, providers))
      ),
      Layer.provide(NodeServices.layer)
    )
  )
export class WorkspaceHub {
  readonly disk: Disk<HubData>
  readonly remoteWorkers: RemoteWorkers
  readonly localWorkers: LocalWorkers
  readonly broker: Broker
  readonly attachmentsReady: Promise<void>
  readonly browsers = new ThreadBrowsers()
  /** Local workers run in this process, so their machine is this one; sampled only once someone asks. */
  private machine: SystemMonitor | undefined
  /** Files and language servers for local workers, which run in this process. */
  private readonly localWorkbench = new Workbench()
  readonly browserMcp = new BrowserMcp(this.browsers)
  /** Set by application.ts once the Workflows service (constructed after the hub) exists. */
  workflowsMcp?: WorkflowsMcp
  readonly runtimes = new Map<string, ReturnType<typeof runtimeFor>>()
  readonly active = new Map<string, { actorId: string; workerId?: string }>()
  constructor(
    readonly dataDir: string,
    token: string,
    readonly providers: HarnessRuntime["Service"]
  ) {
    this.disk = new Disk(join(dataDir, "workspaces.json"), () => ({
      accounts: [{ id: "owner", name: "Vlastník", token }],
      workspaces: [
        {
          id: "local",
          name: databaseConfig("server").mode === "self-hosted" ? "Serverový workspace" : "Lokální workspace",
          kind: databaseConfig("server").mode === "self-hosted" ? "server" : "local",
          members: { owner: "owner" },
          invitations: [],
          resources: emptyResources(),
          pipelines: []
        }
      ],
      actors: {}
    }))
    // Import every workspace at startup, including ones not opened by a client.
    const imports: Promise<void>[] = []
    for (const workspace of this.disk.value.workspaces) {
      const directory = workspace.id === "local" ? dataDir : join(dataDir, "workspaces", workspace.id)
      migrateAppData(directory)
      imports.push(attachmentFiles(directory).ready)
    }
    this.attachmentsReady = Promise.all(imports).then(() => {})
    this.broker = new Broker(dataDir)
    this.remoteWorkers = new RemoteWorkers(this.broker)
    this.localWorkers = new LocalWorkers(this.broker, providers, dataDir)
    if (!this.disk.value.workerAssignmentsMigrated) {
      for (const w of this.disk.value.workspaces) if (w.kind === "local" && w.members[this.disk.value.accounts[0]!.id] === "owner") this.localWorkers.ensure(w.id, this.disk.value.accounts[0]!.id)
      this.disk.value.workerAssignmentsMigrated = true
      this.disk.save()
    }
  }
  account(token: string) {
    return this.disk.value.accounts.find((a) => typeof a.token === "string" && sameToken(a.token, token))
  }
  workspace(id: string) {
    const w = this.disk.value.workspaces.find((candidate) => candidate.id === id)
    if (!w) throw new HubError(404, "Workspace neexistuje")
    return w
  }
  role(id: string, actorId: string): Role {
    const role = this.workspace(id).members[actorId]
    if (!role) throw new HubError(403, "Nemáte přístup k workspace")
    return role
  }
  manage(id: string, actorId: string, ownerOnly = false) {
    const role = this.role(id, actorId)
    if (ownerOnly ? role !== "owner" : !canManage(role)) throw new HubError(403, "Nedostatečné oprávnění")
    return this.workspace(id)
  }
  create(actorId: string, name: string, kind: Workspace["kind"]) {
    if (kind === "local" && actorId !== this.disk.value.accounts[0]?.id) throw new HubError(403, "Lokální workspace vytváří provozovatel tohoto zařízení")
    const w: Workspace = {
      id: randomUUID(),
      name: requireName(name),
      kind,
      members: { [actorId]: "owner" },
      invitations: [],
      resources: emptyResources(),
      pipelines: []
    }
    this.disk.value.workspaces.push(w)
    this.disk.save()
    return w
  }
  view(actorId: string): WorkspacesView {
    const account = this.disk.value.accounts.find((a) => a.id === actorId)!
    const workspaces = this.disk.value.workspaces.filter((w) => w.members[actorId])
    const ids = new Set(workspaces.map((w) => w.id))
    return {
      account: { id: account.id, name: account.name },
      accounts: this.disk.value.accounts.map(({ token: _token, ...a }) => a),
      workspaces: workspaces.map((w) =>
        canManage(w.members[actorId])
          ? w
          : { ...w, resources: { ...w.resources, sources: [] }, pipelines: [] }
      ),
      invitations: this.disk.value.workspaces
        .filter((w) => w.invitations.includes(actorId))
        .map(({ id, name }) => ({ id, name })),
      workers: this.broker
        .view()
        .filter((w) => w.ownerId === actorId || w.workspaces.some((id) => ids.has(id)))
        .map((w) =>
          w.ownerId === actorId
            ? w
            : {
                ...w,
                workspaces: w.workspaces.filter((id) => ids.has(id)),
                approved: w.approved.filter((id) => ids.has(id)),
                configuredWorkspaces: w.configuredWorkspaces?.filter((id) => ids.has(id)),
                roots: [],
                workspaceRoots: Object.fromEntries(
                  Object.entries(w.workspaceRoots ?? {}).filter(([id]) => ids.has(id))
                )
              }
        ),
      runs: this.broker.disk.value.jobs
        .filter((j) => ids.has(j.workspaceId))
        .map(({ request: _r, events: _e, resources: _c, approval: _a, ...j }) => j),
      pipelines: []
    }
  }
  invite(id: string, actorId: string, accountId: string) {
    const w = this.manage(id, actorId)
    if (w.kind === "local") throw new HubError(409, "Lokální workspace má jediného vlastníka")
    if (!this.disk.value.accounts.some((a) => a.id === accountId)) throw new HubError(404, "Účet neexistuje")
    if (!w.members[accountId] && !w.invitations.includes(accountId)) w.invitations.push(accountId)
    this.disk.save()
  }
  accept(id: string, actorId: string) {
    const w = this.workspace(id)
    if (!w.invitations.includes(actorId)) throw new HubError(403, "Pozvánka neexistuje")
    w.members[actorId] = "member"
    w.invitations = w.invitations.filter((a) => a !== actorId)
    this.disk.save()
  }
  async member(id: string, actorId: string, accountId: string, role: "admin" | "member" | "remove") {
    const w = this.workspace(id)
    if (accountId === actorId && role === "remove" && w.members[actorId] !== "owner") this.role(id, actorId)
    else this.manage(id, actorId, role === "admin" || w.members[accountId] === "admin")
    if (w.members[accountId] === "owner") throw new HubError(409, "Nejdřív předejte vlastnictví")
    if (!w.members[accountId]) throw new HubError(404, "Člen neexistuje")
    if (role === "remove") {
      delete w.members[accountId]
      this.broker.workflowDispatch?.revokeActor(id, accountId)
      for (const job of this.broker.disk.value.jobs)
        if (job.workspaceId === id && job.actorId === accountId) this.broker.cancel(job.id)
      const chat = await this.chat(id)
      for (const [threadId, run] of this.active)
        if (run.actorId === accountId && threadId.startsWith(`${id}:`)) {
          await this.runtime(id)
            .runPromise(chat.interrupt(threadId.slice(id.length + 1)))
            .catch((error: unknown) => {
              if (!(error && typeof error === "object" && "status" in error && error.status === 404))
                throw error
            })
        }
    } else {
      w.members[accountId] = role
      this.broker.workflowDispatch?.downgradeActor(id, accountId, role)
    }
    this.disk.save()
  }
  transfer(id: string, actorId: string, targetId: string) {
    const w = this.workspace(id)
    if (w.transferTo === actorId && targetId === actorId) {
      for (const key of Object.keys(w.members)) if (w.members[key] === "owner") w.members[key] = "admin"
      w.members[actorId] = "owner"
      delete w.transferTo
    } else {
      this.manage(id, actorId, true)
      if (!w.members[targetId] || targetId === actorId) throw new HubError(400, "Vyberte jiného člena")
      w.transferTo = targetId
    }
    this.disk.save()
  }
  runtime(id: string) {
    const workspace = this.workspace(id)
    let runtime = this.runtimes.get(id)
    if (!runtime) {
      const resources = () => this.workspace(id).resources
      const assigned = () => this.broker.disk.value.workers.filter(worker => worker.workspaces.includes(id) && worker.approved.includes(id))
      const brokerRuntime = this.broker.runtime(id, this.providers.infos, (threadId) => ({
        threadId,
        ...(this.disk.value.actors[`${id}:${threadId}`] ?? { actorId: Object.keys(workspace.members)[0]! }),
        resources: resources()
      }))
      const providers: HarnessRuntime["Service"] = {
        ...brokerRuntime,
        queued: true,
        execute: (provider, request) => {
          const actor = this.active.get(`${id}:${request.threadId}`) ?? this.disk.value.actors[`${id}:${request.threadId}`]
          const valid = () => !!this.disk.value.workspaces.find(w =>
            w.id === id && (!actor || !!w.members[actor.actorId]) && modeRank[request.mode] <= modeRank[w.resources.maxMode]
          )
          return this.browserMcp.turn(id, request, valid, next =>
            this.workflowsMcp ? this.workflowsMcp.turn(id, actor?.actorId ?? Object.keys(workspace.members)[0]!, next, valid, final => brokerRuntime.execute(provider, final))
              : brokerRuntime.execute(provider, next))
        },
        get native() { return workspace.kind === "local" && assigned().length === 1 && assigned()[0]!.local === true },
        get remote() { return workspace.kind === "server" || assigned().some(worker => !worker.local) },
        get infos() { return brokerRuntime.infos },
        providerSettings: harnessId => assigned().find(worker => worker.local && worker.providers.some(info => info.id === harnessId))?.providerSettings?.[harnessId],
        commands: (harnessId, cwd) => {
          const worker = assigned().find(candidate => candidate.local && candidate.enabled && candidate.providers.some(info => info.id === harnessId && info.available))
          return worker && assigned().length === 1 ? this.providers.commands(harnessId, cwd, worker.providerSettings?.[harnessId]) : Promise.resolve([])
        }
      }
      // Preserve the existing local data and attachments in place.
      runtime = runtimeFor(id === "local" ? this.dataDir : join(this.dataDir, "workspaces", id), providers)
      this.runtimes.set(id, runtime)
    }
    return runtime
  }
  chat(id: string) {
    return this.runtime(id).runPromise(Chat)
  }
  assertMode(id: string, mode: PermissionMode) {
    if (modeRank[mode] > modeRank[this.workspace(id).resources.maxMode])
      throw new HubError(403, "Režim překračuje pravidla workspace")
  }
  async authorize(id: string, actorId: string, method: string, path: string, body?: unknown) {
    const role = this.role(id, actorId)
    if (method === "GET" || method === "HEAD") return
    if (path === "/api/settings" || path.startsWith("/api/projects")) this.manage(id, actorId)
    const threadId = /^\/api\/threads\/([^/]+)/.exec(path)?.[1]
    if (threadId && (/\/interrupt$|\/approvals\/|\/browser$/.test(path) || method === "DELETE")) {
      const actor = this.active.get(`${id}:${threadId}`) ?? this.disk.value.actors[`${id}:${threadId}`]
      if (actor && actor.actorId !== actorId && !canManage(role))
        throw new HubError(403, "Cizí běh smí zastavit či schválit správce nebo vlastník")
    }
    if (body && typeof body === "object" && "mode" in body) this.assertMode(id, body.mode as PermissionMode)
  }
  noteActor(id: string, threadId: string, actorId: string, workerId?: string) {
    this.role(id, actorId)
    if (workerId) this.assertWorker(id, workerId)
    const entry = { actorId, ...(workerId ? { workerId } : {}) }
    this.active.set(`${id}:${threadId}`, entry)
    this.disk.value.actors[`${id}:${threadId}`] = entry
    this.disk.save()
  }
  assertWorker(id: string, workerId?: string) {
    const assigned = this.broker.disk.value.workers.filter(worker => worker.approved.includes(id) && worker.workspaces.includes(id))
    if (workerId && !assigned.some(worker => worker.id === workerId)) throw new HubError(403, "Worker není přiřazený k tomuto workspace")
    if (!assigned.length) throw new HubError(409, "Nejdřív přiřaďte worker v Nastavení → Workspace → Workery")
  }
  async assignWorker(id: string, actorId: string, workerId: string, assign = true) {
    this.manage(id, actorId, true)
    const worker = this.broker.disk.value.workers.find(candidate => candidate.id === workerId)
    if (!worker) throw new HubError(404, "Worker neexistuje")
    if (assign) {
      if (!worker.workspaces.includes(id)) {
        if (worker.ownerId !== actorId || (worker.local && actorId !== this.disk.value.accounts[0]?.id)) throw new HubError(403, "Provozovatel workeru tento workspace nezpřístupnil")
        worker.workspaces.push(id)
        worker.configuredWorkspaces = [...new Set([...(worker.configuredWorkspaces ?? []), id])]
      }
      if (!worker.approved.includes(id)) worker.approved.push(id)
    } else {
      this.broker.revoke(workerId, id)
      this.localWorkers.detach(id, workerId)
      worker.configuredWorkspaces = worker.configuredWorkspaces?.filter(workspaceId => workspaceId !== id)
      if (worker.local) worker.workspaces = worker.workspaces.filter(workspaceId => workspaceId !== id)
      for (const job of this.broker.disk.value.jobs) if (job.workspaceId === id && job.requestedWorker === workerId && job.status === "queued") this.broker.cancel(job.id)
    }
    this.broker.disk.save()
    await this.runtime(id).runPromise((await this.chat(id)).refreshHarnesses)
  }
  async configureWorkerProvider(id: string, actorId: string, workerId: string, providerId: HarnessId, settings: ProviderSettings, checkOnly = false) {
    this.role(id, actorId)
    const worker = this.broker.disk.value.workers.find(candidate => candidate.id === workerId && candidate.ownerId === actorId)
    if (!worker || (worker.local && actorId !== this.disk.value.accounts[0]?.id)) throw new HubError(403, "Konfiguraci mění provozovatel workeru")
    const config = validateProviderSettings(settings, worker.providerSettings?.[providerId])
    if (checkOnly && !worker.local) throw new HubError(409, "Vzdálený worker kontroluje CLI na svém zařízení při příštím spojení")
    if (!checkOnly) worker.providerSettings = { ...worker.providerSettings, [providerId]: config }
    if (worker.local) {
      const health = await checkProvider(providerId, config)
      if (checkOnly) return health
      worker.providerHealth = { ...worker.providerHealth, [providerId]: health }
      if (!checkOnly) worker.providers = this.providers.infos.filter(info => worker.providerIds?.includes(info.id)).map(info => ({ ...configuredProviderInfo(info, worker.providerSettings?.[info.id], worker.providerHealth?.[info.id]?.models), available: worker.providerHealth?.[info.id]?.available ?? info.available }))
      this.broker.disk.save()
      return health
    }
    this.broker.disk.save()
    return { pending: true }
  }
  /** Removes a device from AI Hub. Only its operator may do so. */
  async deleteWorker(id: string, actorId: string, workerId: string) {
    this.role(id, actorId)
    const worker = this.broker.disk.value.workers.find(candidate => candidate.id === workerId)
    if (!worker) throw new HubError(404, "Worker neexistuje")
    if (worker.ownerId !== actorId || (worker.local && actorId !== this.disk.value.accounts[0]?.id)) throw new HubError(403, "Worker smí smazat pouze jeho provozovatel")
    const { cancelled } = this.broker.remove(workerId)!
    this.localWorkers.forget(workerId)
    this.remoteWorkers.release(worker, cancelled)
    for (const workspaceId of new Set([id, ...worker.workspaces]))
      if (this.runtimes.has(workspaceId)) await this.runtime(workspaceId).runPromise((await this.chat(workspaceId)).refreshHarnesses)
  }
  configureLocalWorker(id: string, actorId: string, config: LocalWorkerConfig, workerId?: string) {
    this.manage(id, actorId, true)
    if (actorId !== this.disk.value.accounts[0]?.id) throw new HubError(403, "Lokální worker smí spravovat pouze provozovatel tohoto zařízení")
    return this.localWorkers.configure(id, actorId, config, workerId)
  }
  tickLocalWorkers() { return this.localWorkers.tick() }
  /**
   * Runs a workbench operation on the machine where the thread's agent works: the worker of its latest
   * run, else an online worker of the workspace whose directories contain the thread's folder.
   */
  async workbench(workspaceId: string, actorId: string, threadId: string, cwd: string, request: WorkbenchRequest): Promise<{ status: number; body: unknown }> {
    this.role(workspaceId, actorId)
    const workers = this.broker.disk.value.workers.filter((w) => w.workspaces.includes(workspaceId) && w.approved.includes(workspaceId) && (w.local ? w.enabled !== false : !!w.endpoint))
    const latest = this.broker.disk.value.jobs.filter((job) => job.workspaceId === workspaceId && job.threadId === threadId && job.workerId).toSorted((a, b) => b.createdAt - a.createdAt)[0]
    const rootsOf = (w: (typeof workers)[number]) => w.workspaceRoots?.[workspaceId] ?? w.roots
    const online = (w: (typeof workers)[number]) => w.local || Date.now() - w.lastSeen < 30_000
    const worker =
      workers.find((w) => w.id === latest?.workerId) ??
      workers.find((w) => online(w) && rootsOf(w).some((root) => cwd === root || cwd.startsWith(root.endsWith("/") ? root : `${root}/`))) ??
      workers.find(online)
    if (!worker) return { status: 409, body: { error: "Pro tento thread není dostupný žádný worker" } }
    if (worker.local) {
      try {
        return { status: 200, body: await this.localWorkbench.handle(workspaceId, rootsOf(worker), request) }
      } catch (error) {
        return { status: workbenchStatus(error), body: { error: error instanceof Error ? error.message : String(error) } }
      }
    }
    const response = await fetch(`${worker.endpoint}/api/worker/workbench`, {
      method: "POST",
      headers: { authorization: `Bearer ${worker.token}`, "content-type": "application/json" },
      body: JSON.stringify({ workspaceId, request }),
      redirect: "error",
      signal: AbortSignal.timeout(request.op === "lsp-poll" ? 40_000 : 30_000)
    }).catch((error: unknown) => {
      throw new HubError(502, `Worker ${worker.name} neodpovídá: ${error instanceof Error ? error.message : String(error)}`)
    })
    // An older worker does not know the workbench yet.
    if (response.status === 404) return { status: 501, body: { error: `Worker ${worker.name} editor zatím neumí, aktualizujte ho` } }
    const body = (await response.json().catch(() => ({ error: `Worker vrátil HTTP ${response.status}` }))) as { error?: unknown }
    // An older worker rejects operations added later (tree, git) as an unknown request.
    if (response.status === 400 && typeof body.error === "string" && body.error.startsWith('Expected { readonly "op"'))
      return { status: 501, body: { error: `Worker ${worker.name} tohle ještě neumí, aktualizujte ho` } }
    return { status: response.status, body }
  }
  /** Machine load of a worker the actor can see; `undefined` until the worker has reported any. */
  workerMetrics(actorId: string, workerId: string): SystemMetrics | undefined {
    const worker = this.view(actorId).workers.find((w) => w.id === workerId)
    if (!worker) throw new HubError(404, "Worker neexistuje")
    if (!worker.local) return this.broker.metrics.get(workerId)
    this.machine ??= new SystemMonitor().start()
    return this.machine.latest()
  }
  async close() {
    this.machine?.stop()
    this.localWorkbench.dispose()
    await this.remoteWorkers.close()
    await this.browsers.dispose()
    await this.localWorkers.close()
    await Promise.all([...this.runtimes.values()].map((r) => r.dispose()))
    await flushDatabase(this.dataDir)
  }
}
export class Hub extends Context.Service<Hub, WorkspaceHub>()("ai-hub/Hub") {}
export const newAccount = (name: string): Identity => ({
  id: randomUUID(),
  name: requireName(name),
  token: randomBytes(32).toString("hex")
})
export const validateResources = (resources: ResourceConfig) => {
  for (const mcp of resources.mcps) {
    if (!/^[\w-]+$/.test(mcp.name) || !/^https?:$/.test(new URL(mcp.url).protocol))
      throw new HubError(400, "MCP vyžaduje jméno a HTTP URL")
  }
  for (const skill of resources.skills)
    if (!/^[\w-]+$/.test(skill.name)) throw new HubError(400, "Neplatný název skillu")
}
export const capSettings = (settings: Settings, resources: ResourceConfig): Settings => ({
  ...settings,
  defaultMode:
    modeRank[settings.defaultMode] > modeRank[resources.maxMode] ? resources.maxMode : settings.defaultMode
})
