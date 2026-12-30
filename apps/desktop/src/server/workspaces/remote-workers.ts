import { randomUUID } from "node:crypto"
import { Schema } from "effect"
import { flushDatabase } from "../database.ts"
import type { Broker } from "./broker.ts"
import { WorkerPoll, WorkerOutput } from "./protocol.ts"
import type { WorkerCommand, WorkerState } from "./protocol.ts"

export const workerEndpoint = (value: string) => {
  const url = new URL(value)
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== "/")
    throw new Error("Zadejte HTTP(S) adresu workeru bez cesty a přihlašovacích údajů")
  return url.origin
}

/** The Hub initiates every connection. A durable command is retried until accepted. */
export class RemoteWorkers {
  private stopped = false
  private readonly controller = new AbortController()
  private readonly active = new Map<string, Promise<void>>()
  constructor(readonly broker: Broker) {}

  tick() {
    if (this.stopped) return
    this.broker.refreshShared()
    for (const worker of this.broker.disk.value.workers) {
      if (worker.local || !worker.endpoint || this.active.has(worker.id)) continue
      const task = this.sync(worker).catch(error => {
        console.error(`Worker ${worker.name}: ${error instanceof Error ? error.message : String(error)}`)
      }).finally(() => this.active.delete(worker.id))
      this.active.set(worker.id, task)
    }
  }

  private async sync(worker: Broker["disk"]["value"]["workers"][number]) {
    const request = async (command?: WorkerCommand) => {
      const response = await fetch(`${worker.endpoint}/api/worker/${command ? "command" : "state"}`, {
        method: command ? "POST" : "GET",
        headers: { authorization: `Bearer ${worker.token}`, ...(command ? { "content-type": "application/json" } : {}) },
        ...(command ? { body: JSON.stringify(command) } : {}),
        redirect: "error",
        signal: AbortSignal.any([this.controller.signal, AbortSignal.timeout(15_000)])
      })
      if (!response.ok) {
        // A rejected command was not accepted. Retrying it forever leaves the chat Working.
        if (command && response.status >= 400 && response.status < 500 && ![408, 429].includes(response.status)) {
          for (const offered of command.jobs) {
            const job = this.broker.disk.value.jobs.find(candidate => candidate.id === offered.id && candidate.workerId === worker.id)
            if (job?.status === "running") {
              job.status = "interrupted"
              job.reason = `Worker odmítl spuštění (HTTP ${response.status}). Zkontrolujte připojení, verzi workeru a povolené adresáře.`
            }
          }
          if (command.workflows) this.broker.workflowDispatch?.rejected(worker.id, command.workflows)
          delete worker.pendingCommand
          this.broker.disk.save()
          await flushDatabase(this.broker.dataDir)
        }
        throw new Error(`HTTP ${response.status}`)
      }
      const body = await response.json() as WorkerState
      const poll = Schema.decodeUnknownSync(WorkerPoll)(body.poll)
      if (!Array.isArray(body.outputs)) throw new Error("Neplatný stav workeru")
      const outputs = body.outputs.map(output => {
        if (typeof output.id !== "string") throw new Error("Neplatné ID běhu")
        return { id: output.id, ...Schema.decodeUnknownSync(WorkerOutput)(output) }
      })
      return { poll, outputs, workflowResults: body.workflowResults }
    }
    const ingest = async (state: WorkerState) => {
      if (Array.isArray(state.workflowResults)) this.broker.workflowDispatch?.ingest(worker.id, state.workflowResults)
      for (const output of state.outputs.filter(item => this.broker.disk.value.jobs.some(job => job.id === item.id && job.workerId === worker.id)))
        this.broker.ingest(worker, output.id, output.offset, output.events, output.approval, output.done)
      await flushDatabase(this.broker.dataDir)
    }
    // Retry before examining active jobs: a lost response must not interrupt a dispatched job.
    let state: WorkerState
    if (worker.pendingCommand) {
      if (worker.pendingCommand.workflows) this.broker.workflowDispatch?.revalidate(worker.id, worker.pendingCommand.workflows)
      this.broker.workflowDispatch?.sign(worker.pendingCommand, worker)
      this.broker.disk.save()
      await flushDatabase(this.broker.dataDir)
      state = await request(worker.pendingCommand)
      await ingest(state)
      delete worker.pendingCommand
      this.broker.disk.save()
      await flushDatabase(this.broker.dataDir)
    } else state = await request()
    await ingest(state)
    const result = this.broker.poll(worker, state.poll)
    // Browser MCP URLs must be reachable from the worker; transport itself needs no Hub URL.
    const origin = process.env.AI_HUB_PUBLIC_ORIGIN ?? `http://127.0.0.1:${process.env.PORT ?? 4317}`
    const jobs = result.jobs.map(job => ({ ...job, request: { ...job.request,
      ...(job.request.browserMcp ? { browserMcp: { ...job.request.browserMcp, url: new URL(job.request.browserMcp.url, origin).href } } : {}),
      ...(job.request.workflowsMcp ? { workflowsMcp: { ...job.request.workflowsMcp, url: new URL(job.request.workflowsMcp.url, origin).href } } : {}) } }))
    const command: WorkerCommand = {
      id: randomUUID(), jobs, workspaces: result.workspaces,
      workflows: this.broker.workflowDispatch?.command(worker.id, { ...state.poll, active: [...state.poll.active, ...jobs.map(job => job.id)] }),
      configureProviders: !worker.shared, providerSettings: result.providerSettings ?? {}, cancel: result.cancel,
      decisions: result.decisions.flatMap(d => d.decision && d.id ? [{ jobId: d.jobId, id: d.id, decision: d.decision }] : []),
      acknowledgements: state.outputs.filter(output => this.broker.disk.value.jobs.some(job => job.id === output.id && job.workerId === worker.id)).map(output => ({ id: output.id, offset: output.offset + output.events.length }))
    }
    this.broker.workflowDispatch?.sign(command, worker)
    worker.pendingCommand = command
    this.broker.disk.save()
    await flushDatabase(this.broker.dataDir)
    await ingest(await request(command))
    delete worker.pendingCommand
    this.broker.disk.save()
    await flushDatabase(this.broker.dataDir)
  }

  /** Best effort: tells a deleted worker to stop its jobs and leave all workspaces. */
  release(worker: Broker["disk"]["value"]["workers"][number], cancel: string[]) {
    if (this.stopped || worker.local || !worker.endpoint) return
    const command: WorkerCommand = { id: randomUUID(), jobs: [], workflows: { jobs: [], cancel }, workspaces: [], configureProviders: !worker.shared, providerSettings: {}, cancel, decisions: [], acknowledgements: [] }
    this.broker.workflowDispatch?.sign(command, worker)
    const task = fetch(`${worker.endpoint}/api/worker/command`, {
      method: "POST",
      headers: { authorization: `Bearer ${worker.token}`, "content-type": "application/json" },
      body: JSON.stringify(command),
      redirect: "error",
      signal: AbortSignal.any([this.controller.signal, AbortSignal.timeout(5_000)])
    }).then(() => {}, () => {}).finally(() => this.active.delete(`release:${worker.id}`))
    this.active.set(`release:${worker.id}`, task)
  }

  async close() {
    this.stopped = true
    this.controller.abort()
    await Promise.all(this.active.values())
  }
}
