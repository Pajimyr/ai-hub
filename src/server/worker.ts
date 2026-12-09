import { initializeDatabase, flushDatabase, closeDatabase } from "./database.ts"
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
import { Disk } from "./workspaces/disk.ts"

export const runWorker = async (harnessLayer: Layer.Layer<HarnessRuntime> = HarnessRuntimeLive) => {
const origin = process.env.AI_HUB_URL ?? "http://127.0.0.1:4317"
const token = process.env.AI_HUB_WORKER_TOKEN
if (!token) throw new Error("Nastavte AI_HUB_WORKER_TOKEN a AI_HUB_URL")
const dir = process.env.AI_HUB_WORKER_DATA ?? join(homedir(), ".local", "share", "ai-hub-worker")
await initializeDatabase(dir, "worker")
const roots = (process.env.AI_HUB_WORKER_ROOTS ?? homedir()).split(":").map((p) => resolve(p))
const advertisedWorkspaces = (process.env.AI_HUB_WORKSPACES ?? "").split(",").filter(Boolean)
let workspaces = advertisedWorkspaces
const workspaceRoots = Object.fromEntries(
  Object.entries(JSON.parse(process.env.AI_HUB_WORKSPACE_ROOTS ?? "{}") as Record<string, string[]>).map(
    ([id, paths]) => [id, paths.map((path) => resolve(path))]
  )
)
const capacity = Number(process.env.AI_HUB_CAPACITY ?? 1)
const runtime = ManagedRuntime.make(harnessLayer)
const providers = await runtime.runPromise(HarnessRuntime)
const spool = new Disk<{ jobs: Job[] }>(join(dir, "spool.json"), () => ({ jobs: [] }))
let healthAt = 0
let providerHealth: Record<string, Awaited<ReturnType<typeof checkProvider>>> = {}
let providerSettings: Record<string, import("../shared/provider-settings.ts").ProviderSettings> = {}
const active = new Map<
  string,
  { controller: AbortController; approval?: (decision: Decision) => void; approvalId?: string }
>()
const post = async <A>(path: string, body: unknown): Promise<A> => {
  const response = await fetch(`${origin}${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000)
  })
  if (!response.ok) throw new Error(`Worker API ${response.status}: ${await response.text()}`)
  return (await response.json()) as A
}
const start = (job: Job) => {
  const controller = new AbortController()
  const state: { controller: AbortController; approval?: (decision: Decision) => void; approvalId?: string } =
    { controller }
  active.set(job.id, state)
  const emit = (event: Job["events"][number]) => {
    job.events.push(event)
    spool.save()
    void flushDatabase(dir).catch(error => {
      console.error("Uložení průběhu selhalo, worker se zastavuje:", String(error))
      stopping = true
      for (const run of active.values()) run.controller.abort()
    })
  }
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
  const run = async () => {
    if (!workspaces.includes(job.workspaceId))
      throw new Error("Workspace není povolen provozovatelem workeru")
    const cwd = workerDirectory(job.request.cwd, workspaceRoots[job.workspaceId] ?? roots)
    if (job.request.project && !existsSync(cwd))
      throw new Error("Projekt na workeru neexistuje. Nejdřív připravte Git checkout.")
    mkdirSync(cwd, { recursive: true, mode: 0o700 })
    await providers.execute(Schema.decodeUnknownSync(HarnessId)(job.provider), {
      ...job.request,
      ...(job.request.browserMcp ? { browserMcp: { ...job.request.browserMcp, url: new URL(job.request.browserMcp.url, origin).href } } : {}),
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
      job.status = "done"
      spool.save()
      active.delete(job.id)
    })
}
// After a process crash, do not claim to have resumed a native agent.
for (const job of spool.value.jobs) if (job.status === "running") job.status = "interrupted"
spool.save()
let stopping = false
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    stopping = true
    for (const run of active.values()) run.controller.abort()
  })
while (true) {
  if (stopping) break
  try {
    await flushDatabase(dir)
    // Flush durable output before announcing active agents, including completion after a disconnect.
    for (const job of spool.value.jobs) {
      const result = await post<{ offset: number }>(`/api/worker/jobs/${job.id}`, {
        offset: 0,
        events: job.events,
        ...(job.approval ? { approval: job.approval } : {}),
        done: job.status === "done"
      })
      if (["done", "interrupted"].includes(job.status) && result.offset === job.events.length) {
        spool.value.jobs = spool.value.jobs.filter((j) => j.id !== job.id)
        spool.save()
      }
    }
    const result = await post<{
      jobs: Job[]
      workspaces?: string[]
      providerSettings?: typeof providerSettings
      cancel: string[]
      decisions: { jobId: string; id: string; decision: Decision }[]
    }>("/api/worker/poll", {
      capacity,
      os: process.platform,
      workspaces: advertisedWorkspaces,
      roots,
      workspaceRoots,
      providerHealth,
      providers: providers.infos.map(info => ({ ...configuredProviderInfo(info, providerSettings[info.id], providerHealth[info.id]?.models), available: providerHealth[info.id]?.available ?? info.available })),
      active: [...active.keys()]
    })
    workspaces = result.workspaces ?? advertisedWorkspaces
    const nextSettings = result.providerSettings ?? {}
    if (JSON.stringify(nextSettings) !== JSON.stringify(providerSettings) || Date.now() - healthAt > 60_000) {
      providerHealth = Object.fromEntries(await Promise.all(Object.entries(nextSettings).map(async ([id, settings]) => [id, await checkProvider(Schema.decodeUnknownSync(HarnessId)(id), settings)])))
      healthAt = Date.now()
    }
    providerSettings = nextSettings
    for (const id of result.cancel) active.get(id)?.controller.abort()
    for (const decision of result.decisions) {
      const state = active.get(decision.jobId)
      if (state?.approvalId === decision.id) state.approval?.(decision.decision)
    }
    for (const job of result.jobs) {
      spool.value.jobs.push(job)
      spool.save()
      await flushDatabase(dir)
      start(job)
    }
  } catch (error) {
    console.error(String(error))
    // A server outage may be spooled. A storage outage must stop execution.
    try { await flushDatabase(dir) } catch {
      stopping = true
      for (const run of active.values()) run.controller.abort()
    }
  }
  await new Promise((done) => setTimeout(done, 1000))
}
await runtime.runPromise(Effect.void)
await runtime.dispose()
await closeDatabase(dir)

}

if (process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href) await runWorker()
