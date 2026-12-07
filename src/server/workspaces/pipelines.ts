import { flushDatabase } from "../database.ts"
import { randomUUID } from "node:crypto"
import { join } from "node:path"
import { Effect, Stream } from "effect"
import type { Pipeline, PipelineRun } from "../../shared/workspaces.ts"
import { interpolate, mapValues, valueAt } from "../../shared/workspaces.ts"
import { Chat } from "../chat.ts"
import { Disk } from "./disk.ts"
import { HubError, type WorkspaceHub } from "./hub.ts"

export class Pipelines {
  readonly disk: Disk<{ runs: PipelineRun[]; bindings: Record<string, string> }>
  readonly busy = new Set<string>()
  stopped = false
  constructor(readonly hub: WorkspaceHub) {
    this.disk = new Disk(join(hub.dataDir, "pipelines.json"), () => ({ runs: [], bindings: {} }))
    // An effect may have happened before its result was committed. Never replay it automatically.
    for (const run of this.disk.value.runs)
      if (run.status === "running")
        run.status = run.pipeline.steps[run.index]?.kind === "agent" ? "queued" : "unknown"
    this.disk.save()
  }
  accept(workspaceId: string, pipelineId: string, eventId: string, event: unknown) {
    const w = this.hub.workspace(workspaceId)
    if (w.kind !== "server") throw new HubError(409, "Webhooky jsou pouze pro serverový workspace")
    const pipeline = w.pipelines.find((p) => p.id === pipelineId && p.enabled)
    if (!pipeline) throw new HubError(404, "Pipeline neexistuje")
    const old = this.disk.value.runs.find(
      (r) => r.workspaceId === workspaceId && r.pipeline.id === pipelineId && r.eventId === eventId
    )
    if (old) return old
    if (!eventId || eventId.length > 200) throw new HubError(400, "Vyžadováno jednoznačné ID události")
    if (pipeline.filterPath && String(valueAt(event, pipeline.filterPath)) !== pipeline.filterValue)
      return { ignored: true }
    const key = pipeline.keyPath ? String(valueAt(event, pipeline.keyPath) ?? "") : ""
    if (pipeline.keyPath && !key) throw new HubError(400, "Událost nemá klíč threadu")
    const run: PipelineRun = {
      id: randomUUID(),
      workspaceId,
      pipeline: structuredClone(pipeline),
      eventId,
      event,
      threadId: pipeline.threadId,
      key,
      createdAt: Date.now(),
      index: 0,
      outputs: [],
      status: "queued"
    }
    this.disk.value.runs.push(run)
    this.disk.save()
    return run
  }
  action(id: string, action: string, actorId: string, acknowledgeDuplicate: boolean) {
    const run = this.disk.value.runs.find((r) => r.id === id)
    if (!run) throw new HubError(404, "Spuštění neexistuje")
    const role = this.hub.role(run.workspaceId, actorId)
    if (role === "member") throw new HubError(403, "Pipeline schvaluje správce nebo vlastník")
    if (action === "cancel") {
      run.status = "cancelled"
      for (const job of this.hub.broker.disk.value.jobs)
        if (
          job.workspaceId === run.workspaceId &&
          job.threadId === run.threadId &&
          job.actorId === run.pipeline.responsibleId
        )
          this.hub.broker.cancel(job.id)
    } else if (action === "approve" && run.status === "approval") {
      run.outputs.push({ approvedBy: actorId })
      run.index++
      run.status = "queued"
    } else if (action === "complete" && run.status === "unknown") {
      run.outputs.push({ confirmedBy: actorId })
      run.index++
      run.status = "queued"
    } else if (action === "retry" && (run.status === "failed" || run.status === "unknown")) {
      if (run.status === "unknown" && !acknowledgeDuplicate)
        throw new HubError(409, "Opakování může akci provést podruhé. Potvrďte riziko.")
      run.status = "queued"
      delete run.agentReplyId
      delete run.error
    } else throw new HubError(409, "Akce není v tomto stavu dostupná")
    this.disk.save()
  }
  async tick() {
    await flushDatabase(this.hub.dataDir)
    for (const run of this.disk.value.runs) {
      if (run.status !== "queued" || this.busy.has(run.id)) continue
      const binding = `${run.workspaceId}:${run.pipeline.id}:${run.key || run.threadId || run.id}`
      // Earlier unfinished events block later events aimed at the same thread/key.
      if (
        this.disk.value.runs.some(
          (r) =>
            r.createdAt <= run.createdAt &&
            r.id !== run.id &&
            r.workspaceId === run.workspaceId &&
            ((run.threadId && r.threadId === run.threadId) ||
              (run.key && r.pipeline.id === run.pipeline.id && r.key === run.key)) &&
            !["done", "cancelled"].includes(r.status) &&
            this.disk.value.runs.indexOf(r) < this.disk.value.runs.indexOf(run)
        )
      )
        continue
      if (
        [...this.busy].some((id) => {
          const other = this.disk.value.runs.find((r) => r.id === id)
          return (
            other &&
            ((other.threadId === run.threadId && !!run.threadId) ||
              `${other.workspaceId}:${other.pipeline.id}:${other.key || other.threadId || other.id}` ===
                binding)
          )
        })
      )
        continue
      this.busy.add(run.id)
      void this.execute(run, binding).finally(() => this.busy.delete(run.id))
    }
  }
  async execute(run: PipelineRun, binding: string) {
    try {
      const workspace = this.hub.workspace(run.workspaceId)
      if (
        !workspace.members[run.pipeline.responsibleId] ||
        workspace.members[run.pipeline.responsibleId] === "member"
      )
        throw new Error("Pipeline nemá odpovědného správce")
      const runtime = this.hub.runtime(run.workspaceId)
      const chat = await runtime.runPromise(Chat)
      if (!run.threadId) run.threadId = this.disk.value.bindings[binding] ?? ""
      if (!run.threadId) {
        const step = run.pipeline.steps.find((s) => s.kind === "agent")
        const thread = await runtime.runPromise(
          chat.createThread(undefined, step?.provider ?? "claude", step?.model ?? "default", true)
        )
        run.threadId = thread.id
        this.disk.value.bindings[binding] = thread.id
        this.disk.save()
      }
      while (
        run.index < run.pipeline.steps.length &&
        !this.stopped &&
        !["cancelled", "unknown"].includes(run.status)
      ) {
        const step = run.pipeline.steps[run.index]!
        const value = interpolate(step.value, { event: run.event, outputs: run.outputs })
        if (step.kind === "approval") {
          run.status = "approval"
          this.disk.save()
          return
        }
        run.status = "running"
        this.disk.save()
        await flushDatabase(this.hub.dataDir)
        let output: unknown
        if (step.kind === "http") {
          const parsed = mapValues(JSON.parse(step.value), { event: run.event, outputs: run.outputs }) as {
            url: string
            method?: string
            headers?: Record<string, string>
            body?: unknown
          }
          if (!/^https?:$/.test(new URL(parsed.url).protocol)) throw new Error("HTTP krok vyžaduje HTTP URL")
          try {
            const response = await fetch(parsed.url, {
              method: parsed.method ?? "POST",
              headers: { "content-type": "application/json", ...parsed.headers },
              ...(parsed.body === undefined ? {} : { body: JSON.stringify(parsed.body) }),
              signal: AbortSignal.timeout(30_000),
              redirect: "error"
            })
            const text = await response.text()
            if (!response.ok) throw new Error(`HTTP ${response.status}: ${text.slice(0, 2000)}`)
            output = text.slice(0, 1_000_000)
          } catch (error) {
            if (!(error instanceof Error && error.message.startsWith("HTTP "))) {
              if ((run as PipelineRun).status !== "cancelled") {
                run.status = "unknown"
                run.error = String(error)
                this.disk.save()
              }
              return
            }
            throw error
          }
        } else {
          const snapshot = await runtime.runPromise(chat.events.pipe(Stream.take(1), Stream.runCollect))
          const event = snapshot[0]
          const existing =
            event?.type === "snapshot"
              ? event.threads
                  .find((t) => t.id === run.threadId)
                  ?.messages.find((m) => m.id === run.agentReplyId)
              : undefined
          if (!existing) {
            this.hub.assertMode(run.workspaceId, step.mode ?? "ask")
            await runtime.runPromise(
              chat.updateThread(run.threadId, {
                provider: step.provider ?? "claude",
                model: step.model ?? "default",
                mode: step.mode ?? "ask"
              })
            )
            await runtime.runPromise(
              chat.send(run.threadId, value, [], [], (replyId) => {
                this.hub.noteActor(run.workspaceId, run.threadId, run.pipeline.responsibleId)
                run.agentReplyId = replyId
                this.disk.save()
              })
            )
          }
          const thread = await runtime.runPromise(
            chat.events.pipe(
              Stream.filter((e) => e.type === "thread" || e.type === "snapshot"),
              Stream.map((e) =>
                e.type === "snapshot"
                  ? e.threads.find((t) => t.id === run.threadId)
                  : e.type === "thread" && e.thread.id === run.threadId
                    ? e.thread
                    : undefined
              ),
              Stream.filter(
                (t) => !!t && !!t.messages.find((m) => m.id === run.agentReplyId && m.status !== "streaming")
              ),
              Stream.take(1),
              Stream.runCollect,
              Effect.map((items) => items[0])
            )
          )
          const message = thread?.messages.find((m) => m.id === run.agentReplyId)
          if (!message || message.status !== "done")
            throw new Error(message?.error ?? "Běh agenta byl přerušen")
          output = message.text
        }
        if (this.stopped || (run as PipelineRun).status === "cancelled") return
        run.outputs.push(output)
        run.index++
        delete run.agentReplyId
        run.status = "queued"
        this.disk.save()
        await flushDatabase(this.hub.dataDir)
      }
      if (run.status !== "cancelled" && run.index === run.pipeline.steps.length) {
        run.status = "done"
        this.disk.save()
      }
    } catch (error) {
      if (this.stopped) return
      if (run.status !== "cancelled") {
        run.status = "failed"
        run.error = String(error)
        this.disk.save()
      }
    }
  }
}
export const validatePipeline = (pipeline: Pipeline, hub: WorkspaceHub, workspaceId: string) => {
  if (!pipeline.name.trim() || pipeline.steps.length === 0 || pipeline.steps.length > 50)
    throw new HubError(400, "Pipeline vyžaduje název a 1 až 50 kroků")
  if (
    !hub.workspace(workspaceId).members[pipeline.responsibleId] ||
    hub.workspace(workspaceId).members[pipeline.responsibleId] === "member"
  )
    throw new HubError(400, "Vyberte odpovědného správce")
}
