import { spawn, execFileSync, type ChildProcess } from "node:child_process"
import { once } from "node:events"
import { mkdtemp, rm, writeFile, mkdir, symlink, readFile, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import { deviceHash } from "../src/server/device-worker.ts"
import type { DeviceCommand, DeviceTurn, DeviceWorkerState } from "../src/shared/device-worker.ts"

it("scopes device credentials, approvals and receipts, survives lost replies/restart, and revokes running work without a Hub", async () => {
  const dir = await mkdtemp(join(tmpdir(), "device-worker-")), root = join(dir, "allowed"), file = join(dir, "devices.json")
  await mkdir(root)
  const grant = { id: "iphone", tokenHash: deviceHash("device-secret"), accountId: "synthetic-owner", workspaceId: "team", roots: [root], providers: ["claude"], maxMode: "ask" }
  await writeFile(file, JSON.stringify([grant, { ...grant, id: "other-device", tokenHash: deviceHash("other-secret") }]), { mode: 0o600 })
  await symlink(dir, join(root, "escape"))
  let child: ChildProcess | undefined, base = "", logs = ""
  const stop = async (signal: "SIGTERM" | "SIGKILL" = "SIGTERM") => { if (!child || child.exitCode !== null || child.signalCode !== null) return; const exit = once(child, "exit"); child.kill(signal); await exit }
  const launch = async (enabled = true) => {
    base = ""; logs = ""
    child = spawn(process.execPath, ["--import", "tsx", "test/fixtures/worker.ts"], { stdio: ["ignore", "pipe", "pipe"], env: {
      ...process.env, AI_HUB_WORKER_HOST: "127.0.0.1", AI_HUB_WORKER_PORT: "0", AI_HUB_WORKER_TOKEN: "admin-secret", AI_HUB_WORKER_DATA: join(dir, "worker"), AI_HUB_WORKER_ROOTS: dir,
      AI_HUB_WORKER_DEVICES_FILE: enabled ? file : undefined, AI_HUB_CAPACITY: "2", AI_HUB_WORKSPACES: "desktop-team"
    } })
    child.stdout!.on("data", data => { logs += String(data); const port = /listening on 127\.0\.0\.1:(\d+)/.exec(logs)?.[1]; if (port) base = `http://127.0.0.1:${port}` })
    child.stderr!.on("data", data => { logs += String(data) })
    await expect.poll(() => base || logs, { timeout: 30_000 }).toMatch(/^http:/)
  }
  const request = (command?: DeviceCommand, token = "device-secret") => fetch(`${base}/api/worker/device/${command ? "command" : "state"}`, {
    method: command ? "POST" : "GET", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, ...(command ? { body: JSON.stringify(command) } : {})
  })
  const state = async () => { const response = await request(); expect(response.status, logs).toBe(200); return await response.json() as DeviceWorkerState }
  const turn: DeviceTurn = { version: 1, accountId: "synthetic-owner", workspaceId: "team", runId: "one", threadId: "thread", provider: "claude", model: "demo-fast", prompt: "/tool", cwd: root, mode: "ask" }
  const submit = (value: DeviceTurn = turn) => request({ action: "submit", turn: value })
  try {
    await launch(false)
    expect((await request()).status).toBe(404)
    await stop(); await launch()
    expect((await request(undefined, "wrong")).status).toBe(401)
    expect((await request(undefined, "admin-secret")).status).toBe(401)
    expect((await fetch(`${base}/api/worker/state`, { headers: { authorization: "Bearer device-secret" } })).status).toBe(401)
    for (const change of [{ accountId: "other" }, { workspaceId: "other" }, { provider: "codex" }, { mode: "full" }, { cwd: dir }, { cwd: join(root, "escape") }])
      expect((await submit({ ...turn, ...change } as DeviceTurn)).status).toBe(400)
    expect((await state()).runs).toEqual([])
    expect((await request({ action: "cancel", runId: "late" })).status).toBe(200)
    expect((await submit({ ...turn, runId: "late" })).status).toBe(409)
    expect((await submit()).status).toBe(200)
    await expect.poll(async () => (await state()).runs[0]?.approval).toBeDefined()
    const desktopJob = { id: "desktop-job", workspaceId: "desktop-team", threadId: "desktop-thread", actorId: "desktop-owner", provider: "claude", createdAt: Date.now(), status: "running", events: [],
      resources: { mcps: [], skills: [], sources: [], maxMode: "ask" }, request: { prompt: "independent desktop turn", model: "demo-fast", mode: "ask", cwd: root, files: [], instructions: "" } }
    const coordinator = (body: unknown) => fetch(`${base}/api/worker/command`, { method: "POST", headers: { authorization: "Bearer admin-secret", "content-type": "application/json" }, body: JSON.stringify(body) })
    const desktopCommand = { id: "desktop-command", jobs: [desktopJob], workspaces: [], configureProviders: false, providerSettings: {}, cancel: [], decisions: [], acknowledgements: [] }
    expect((await coordinator(desktopCommand)).status).toBe(200)
    const coordinatorState = await (await fetch(`${base}/api/worker/state`, { headers: { authorization: "Bearer admin-secret" } })).json()
    expect(coordinatorState.poll.workspaces).toEqual(["desktop-team"])
    expect(coordinatorState.outputs.map((output: { id: string }) => output.id)).toEqual(["desktop-job"])
    expect((await state()).runs.map(run => run.runId)).toEqual(["one"])
    expect((await submit()).status).toBe(200) // lost-response redelivery
    expect((await submit({ ...turn, prompt: "changed" })).status).toBe(400)
    const other = await (await request(undefined, "other-secret")).json() as DeviceWorkerState
    expect(other.runs).toEqual([])
    const approvalId = (await state()).runs[0]!.approval!.id
    expect((await request({ action: "decision", runId: "one", approvalId, decision: { behavior: "allow" } })).status).toBe(200)
    await expect.poll(async () => (await state()).runs[0]?.status, { timeout: 10_000 }).toBe("done")
    expect((await state()).runs[0]!.events.filter(event => event.type === "session")).toHaveLength(1)
    await stop("SIGKILL"); await launch()
    expect((await submit()).status).toBe(200)
    expect((await state()).runs[0]!.events.filter(event => event.type === "session")).toHaveLength(1)
    expect((await submit({ ...turn, runId: "two", model: "demo-slow", prompt: "slow" })).status).toBe(200)
    await stop("SIGKILL"); await launch()
    expect((await submit({ ...turn, runId: "two", model: "demo-slow", prompt: "slow" })).status).toBe(200)
    expect((await state()).runs.find(run => run.runId === "two")?.status).toBe("interrupted")
    expect((await submit({ ...turn, runId: "three", model: "demo-slow", prompt: "slow" })).status).toBe(200)
    await writeFile(file, "[]")
    await expect.poll(async () => (await request()).status).toBe(401)
    await new Promise(resolve => setTimeout(resolve, 1200))
    await writeFile(file, JSON.stringify([grant]))
    expect((await state()).runs.find(run => run.runId === "three")?.status).toBe("interrupted")
    const admin = await (await fetch(`${base}/api/worker/state`, { headers: { authorization: "Bearer admin-secret" } })).json()
    expect(admin.outputs.every((output: { id: string }) => output.id === "desktop-job")).toBe(true)
    const deviceJobId = `device_${deviceHash("iphone:one").slice(0, 40)}`
    const count = (await state()).runs.find(run => run.runId === "one")!.events.length
    expect((await coordinator({ ...desktopCommand, id: "desktop-ack-device", jobs: [], acknowledgements: [{ id: deviceJobId, offset: count }] })).status).toBe(200)
    expect((await submit()).status).toBe(200)
    expect((await state()).runs.find(run => run.runId === "one")?.status).toBe("done")
    expect((await state()).runs.find(run => run.runId === "one")!.events.filter(event => event.type === "session")).toHaveLength(1)
  } finally { await stop(); await rm(dir, { recursive: true, force: true }) }
}, 100_000)

it("enrolls and revokes an explicit device grant without persisting its bearer token", async () => {
  const dir = await mkdtemp(join(tmpdir(), "device-enrollment-")), file = join(dir, "devices.json")
  const cli = (...args: string[]) => execFileSync(process.execPath, ["--import", "tsx", "scripts/worker-device.ts", "--file", file, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
  try {
    const output = cli("--account", "synthetic-owner", "--workspace", "team", "--root", dir, "--provider", "claude")
    const token = /One-time device token: (\S+)/.exec(output)![1]!
    const raw = await readFile(file, "utf8"), grants = JSON.parse(raw)
    expect(raw).not.toContain(token)
    expect(grants[0].tokenHash).toBe(deviceHash(token))
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    expect(() => cli("--account", "other", "--workspace", "team", "--root", dir, "--provider", "invalid")).toThrow()
    expect(await readFile(file, "utf8")).toBe(raw)
    cli("--revoke", grants[0].id)
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual([])
  } finally { await rm(dir, { recursive: true, force: true }) }
})
