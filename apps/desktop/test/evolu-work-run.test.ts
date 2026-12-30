import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, vi } from "vitest"
import { openStorage } from "../src/server/evolu/storage.ts"

it("persists large work runs without exceeding Evolu's mutation limit", async () => {
  vi.stubEnv("AI_HUB_DEFAULT_RELAYS", "[]")
  const directory = mkdtempSync(join(tmpdir(), "ai-hub-work-run-"))
  let storage = await openStorage(directory)
  const document = { workers: [], jobs: [{ id: "large", workspaceId: "local", threadId: "thread", status: "queued", request: { prompt: "ž🙂".repeat(150_000) } }] }
  const read = async () => JSON.parse((await storage.read("local", "workers.json"))!)
  try {
    await storage.write("local", "workers.json", JSON.stringify(document))
    expect(await read()).toEqual(document)
    await storage.close()
    storage = await openStorage(directory)
    expect(await read()).toEqual(document)
    document.jobs[0]!.request.prompt += "updated"
    await storage.write("local", "workers.json", JSON.stringify(document))
    expect(await read()).toEqual(document)
    document.jobs[0]!.request.prompt = "small"
    await storage.write("local", "workers.json", JSON.stringify(document))
    expect(await read()).toEqual(document)
    document.jobs = []
    await storage.write("local", "workers.json", JSON.stringify(document))
    expect(await read()).toEqual(document)
  } finally {
    await storage.close()
    rmSync(directory, { recursive: true, force: true })
    vi.unstubAllEnvs()
  }
})
