import { expect, it } from "vitest"
import type { Approval, Message, Thread } from "../src/shared/schema.ts"
import { ago, dashboardStats, elapsed, projectSummaries, runningThreads, shellCounts, subtitle, threadTokens, todayActivity } from "../src/web/shell-data.ts"

const now = new Date(2026, 4, 12, 14, 0, 0).getTime()
const hour = 3_600_000
const assistant = (patch: Partial<Message>): Message => ({ id: "a", role: "assistant", text: "", status: "done", createdAt: now - hour, ...patch })
const thread = (id: string, patch: Partial<Thread> = {}): Thread => ({ id, title: id, provider: "claude", model: "", mode: "full", cwd: "/p", createdAt: now - 5 * hour, updatedAt: now - hour, messages: [assistant({})], ...patch })
const approval = { id: "ap" } as Approval

it("counts working, snoozed, settled and waiting threads and ignores drafts", () => {
  const threads = [
    thread("run", { messages: [assistant({ status: "streaming" })] }),
    thread("sleep", { snoozedUntil: now + hour }),
    thread("closed", { settledAt: now - hour }),
    thread("ask", { messages: [assistant({ status: "streaming" })] }),
    thread("draft", { messages: [] })
  ]
  expect(shellCounts(threads, { ask: [approval] }, now)).toEqual({ working: 2, snoozed: 1, done: 1, waiting: 1 })
})

it("reports tokens only when an answer carried real usage", () => {
  expect(threadTokens(undefined)).toBeUndefined()
  expect(threadTokens(thread("none"))).toBeUndefined()
  const used = thread("used", { messages: [assistant({ usage: { input: 100, cached: 400, output: 50 } }), assistant({ id: "b", usage: { input: 10, cached: 90, output: 5 } })] })
  expect(threadTokens(used)).toEqual({ session: 165, context: 100 })
})

it("derives the dashboard figures from timestamps the threads already have", () => {
  const today = thread("today", { messages: [assistant({ createdAt: now - hour, durationMs: 1000, usage: { input: 7, cached: 0, output: 3 } })] })
  const yesterday = thread("yesterday", { messages: [assistant({ createdAt: now - 30 * hour, usage: { input: 900, cached: 0, output: 100 } })] })
  expect(dashboardStats([today, yesterday], {}, now)).toEqual({ working: 0, waiting: 0, doneToday: 1, tokensToday: 10 })
  expect(dashboardStats([], {}, now)).toEqual({ working: 0, waiting: 0, doneToday: 0, tokensToday: 0 })
})

it("lists running threads longest first and marks the blocked ones", () => {
  const older = thread("older", { messages: [assistant({ status: "streaming", createdAt: now - 2 * hour })] })
  const newer = thread("newer", { messages: [assistant({ status: "streaming", createdAt: now - hour })] })
  const rows = runningThreads([newer, older], { newer: [approval] })
  expect(rows.map((row) => row.thread.id)).toEqual(["older", "newer"])
  expect(rows.map((row) => row.blocked)).toEqual([false, true])
})

it("summarises projects with their own threads and skips archived ones", () => {
  const projects = [
    { id: "b", name: "Beta", path: "/b", createdAt: 1, missing: false },
    { id: "a", name: "Alfa", path: "/a", createdAt: 1, missing: false },
    { id: "z", name: "Old", path: "/z", createdAt: 1, missing: false, archivedAt: 1 }
  ]
  const threads = [thread("1", { projectId: "a", messages: [assistant({ status: "streaming" })] }), thread("2", { projectId: "a", settledAt: now - hour }), thread("3", { projectId: "b" })]
  const summaries = projectSummaries(projects, threads, now)
  expect(summaries.map((item) => item.project.name)).toEqual(["Alfa", "Beta"])
  expect(summaries[0]).toMatchObject({ working: 1, done: 1, snoozed: 0, threads: 2 })
})

it("builds today's activity newest first and leaves out yesterday", () => {
  const done = thread("done", { messages: [assistant({ createdAt: now - 2 * hour })] })
  const failed = thread("failed", { messages: [assistant({ status: "error", createdAt: now - hour })] })
  const old = thread("old", { messages: [assistant({ createdAt: now - 40 * hour })] })
  const kinds = todayActivity([done, failed, old], {}, now).map((entry) => `${entry.thread.id}:${entry.kind}`)
  expect(kinds).toEqual(["failed:failed", "done:done"])
  expect(todayActivity([], {}, now)).toEqual([])
})

it("formats elapsed time, age and the Czech subtitle", () => {
  expect(elapsed(0, 9_000)).toBe("9s")
  expect(elapsed(0, 69_000)).toBe("1m 09s")
  expect(elapsed(0, 3_780_000)).toBe("1h 03m")
  expect(ago(now, now)).toBe("právě teď")
  expect(ago(now - 5 * 60_000, now)).toBe("před 5 min")
  expect(ago(now - 2 * hour, now)).toBe("před 2 h")
  expect(ago(now - 30 * hour, now)).toBe("včera")
  expect(subtitle("Lokální", 3, 2)).toBe("Lokální · 3 vlákna běží, 2 čekají na tvé schválení.")
  expect(subtitle("Lokální", 1, 1)).toBe("Lokální · 1 vlákno běží, 1 čeká na tvé schválení.")
  expect(subtitle("Lokální", 0, 0)).toBe("Lokální · Nic neběží a nic na tebe nečeká.")
})
