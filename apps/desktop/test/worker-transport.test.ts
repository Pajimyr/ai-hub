import { spawn, type ChildProcess } from "node:child_process"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { randomUUID } from "node:crypto"
import { expect, it } from "vitest"
import { emptyProviderSettings } from "../src/shared/provider-settings.ts"
import type { Job } from "../src/server/workspaces/broker.ts"
import type { WorkerCommand, WorkerState } from "../src/server/workspaces/protocol.ts"

it("accepts inbound commands without a Hub URL and never re-executes a retried command after restart", async () => {
  const dir = await mkdtemp(join(tmpdir(), "hub-worker-listener-"))
  const token = randomUUID()
  let child: ChildProcess | undefined
  let base = ""
  const logs: string[] = []
  const stop = async (signal: "SIGTERM" | "SIGKILL" = "SIGTERM") => {
    if (!child || child.exitCode !== null) return
    const exit = once(child, "exit")
    child.kill(signal)
    await exit
  }
  const launch = async () => {
    base = ""
    const env = { ...process.env }
    for (const key of ["AI_HUB_INSTALLATION", "AI_HUB_MYSQL_URL", "AI_HUB_PUBLIC_ORIGIN", "AI_HUB_HOST"]) delete env[key]
    child = spawn(process.execPath, ["--import", "tsx", "test/fixtures/worker.ts"], {
      env: { ...env, AI_HUB_URL: "", AI_HUB_WORKER_HOST: "127.0.0.1", AI_HUB_WORKER_PORT: "0", AI_HUB_WORKER_TOKEN: token, AI_HUB_WORKER_DATA: dir, AI_HUB_WORKER_ROOTS: dir },
      stdio: ["ignore", "pipe", "pipe"]
    })
    child.stderr?.on("data", data => logs.push(String(data)))
    child.stdout?.on("data", data => {
      const port = /listening on 127\.0\.0\.1:(\d+)/.exec(String(data))?.[1]
      if (port) base = `http://127.0.0.1:${port}`
    })
    const deadline = Date.now() + 10_000
    for (;;) {
      if (base) break
      if (Date.now() > deadline || child.exitCode !== null) throw new Error(logs.join(""))
      await new Promise(done => setTimeout(done, 20))
    }
  }
  const request = async (command?: WorkerCommand) => {
    const response = await fetch(`${base}/api/worker/${command ? "command" : "state"}`, {
      method: command ? "POST" : "GET",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(command ? { body: JSON.stringify(command) } : {})
    })
    expect(response.status).toBe(200)
    return await response.json() as WorkerState
  }
  const job: Job = {
    id: randomUUID(), workspaceId: "team", threadId: randomUUID(), actorId: "owner", provider: "claude", createdAt: Date.now(), status: "running", events: [],
    resources: { mcps: [], skills: [], sources: [], maxMode: "ask" },
    request: { instructions: "", effort: undefined, resume: undefined, prompt: "/tool", model: "demo-fast", mode: "ask", cwd: dir, files: [] }
  }
  const command: WorkerCommand = { id: randomUUID(), jobs: [job], workspaces: ["team"], providerSettings: {}, cancel: [], decisions: [], acknowledgements: [] }
  try {
    await launch()
    const denied = await fetch(`${base}/api/worker/command`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(command) })
    expect(denied.status).toBe(401)
    expect((await request()).poll.active).toEqual([])
    await request(command)
    const state = await request(command)
    expect(state.poll.active).toEqual([job.id])
    expect(state.outputs[0]?.events.filter(event => event.type === "session")).toHaveLength(1)
    expect(state.outputs[0]?.approval).toBeDefined()
    // Terminate while approval is pending. A restart cannot resume its original native agent.
    await stop("SIGKILL")
    await launch()
    const restarted = await request(command)
    expect(restarted.poll.active).toEqual([])
    expect(restarted.outputs[0]?.events.filter(event => event.type === "session")).toHaveLength(1)
    expect(restarted.outputs[0]?.done).toBe(false)
    const acknowledged = await request({ ...command, id: randomUUID(), jobs: [], acknowledgements: [{ id: job.id, offset: restarted.outputs[0]!.events.length }] })
    expect(acknowledged.outputs).toEqual([])
    const profile = { ...emptyProviderSettings(), displayName: "Operator account", binaryPath: "/missing/fixture/claude" }
    const configure = { ...command, id: randomUUID(), jobs: [], workspaces: ["team", "other-team"], providerSettings: { claude: profile } }
    expect((await request(configure)).poll.providers.find(provider => provider.id === "claude")?.name).toBe("Operator account")
    await stop("SIGKILL")
    await launch()
    const restoredProfile = await request()
    expect(restoredProfile.poll.providers.find(provider => provider.id === "claude")?.name).toBe("Operator account")
    const borrowed = await request({ ...configure, id: randomUUID(), configureProviders: false, workspaces: ["team"], providerSettings: {} })
    expect(borrowed.poll.providers.find(provider => provider.id === "claude")?.name).toBe("Operator account")
    const otherTeam = await request({ ...command, id: randomUUID(), configureProviders: false, workspaces: ["other-team"], jobs: [{ ...job, id: randomUUID(), workspaceId: "other-team" }] })
    expect(otherTeam.outputs).toHaveLength(1)
  } finally {
    await stop()
    await rm(dir, { recursive: true, force: true })
  }
}, 30_000)
