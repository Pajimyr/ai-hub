import type { Approval, ProjectInfo, Thread } from "../shared/schema.ts"
import { isDraft, isRunning, sectionOf } from "../shared/threads.ts"
import type { WorkerInfo, WorkRun, WorkspacesView, Workspace } from "../shared/workspaces.ts"
import { sumUsage } from "./format.ts"

/**
 * Everything the status bar and the dashboard show comes from here, computed from the same state the
 * sidebar already uses. Nothing is sampled: a figure the data cannot back is simply absent.
 */

type Approvals = Readonly<Record<string, ReadonlyArray<Approval>>>

/** A local worker is online while it is switched on; a remote one while it keeps reporting. */
export const isOnline = (worker: WorkerInfo, now: number): boolean => (worker.local ? !!worker.enabled : now - worker.lastSeen < 10_000)

export const workersOf = (view: WorkspacesView | undefined, workspace: Workspace | undefined): ReadonlyArray<WorkerInfo> =>
  view && workspace ? view.workers.filter((w) => w.approved.includes(workspace.id) && w.workspaces.includes(workspace.id)) : []

/** The newest run of a thread in the open workspace. */
export const latestRun = (view: WorkspacesView | undefined, workspace: Workspace | undefined, threadId: string): WorkRun | undefined =>
  view?.runs.filter((run) => run.threadId === threadId && run.workspaceId === workspace?.id).toSorted((a, b) => b.createdAt - a.createdAt)[0]

export interface ThreadWorker {
  readonly name: string
  readonly local: boolean
  /** Display name of the provider profile the worker uses for this thread, if it has one. */
  readonly profile: string | undefined
  readonly worker: WorkerInfo | undefined
}

/** Which worker a thread ran on. A thread that never ran belongs to this device. */
export const threadWorker = (view: WorkspacesView | undefined, workspace: Workspace | undefined, thread: Thread): ThreadWorker => {
  const run = latestRun(view, workspace, thread.id)
  const worker = view?.workers.find((item) => item.id === run?.workerId)
  const local = worker?.local ?? !run?.workerId
  return {
    name: local ? "PC" : worker?.name ?? "Nepřiřazený",
    local,
    profile: worker?.providerSettings?.[thread.provider]?.displayName || undefined,
    worker
  }
}

const listed = (threads: ReadonlyArray<Thread>) => threads.filter((thread) => !isDraft(thread))

export interface ShellCounts {
  readonly working: number
  readonly snoozed: number
  /** Settled threads: the ones the user closed. */
  readonly done: number
  /** Threads that wait for an approval or an answer. */
  readonly waiting: number
}

export const shellCounts = (threads: ReadonlyArray<Thread>, approvals: Approvals, now: number): ShellCounts => {
  const all = listed(threads)
  return {
    working: all.filter(isRunning).length,
    snoozed: all.filter((thread) => sectionOf(thread, now) === "snoozed").length,
    done: all.filter((thread) => sectionOf(thread, now) === "settled").length,
    waiting: all.filter((thread) => (approvals[thread.id]?.length ?? 0) > 0).length
  }
}

export interface ThreadTokens {
  /** Tokens the thread has used in total. */
  readonly session: number
  /** What the last answer read: new input plus what came from the cache. */
  readonly context: number
}

/** Real token counts of a thread, or nothing when no answer reported any. */
export const threadTokens = (thread: Thread | undefined): ThreadTokens | undefined => {
  if (!thread) return undefined
  const total = sumUsage(thread)
  const session = total.input + total.output
  if (session === 0) return undefined
  const last = thread.messages.findLast((message) => message.role === "assistant" && message.usage !== undefined)?.usage
  return { session, context: last ? last.input + last.cached : 0 }
}

/** Which worker the status bar names: the open thread's, a busy one, else the first assigned to the workspace. */
export const statusWorker = (
  view: WorkspacesView | undefined,
  workspace: Workspace | undefined,
  thread: Thread | undefined,
  now: number
): { readonly worker: WorkerInfo; readonly online: boolean } | undefined => {
  const workers = workersOf(view, workspace)
  if (workers.length === 0) return undefined
  const opened = thread ? latestRun(view, workspace, thread.id)?.workerId : undefined
  const busy = view?.runs.find((run) => run.workspaceId === workspace?.id && (run.status === "running" || run.status === "queued") && run.workerId)?.workerId
  const worker = workers.find((item) => item.id === opened) ?? workers.find((item) => item.id === busy) ?? workers.find((item) => isOnline(item, now)) ?? workers[0]!
  return { worker, online: isOnline(worker, now) }
}

export const startOfDay = (now: number): number => {
  const date = new Date(now)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

const lastAnswer = (thread: Thread) => thread.messages.findLast((message) => message.role === "assistant")
const finishedAt = (thread: Thread): number | undefined => {
  const last = lastAnswer(thread)
  return last && last.status === "done" ? last.createdAt + (last.durationMs ?? 0) : undefined
}

export interface DashboardStats {
  readonly working: number
  readonly waiting: number
  readonly doneToday: number
  readonly tokensToday: number
}

export const dashboardStats = (threads: ReadonlyArray<Thread>, approvals: Approvals, now: number): DashboardStats => {
  const all = listed(threads)
  const today = startOfDay(now)
  const counts = shellCounts(threads, approvals, now)
  return {
    working: counts.working,
    waiting: counts.waiting,
    doneToday: all.filter((thread) => (finishedAt(thread) ?? 0) >= today).length,
    tokensToday: all.reduce(
      (sum, thread) => sum + thread.messages.reduce((inner, message) => (message.role === "assistant" && message.createdAt >= today ? inner + (message.usage?.input ?? 0) + (message.usage?.output ?? 0) : inner), 0),
      0
    )
  }
}

export interface RunningThread {
  readonly thread: Thread
  readonly startedAt: number
  readonly blocked: boolean
}

/** Threads whose agent is working right now, longest-running first. */
export const runningThreads = (threads: ReadonlyArray<Thread>, approvals: Approvals): ReadonlyArray<RunningThread> =>
  listed(threads)
    .filter(isRunning)
    .map((thread) => ({ thread, startedAt: lastAnswer(thread)?.createdAt ?? thread.updatedAt, blocked: (approvals[thread.id]?.length ?? 0) > 0 }))
    .toSorted((a, b) => a.startedAt - b.startedAt)

export interface ProjectSummary {
  readonly project: ProjectInfo
  readonly working: number
  readonly snoozed: number
  readonly done: number
  readonly threads: number
  /** The thread to open from the card: the one touched last. */
  readonly latest: Thread | undefined
}

export const projectSummaries = (projects: ReadonlyArray<ProjectInfo>, threads: ReadonlyArray<Thread>, now: number): ReadonlyArray<ProjectSummary> => {
  const all = listed(threads)
  return projects
    .filter((project) => project.archivedAt === undefined)
    .toSorted((a, b) => Number(b.pinnedAt !== undefined) - Number(a.pinnedAt !== undefined) || a.name.localeCompare(b.name, "cs"))
    .map((project) => {
      const own = all.filter((thread) => thread.projectId === project.id)
      return {
        project,
        working: own.filter(isRunning).length,
        snoozed: own.filter((thread) => sectionOf(thread, now) === "snoozed").length,
        done: own.filter((thread) => sectionOf(thread, now) === "settled").length,
        threads: own.length,
        latest: own.toSorted((a, b) => b.updatedAt - a.updatedAt)[0]
      }
    })
}

export type ActivityKind = "done" | "failed" | "waiting" | "snoozed" | "settled"

export interface ActivityEntry {
  readonly id: string
  readonly kind: ActivityKind
  readonly thread: Thread
  readonly at: number
}

/** What happened today, newest first. Each entry is a timestamp the thread already carries. */
export const todayActivity = (threads: ReadonlyArray<Thread>, approvals: Approvals, now: number, limit = 6): ReadonlyArray<ActivityEntry> => {
  const today = startOfDay(now)
  const entries: ActivityEntry[] = []
  for (const thread of listed(threads)) {
    const finished = finishedAt(thread)
    if (finished !== undefined && finished >= today) entries.push({ id: `${thread.id}:done`, kind: "done", thread, at: finished })
    const last = lastAnswer(thread)
    if (last?.status === "error" && last.createdAt + (last.durationMs ?? 0) >= today) entries.push({ id: `${thread.id}:failed`, kind: "failed", thread, at: last.createdAt + (last.durationMs ?? 0) })
    if ((approvals[thread.id]?.length ?? 0) > 0) entries.push({ id: `${thread.id}:waiting`, kind: "waiting", thread, at: thread.updatedAt })
    if (thread.snoozedAt !== undefined && thread.snoozedAt >= today && sectionOf(thread, now) === "snoozed") entries.push({ id: `${thread.id}:snoozed`, kind: "snoozed", thread, at: thread.snoozedAt })
    if (thread.settledAt !== undefined && thread.settledAt >= today) entries.push({ id: `${thread.id}:settled`, kind: "settled", thread, at: thread.settledAt })
  }
  return entries.toSorted((a, b) => b.at - a.at).slice(0, limit)
}

export const workerLoad = (view: WorkspacesView | undefined, workspace: Workspace | undefined, worker: WorkerInfo): number =>
  view?.runs.filter((run) => run.workerId === worker.id && run.workspaceId === workspace?.id && (run.status === "running" || run.status === "queued")).length ?? 0

/** "před 5 min", "před 2 h", "včera": how long ago a dashboard event happened. */
export const ago = (at: number, now: number): string => {
  const minutes = Math.max(0, Math.floor((now - at) / 60_000))
  if (minutes < 1) return "právě teď"
  if (minutes < 60) return `před ${minutes} min`
  if (minutes < 1440) return `před ${Math.floor(minutes / 60)} h`
  const days = Math.floor(minutes / 1440)
  return days === 1 ? "včera" : `před ${days} d`
}

/** Elapsed time of a run: "9s", "1m 09s", "1h 03m". */
export const elapsed = (from: number, now: number): string => {
  const seconds = Math.max(0, Math.floor((now - from) / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`
}

export const greeting = (now: number): string => {
  const hour = new Date(now).getHours()
  return hour >= 5 && hour < 9 ? "Dobré ráno" : hour >= 9 && hour < 12 ? "Dobré dopoledne" : hour >= 12 && hour < 18 ? "Dobré odpoledne" : "Dobrý večer"
}

const plural = (count: number, one: string, few: string, many: string) => (count === 1 ? one : count >= 2 && count <= 4 ? few : many)

/** "3 vlákna běží, 2 čekají na tvé schválení." in correct Czech, with whatever the counts are. */
export const subtitle = (workspace: string, working: number, waiting: number): string => {
  const parts: string[] = []
  if (working > 0) parts.push(`${working} ${plural(working, "vlákno běží", "vlákna běží", "vláken běží")}`)
  if (waiting > 0) parts.push(`${waiting} ${plural(waiting, "čeká", "čekají", "čeká")} na tvé schválení`)
  return `${workspace} · ${parts.length ? `${parts.join(", ")}.` : "Nic neběží a nic na tebe nečeká."}`
}

export const threadWord = (count: number) => plural(count, "vlákno", "vlákna", "vláken")
