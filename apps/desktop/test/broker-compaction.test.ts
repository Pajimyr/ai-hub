import { afterEach, expect, it, vi } from "vitest"
import { Broker, type Job } from "../src/server/workspaces/broker.ts"
import { fixtureRuntime } from "./fixtures/harness.ts"
const storage = vi.hoisted(() => ({ value: "", writes: 0 }))
vi.mock("../src/server/database.ts", () => ({
  migrateDocument: () => storage.value || undefined,
  readDocument: () => storage.value,
  writeDocument: (_dir: string, _name: string, value: string) => {
    storage.value = value
    storage.writes++
  },
  flushDatabase: async () => {}
}))
afterEach(() => vi.useRealTimers())

const finishedJob = (id: string, workerId: string): Job => ({
  id, workspaceId: "team", threadId: "t", actorId: "alice", provider: "claude", workerId, createdAt: Date.now(), status: "done",
  resources: {} as Job["resources"],
  events: Array.from({ length: 400 }, (_, index) => ({ type: "text", text: `${"x".repeat(200)} ${index}` }) as unknown as Job["events"][number]),
  request: { files: [{ id: "f", name: "shot.png", mime: "image/png", size: 300_000, data: "A".repeat(400_000) }] } as unknown as Job["request"]
})

/**
 * The Hub saves workers.json several times a second while a worker syncs, synchronously, in the
 * Electron main process. Finished jobs kept every event and attachment forever, so each save grew
 * with every turn and froze the window (typing, scrolling) for 100+ ms.
 */
it("drops events and attachment data of jobs finished a while ago, so the document saved on every poll stays small", () => {
  vi.useFakeTimers()
  const broker = new Broker("/unused")
  const worker = broker.register("alice", "Local")
  Object.assign(worker, { providers: [], approved: ["team"], workspaces: ["team"] })
  broker.disk.value.jobs.push(finishedJob("old", worker.id))
  const poll = () => broker.poll(worker, { capacity: 1, workspaces: ["team"], roots: ["/tmp"], active: [], providers: fixtureRuntime.infos })
  poll()
  // Right after finishing, a Hub restart may still need the events to recover the reply.
  expect(broker.disk.value.jobs[0]!.events).toHaveLength(400)
  vi.advanceTimersByTime(11 * 60_000)
  poll()
  const job = broker.disk.value.jobs[0]!
  expect(job.status).toBe("done")
  expect(job.events).toEqual([])
  expect(job.request.files[0]).toMatchObject({ name: "shot.png", data: "" })
  expect(storage.value.length).toBeLessThan(5_000)
  // A worker that resends already acknowledged output does not break the sync.
  expect(broker.ingest(worker, "old", 400, [])).toEqual({ offset: 400 })
})

it("does not write a document whose content did not change", async () => {
  const { Disk } = await import("../src/server/workspaces/disk.ts")
  storage.value = ""
  const disk = new Disk("/unused/workflows.json", () => ({ runs: [] as number[] }))
  const before = storage.writes
  disk.save()
  disk.save()
  expect(storage.writes).toBe(before)
  disk.value.runs.push(1)
  disk.save()
  disk.save()
  expect(storage.writes).toBe(before + 1)
  disk.save(true)
  expect(storage.writes).toBe(before + 2)
})
