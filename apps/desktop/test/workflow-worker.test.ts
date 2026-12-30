import { spawn, execFileSync, type ChildProcess } from "node:child_process"
import { once } from "node:events"
import { cp, mkdtemp, readFile, writeFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import { WorkflowSigner } from "../src/server/workflows/signing.ts"
import { inspectPlugin } from "../src/server/workflows/plugins.ts"
import { workflowDefinitionSchema, type WorkflowJob } from "../src/shared/workflows.ts"
import type { WorkerCommand, WorkerState } from "../src/server/workspaces/protocol.ts"

const command = (id: string, jobs: WorkflowJob[]): WorkerCommand => ({ id, jobs: [], workspaces: ["team"], providerSettings: {}, cancel: [], decisions: [], acknowledgements: [], workflows: { jobs, cancel: [] } })

it("runs only on the real worker, durably deduplicates lost responses and interrupts a killed process without replay", async () => {
  const dir = await mkdtemp(join(tmpdir(), "workflow-process-")), repository = join(dir, "plugin")
  await cp(new URL("../../../examples/workflow-plugin", import.meta.url), repository, { recursive: true })
  // Count actual effects and keep a second invocation in progress for a forced process crash.
  const entry = join(repository, "index.mjs")
  await writeFile(entry, `import {appendFileSync} from 'node:fs'; import {setTimeout as delay} from 'node:timers/promises';\n` +
    (await readFile(entry, "utf8")).replace('execute: async ({ name }) => ({ text: `Hello ${name}` })',
      `execute: async ({ name }) => { appendFileSync(${JSON.stringify(join(dir, "effects"))}, name + '\\n'); if(name==='Slow') await delay(60000); return {text:'Hello '+name} }`))
  const git = (...args: string[]) => execFileSync("git", ["-C", repository, "-c", "core.hooksPath=/dev/null", ...args], { encoding: "utf8" }).trim()
  git("init", "--quiet"); git("add", "."); git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--quiet", "-m", "Fixture")
  const plugin = await inspectPlugin(repository, undefined, join(dir, "cache"), { allowLocal: true })
  const definition = workflowDefinitionSchema.parse(JSON.parse(await readFile(join(repository, "workflow.json"), "utf8")))
  const signer = new WorkflowSigner(dir)
  let child: ChildProcess | undefined, base = "", logs = "", audience = ""
  const stop = async (signal: "SIGTERM" | "SIGKILL") => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return
    const exit = once(child, "exit"); child.kill(signal); await exit
  }
  const launch = async (keysEnabled = true) => {
    base = ""; logs = ""
    child = spawn(process.execPath, ["--import", "tsx", "test/fixtures/worker.ts"], { stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, AI_HUB_WORKER_HOST: "127.0.0.1", AI_HUB_WORKER_PORT: "0", AI_HUB_WORKER_TOKEN: "fixture-token", AI_HUB_WORKER_DATA: join(dir, "worker"), AI_HUB_WORKER_ROOTS: dir,
        AI_HUB_WORKFLOW_PUBLIC_KEY: keysEnabled ? signer.publicKey : undefined, AI_HUB_WORKFLOW_PUBLIC_KEYS: JSON.stringify(keysEnabled ? [signer.publicKey] : []), AI_HUB_PLUGIN_SOURCES: JSON.stringify([repository]), AI_HUB_ALLOW_LOCAL_PLUGINS: "1", AI_HUB_CAPACITY: "2" } })
    child.stdout!.on("data", data => { logs += String(data); const port = /listening on 127\.0\.0\.1:(\d+)/.exec(logs)?.[1]; if (port) base = `http://127.0.0.1:${port}` })
    child.stderr!.on("data", data => { logs += String(data) })
    await expect.poll(() => base || logs.includes("Error") && logs, { timeout: 15_000 }).toMatch(/^http:/)
    audience = (await (await fetch(`${base}/api/worker/state`, { headers: { authorization: "Bearer fixture-token" } })).json()).poll.workflowAudience
  }
  const request = async (envelope: WorkerCommand = command(crypto.randomUUID(), [])) => {
    if (envelope.workflows) envelope.workflows.audience = audience
    signer.sign(envelope)
    const response = await fetch(`${base}/api/worker/${envelope ? "command" : "state"}`, {
      method: envelope ? "POST" : "GET", headers: { authorization: "Bearer fixture-token", "content-type": "application/json" }, ...(envelope ? { body: JSON.stringify(envelope) } : {}) })
    expect(response.status, logs).toBe(200)
    return await response.json() as WorkerState
  }
  const job = (id: string, name: string): WorkflowJob => ({ id, workspaceId: "team", workerId: "worker", actorId: "owner", eventId: id, triggerId: "manual", definition, plugins: [plugin], input: { name }, createdAt: 1 })
  try {
    await launch()
    const fast = command("fast-command", [job("fast", "Ada")])
    const forged = await fetch(`${base}/api/worker/command`, { method: "POST", headers: { authorization: "Bearer fixture-token", "content-type": "application/json" }, body: JSON.stringify(fast) })
    expect(forged.status).toBe(400)
    const wrongRecipient = command("cross-worker-replay", [])
    wrongRecipient.workflows!.audience = "another-worker"
    signer.sign(wrongRecipient)
    expect((await fetch(`${base}/api/worker/command`, { method: "POST", headers: { authorization: "Bearer fixture-token", "content-type": "application/json" }, body: JSON.stringify(wrongRecipient) })).status).toBe(400)
    await request(fast)
    const publicState = await (await fetch(`${base}/api/worker/state`, { headers: { authorization: "Bearer fixture-token" } })).json()
    expect(publicState).not.toHaveProperty("workflowResults")
    await expect.poll(async () => (await request()).workflowResults?.find(r => r.id === "fast")?.status, { timeout: 15_000 }).toBe("success")
    expect((await request()).workflowResults?.find(r => r.id === "fast")?.output).toEqual({ text: "HELLO ADA!" })
    await request(fast)
    await request({ ...fast, id: "redelivery-new-command" })
    expect(await readFile(join(dir, "effects"), "utf8")).toBe("Ada\n")
    const slow = command("slow-command", [job("slow", "Slow")])
    await request(slow)
    await expect.poll(async () => await readFile(join(dir, "effects"), "utf8")).toBe("Ada\nSlow\n")
    await stop("SIGKILL")
    await launch()
    const restarted = await request(slow)
    expect(restarted.workflowResults?.find(r => r.id === "slow")?.status).toBe("interrupted")
    expect(restarted.poll.workflowActive).toEqual([])
    await request({ ...command("cancel-before-receipt", []), workflows: { jobs: [], cancel: ["future"] } })
    await stop("SIGKILL")
    await launch()
    const cancelled = await request(command("delayed-job", [job("future", "MustNotRun")]))
    expect(cancelled.workflowResults?.find(r => r.id === "future")?.status).toBe("cancelled")
    await request({ ...slow, id: "slow-redelivery-new-command" })
    expect(await readFile(join(dir, "effects"), "utf8")).toBe("Ada\nSlow\n")
    await stop("SIGKILL")
    await launch(false)
    const legacy = await request(command("legacy-state", []))
    expect(legacy.poll.workflowCapability).toBeUndefined()
    expect(legacy).not.toHaveProperty("workflowResults")
  } finally { await stop("SIGKILL"); await rm(dir, { recursive: true, force: true }) }
}, 40_000)
