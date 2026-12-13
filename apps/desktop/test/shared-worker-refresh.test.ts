import { expect, it, vi } from "vitest"
import { Broker } from "../src/server/workspaces/broker.ts"
import { fixtureRuntime } from "./fixtures/harness.ts"
const storage = vi.hoisted(() => ({ value: "" }))
vi.mock("../src/server/database.ts", () => ({
  migrateDocument: () => storage.value || undefined,
  readDocument: () => storage.value,
  writeDocument: (_dir: string, _name: string, value: string) => { storage.value = value },
  flushDatabase: async () => {}
}))
it("keeps live worker models across refreshes of an older shared assignment", () => {
  const broker = new Broker("/unused")
  const worker = broker.register("alice", "Shared")
  Object.assign(worker, { shared: true, providers: [], approved: ["team"], workspaces: ["team"] })
  broker.disk.save()
  broker.poll(worker, { capacity: 1, workspaces: ["team"], roots: ["/tmp"], active: [], providers: fixtureRuntime.infos })
  const live = structuredClone(worker.providers)
  const stale = JSON.parse(storage.value)
  stale.workers[0].providers = []
  stale.workers[0].roots = []
  storage.value = JSON.stringify(stale)
  broker.refreshShared()
  expect(worker.providers).toEqual(live)
  expect(worker.roots).toEqual(["/tmp"])
})
