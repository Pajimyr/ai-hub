import { authorizeDevice, deviceHash, deviceAction, deviceGrantStillValid, deviceJob, deviceState, isDeviceJob } from "./device-worker.ts"
import type { DeviceCommand } from "../shared/device-worker.ts"
import { createServer } from "node:http"
import { once } from "node:events"
import { sameToken } from "./guard.ts"
import type { WorkerCommand, WorkerState } from "./workspaces/protocol.ts"
import { randomUUID } from "node:crypto"
import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import { Effect, Layer, ManagedRuntime, Schema } from "effect"
import { configuredProviderInfo, checkProvider } from "./harness/settings.ts"
import { HarnessId, type Decision } from "../shared/schema.ts"
import { HarnessRuntime, HarnessRuntimeLive } from "./harness/index.ts"
import type { Job } from "./workspaces/broker.ts"
import { materializeSkills } from "./workspaces/resources.ts"
import { workerDirectory } from "./workspaces/files.ts"
import { workflowKeyId, workflowVerifier } from "./workflows/signing.ts"
import { WorkerWorkflowExecutor } from "./workflows/executor.ts"
import { WorkerDisk } from "./worker-storage.ts"
import { SystemMonitor } from "./system-metrics.ts"
import { Workbench, workbenchStatus } from "./workbench/index.ts"
import { WorkbenchRequest } from "../shared/workbench.ts"

export const runWorker = async (harnessLayer: Layer.Layer<HarnessRuntime> = HarnessRuntimeLive) => {
const token = process.env.AI_HUB_WORKER_TOKEN
if (!token) throw new Error("Nastavte AI_HUB_WORKER_TOKEN")
const host = process.env.AI_HUB_WORKER_HOST ?? "127.0.0.1"
const port = Number(process.env.AI_HUB_WORKER_PORT ?? 4318)
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Neplatný port workeru")
const dir = process.env.AI_HUB_WORKER_DATA ?? join(homedir(), ".local", "share", "ai-hub-worker")
const roots = (process.env.AI_HUB_WORKER_ROOTS ?? homedir()).split(":").map((p) => resolve(p))
const advertisedWorkspaces = (process.env.AI_HUB_WORKSPACES ?? "").split(",").filter(Boolean)
let workspaces = advertisedWorkspaces
const workspaceRoots = Object.fromEntries(
  Object.entries(JSON.parse(process.env.AI_HUB_WORKSPACE_ROOTS ?? "{}") as Record<string, string[]>).map(
    ([id, paths]) => [id, paths.map((path) => resolve(path))]
  )
)
const capacity = Number(process.env.AI_HUB_CAPACITY ?? 1)
if (!Number.isInteger(capacity) || capacity < 1 || capacity > 64) throw new Error("Kapacita musí být 1 až 64")
const runtime = ManagedRuntime.make(harnessLayer)
const providers = await runtime.runPromise(HarnessRuntime)
const workflowPublicKey = process.env.AI_HUB_WORKFLOW_PUBLIC_KEY?.trim()
const workflowPublicKeys: unknown = JSON.parse(process.env.AI_HUB_WORKFLOW_PUBLIC_KEYS ?? JSON.stringify(workflowPublicKey ? [workflowPublicKey] : []))
if (!Array.isArray(workflowPublicKeys) || workflowPublicKeys.length > 16 || !workflowPublicKeys.every(key => typeof key === "string" && key.trim())) throw new Error("AI_HUB_WORKFLOW_PUBLIC_KEYS musí být seznam nejvýše 16 veřejných klíčů")
const workflowVerifiers = workflowPublicKeys.map(key => workflowVerifier(key.trim()))
const workflowKeyIds = workflowPublicKeys.map(key => workflowKeyId(key.trim()))
const verifyWorkflow = workflowVerifiers.length ? (command: WorkerCommand) => workflowVerifiers.some(verify => verify(command)) : undefined
const workflows = new WorkerWorkflowExecutor(dir)
const monitor = new SystemMonitor().start()
const workbench = new Workbench()
const spool = new WorkerDisk<{ jobs: Job[]; deviceCancelled?: string[]; workflowAudience?: string; lastCommand?: string; workspaces?: string[]; providerSettings?: Record<string, import("../shared/provider-settings.ts").ProviderSettings> }>(join(dir, "spool.json"), () => ({ jobs: [] }))
spool.value.workflowAudience ??= randomUUID()
spool.save()
const workflowAudience = spool.value.workflowAudience
workspaces = [...new Set([...advertisedWorkspaces, ...(spool.value.workspaces ?? [])])]
let healthAt = 0
let providerHealth: Record<string, Awaited<ReturnType<typeof checkProvider>>> = {}
let providerSettings = spool.value.providerSettings ?? {}
if (Object.keys(providerSettings).length) providerHealth = Object.fromEntries(await Promise.all(Object.entries(providerSettings).map(async ([id, settings]) => [id, await checkProvider(Schema.decodeUnknownSync(HarnessId)(id), settings)])))
const active = new Map<
  string,
  { controller: AbortController; approval?: (decision: Decision) => void; approvalId?: string }
>()
const start = (job: Job) => {
  const controller = new AbortController()
  const state: { controller: AbortController; approval?: (decision: Decision) => void; approvalId?: string } =
    { controller }
  active.set(job.id, state)
  const emit = (event: Job["events"][number]) => {
    job.events.push(event)
    spool.save()
    void spool.flush().catch(error => {
      console.error("Uložení průběhu selhalo, worker se zastavuje:", String(error))
      stop()
    })
  }
  const run = async () => {
    if (isDeviceJob(job) && !deviceGrantStillValid(process.env.AI_HUB_WORKER_DEVICES_FILE, job)) throw new Error("Device authorization was revoked")
    // Materialize only uploaded attachments, never synchronize a project directory.
    const filesDir = join(dir, "files", job.workspaceId, job.threadId)
    mkdirSync(filesDir, { recursive: true, mode: 0o700 })
    let prompt = job.request.prompt
    const files = job.request.files.map(({ data, originalPath, ...file }) => {
      const path = join(filesDir, file.id.replace(/[^\w-]/g, ""))
      writeFileSync(path, Buffer.from(data, "base64"), { mode: 0o600 })
      if (originalPath) prompt = prompt.split(originalPath).join(path)
      return { ...file, path }
    })
    if (!isDeviceJob(job) && !workspaces.includes(job.workspaceId))
      throw new Error("Workspace není povolen provozovatelem workeru")
    const cwd = workerDirectory(job.request.cwd, workspaceRoots[job.workspaceId] ?? roots)
    if (job.request.project && !existsSync(cwd))
      throw new Error("Projekt na workeru neexistuje. Nejdřív připravte Git checkout.")
    mkdirSync(cwd, { recursive: true, mode: 0o700 })
    await providers.execute(Schema.decodeUnknownSync(HarnessId)(job.provider), {
      ...job.request,
      providerSettings: providerSettings[job.provider],
      prompt,
      cwd,
      files,
      resources: job.resources,
      skillsRoot: materializeSkills(job.resources, join(dir, "skill-snapshots")),
      signal: controller.signal,
      emit,
      ask: (request) =>
        new Promise<Decision>((done) => {
          const id = randomUUID()
          job.approval = { id, request }
          state.approvalId = id
          const finish = (decision: Decision) => {
            controller.signal.removeEventListener("abort", abort)
            state.approval = undefined
            done(decision)
          }
          const abort = () => finish({ behavior: "deny" })
          state.approval = finish
          controller.signal.addEventListener("abort", abort, { once: true })
          spool.save()
        })
    })
  }
  void run()
    .catch((error: unknown) => emit({ type: "error", message: String(error) }))
    .finally(() => {
      job.status = stopping || (isDeviceJob(job) && job.status === "interrupted") ? "interrupted" : "done"
      spool.save()
      active.delete(job.id)
    })
}
// After a process crash, do not claim to have resumed a native agent.
for (const job of spool.value.jobs) if (job.status === "running") job.status = "interrupted"
spool.save()
let stopping = false
const status = async (authorizedWorkflowState = false): Promise<WorkerState> => {
  await spool.flush()
  return {
    ...(authorizedWorkflowState ? { workflowResults: workflows.results() } : {}),
    poll: {
      ...(workflowKeyIds.length ? { workflowCapability: 1 as const, workflowAudience, workflowKeyId: workflowKeyIds[0], workflowKeyIds } : {}), workflowReceived: workflows.results().map(r => r.id), workflowActive: workflows.results().filter(r => ["queued", "running", "suspended"].includes(r.status)).map(r => r.id),
      capacity, os: process.platform, workspaces: advertisedWorkspaces, roots, workspaceRoots, providerHealth,
      providers: providers.infos.map(info => ({ ...configuredProviderInfo(info, providerSettings[info.id], providerHealth[info.id]?.models), available: providerHealth[info.id]?.available ?? info.available })),
      active: [...active.keys()],
      ...(monitor.latest() ? { metrics: monitor.latest()! } : {})
    },
    outputs: spool.value.jobs.filter(job => !isDeviceJob(job)).map(job => ({ id: job.id, offset: 0, events: job.events,
      ...(job.approval ? { approval: job.approval } : {}), done: job.status === "done" }))
  }
}
const apply = async (command: WorkerCommand) => {
  if (!command || typeof command.id !== "string" || !command.id || !Array.isArray(command.jobs) ||
    !Array.isArray(command.workspaces) || !command.workspaces.every(id => typeof id === "string") ||
    !Array.isArray(command.cancel) || !Array.isArray(command.decisions) || !Array.isArray(command.acknowledgements) ||
    !command.providerSettings || typeof command.providerSettings !== "object") throw new Error("Neplatný příkaz")
  if ((verifyWorkflow || command.workflows && (command.workflows.jobs.length || command.workflows.cancel.length)) && (!verifyWorkflow || command.workflows?.audience !== workflowAudience || !verifyWorkflow(command)))
    throw new Error("Workflow příkaz není podepsaný schváleným dispatch serverem")
  if (command.id === spool.value.lastCommand) return
  if (command.configureProviders !== false) {
    workspaces = [...new Set([...advertisedWorkspaces, ...command.workspaces])]
    spool.value.workspaces = workspaces
    if (JSON.stringify(command.providerSettings) !== JSON.stringify(providerSettings) || Date.now() - healthAt > 60_000) {
      providerHealth = Object.fromEntries(await Promise.all(Object.entries(command.providerSettings).map(async ([id, settings]) => [id, await checkProvider(Schema.decodeUnknownSync(HarnessId)(id), settings)])))
      healthAt = Date.now()
    }
    providerSettings = structuredClone(command.providerSettings)
    spool.value.providerSettings = providerSettings
  }
  const accepted: Job[] = []
  for (const job of command.jobs) {
    if (!job || !/^[\w-]+$/.test(job.id) || !/^[\w-]+$/.test(job.workspaceId) || !/^[\w-]+$/.test(job.threadId) ||
      !job.request || typeof job.request.cwd !== "string" || !Array.isArray(job.request.files) ||
      !workspaces.includes(job.workspaceId)) throw new Error("Neplatný běh nebo nepovolený workspace")
    Schema.decodeUnknownSync(HarnessId)(job.provider)
    if (spool.value.jobs.some(existing => existing.id === job.id)) continue
    if (active.size + accepted.length >= capacity) throw new Error("Kapacita workeru je vyčerpaná")
    workerDirectory(job.request.cwd, workspaceRoots[job.workspaceId] ?? roots)
    accepted.push({ ...job, events: [], status: "running" })
  }
  const workflowJobs = command.workflows?.jobs ?? []
  const knownWorkflows = new Set(workflows.results().map(r => r.id))
  const newWorkflows = workflowJobs.filter(job => !knownWorkflows.has(job.id))
  if (active.size + accepted.length + workflows.results().filter(r => ["queued", "running", "suspended"].includes(r.status)).length + newWorkflows.length > capacity)
    throw new Error("Kapacita workeru je vyčerpaná")
  // Each queue durably deduplicates receipts before execution or acknowledgement.
  for (const ack of command.acknowledgements) {
    const job = spool.value.jobs.find(j => j.id === ack.id)
    if (job && !isDeviceJob(job) && ["done", "interrupted"].includes(job.status) && ack.offset === job.events.length)
      spool.value.jobs = spool.value.jobs.filter(j => j.id !== job.id)
  }
  spool.value.jobs.push(...accepted)
  workflows.cancel(command.workflows?.cancel ?? [])
  if (command.workflows?.jobs.length) await workflows.accept(command.workflows.jobs, workspaces)
  spool.value.lastCommand = command.id
  spool.save()
  await spool.flush()
  for (const id of command.cancel) active.get(id)?.controller.abort()
  for (const decision of command.decisions) {
    const state = active.get(decision.jobId)
    if (state?.approvalId === decision.id) state.approval?.(decision.decision)
  }
  for (const job of accepted) start(job)
}
// Serialize state/command requests to avoid concurrent duplicate dispatch.
let handling = Promise.resolve()
const server = createServer((request, response) => {
  const deviceRoute = request.url === "/api/worker/device/state" || request.url === "/api/worker/device/command"
  if (deviceRoute) {
    if (!process.env.AI_HUB_WORKER_DEVICES_FILE) { response.writeHead(404).end(); return }
    if (request.headers.origin) { response.writeHead(403).end(); return }
    const handleDevice = async () => {
      try {
        if (stopping) { response.writeHead(503).end(); return }
        const grant = authorizeDevice(process.env.AI_HUB_WORKER_DEVICES_FILE, request.headers.authorization ?? "")
        if (!grant) { response.writeHead(401).end(); return }
        if (request.url === "/api/worker/device/command") {
          if (request.method !== "POST" || !request.headers["content-type"]?.startsWith("application/json")) { response.writeHead(415).end(); return }
          const chunks: Buffer[] = []; let size = 0
          for await (const chunk of request) {
            size += chunk.length
            if (size > 256 * 1024) { response.writeHead(413).end(); return }
            chunks.push(Buffer.from(chunk))
          }
          const command = deviceAction(JSON.parse(Buffer.concat(chunks).toString("utf8")) as DeviceCommand)
          if (command.action === "submit") {
            const offered = deviceJob(grant, command.turn, workspaceRoots[grant.workspaceId] ?? roots)
            if (spool.value.deviceCancelled?.includes(offered.id)) { response.writeHead(409).end(); return }
            const existing = spool.value.jobs.find(job => job.id === offered.id)
            if (existing) {
              if (!isDeviceJob(existing) || existing.device.requestHash !== offered.device.requestHash) throw new Error("Device run ID reused with another request")
            } else {
              if (active.size + workflows.results().filter(run => ["queued", "running", "suspended"].includes(run.status)).length >= capacity) { response.writeHead(409).end(); return }
              spool.value.jobs.push(offered)
              spool.save(); await spool.flush()
              start(offered)
            }
          } else {
            const job = spool.value.jobs.filter(isDeviceJob).find(candidate => candidate.device.id === grant.id && candidate.device.runId === command.runId && deviceGrantStillValid(process.env.AI_HUB_WORKER_DEVICES_FILE, candidate))
            if (command.action === "cancel" && (!job || job.status === "running")) {
              const cancelledId = `device_${deviceHash(`${grant.id}:${command.runId}`).slice(0, 40)}`
              spool.value.deviceCancelled ??= []
              if (!spool.value.deviceCancelled.includes(cancelledId)) spool.value.deviceCancelled.push(cancelledId)
              spool.save(); await spool.flush()
            }
            if (!job) {
              if (command.action === "cancel") { response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(deviceState(grant, spool.value.jobs))); return }
              response.writeHead(404).end(); return
            }
            const running = active.get(job.id)
            if (command.action === "cancel" && job.status === "running") { job.status = "interrupted"; running?.controller.abort() }
            else if (command.action === "decision" && running && running.approvalId === command.approvalId) { running.approval?.(command.decision); delete job.approval }
            spool.save(); await spool.flush()
          }
        } else if (request.method !== "GET") { response.writeHead(405).end(); return }
        await spool.flush()
        response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(deviceState(grant, spool.value.jobs)))
      } catch {
        response.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: "Device request rejected" }))
      }
    }
    handling = handling.then(handleDevice).catch(error => { console.error(String(error)); stop() })
    return
  }
  const authorization = request.headers.authorization ?? ""
  if (!sameToken(authorization, `Bearer ${token}`)) {
    response.writeHead(401).end(); return
  }
  if (request.headers.origin) { response.writeHead(403).end(); return }
  // Editor traffic runs beside the job queue: a language server waiting for a reply must not hold up agents.
  if (request.method === "POST" && request.url === "/api/worker/workbench") { void serveWorkbench(request, response); return }
  const stateRequest = request.method === "GET" && request.url === "/api/worker/state"
  const commandRequest = request.method === "POST" && request.url === "/api/worker/command"
  if (!stateRequest && !commandRequest) { response.writeHead(404).end(); return }
  if (commandRequest && !request.headers["content-type"]?.startsWith("application/json")) {
    response.writeHead(415).end(); return
  }
  const handle = async () => {
    try {
      if (stopping) { response.writeHead(503).end(); return }
      if (commandRequest) {
        const chunks: Buffer[] = []
        let size = 0
        for await (const chunk of request) {
          size += chunk.length
          if (size > 512 * 1024 * 1024) { response.writeHead(413).end(); return }
          chunks.push(Buffer.from(chunk))
        }
        await apply(JSON.parse(Buffer.concat(chunks).toString("utf8")) as WorkerCommand)
      }
      const body = JSON.stringify(await status(commandRequest && !!verifyWorkflow))
      response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end(body)
    } catch (error) {
      console.error(String(error))
      response.writeHead(400).end(JSON.stringify({ error: "Požadavek workeru selhal" }))
      try { await spool.flush() } catch { stop() }
    }
  }
  handling = handling.then(handle).catch(error => { console.error(String(error)); stop() })
})
async function serveWorkbench(request: import("node:http").IncomingMessage, response: import("node:http").ServerResponse) {
  const reply = (code: number, body: unknown) => {
    if (!response.headersSent) response.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(body))
  }
  try {
    if (stopping) return reply(503, { error: "Worker se zastavuje" })
    if (!request.headers["content-type"]?.startsWith("application/json")) return reply(415, { error: "Vyžadován JSON" })
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of request) {
      size += chunk.length
      if (size > 8 * 1024 * 1024) return reply(413, { error: "Požadavek je příliš velký" })
      chunks.push(Buffer.from(chunk))
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { workspaceId?: unknown; request?: unknown }
    if (typeof body.workspaceId !== "string" || !workspaces.includes(body.workspaceId)) return reply(403, { error: "Workspace není povolen provozovatelem workeru" })
    const input = Schema.decodeUnknownSync(WorkbenchRequest)(body.request)
    reply(200, await workbench.handle(body.workspaceId, workspaceRoots[body.workspaceId] ?? roots, input))
  } catch (error) {
    reply(workbenchStatus(error), { error: error instanceof Error ? error.message : String(error) })
  }
}
let finish!: () => void
const stopped = new Promise<void>(done => { finish = done })
const stop = () => {
  if (stopping) return
  stopping = true
  workflows.cancel(workflows.results().map(r => r.id))
  for (const run of active.values()) run.controller.abort()
  server.close(() => finish())
  server.closeIdleConnections()
}
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, stop)
server.listen(port, host)
await once(server, "listening")
const address = server.address()
console.log(`AI Hub worker listening on ${host}:${typeof address === "object" && address ? address.port : port}`)
// A storage outage must stop agents even while the Hub is disconnected.
const timer = setInterval(() => {
  for (const job of spool.value.jobs.filter(isDeviceJob)) if (job.status === "running" && !deviceGrantStillValid(process.env.AI_HUB_WORKER_DEVICES_FILE, job)) {
    job.status = "interrupted"; active.get(job.id)?.controller.abort(); spool.save()
  }
  void spool.flush().catch(error => { console.error(String(error)); stop() }) }, 1000)
try {
  await stopped
  await handling
  while (active.size) await new Promise(done => setTimeout(done, 50))
} finally {
  clearInterval(timer)
  monitor.stop()
  workbench.dispose()
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.off(signal, stop)
  await runtime.runPromise(Effect.void)
  await runtime.dispose()
  await workflows.close()
  await spool.close()
}

}

if (process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href) await runWorker()
