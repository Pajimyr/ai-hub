// Isolated, real server + standalone worker for recording the workflow UI.
// Requires a checkout with development dependencies. No AI provider is invoked.
import { spawn, execFileSync } from "node:child_process"
import { once } from "node:events"
import { createServer } from "node:net"
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const directory = await mkdtemp(join(tmpdir(), "ai-hub-workflow-demo-"))
const port = Number(process.env.AI_HUB_DEMO_PORT ?? 5192)
const base = `http://127.0.0.1:${port}`
const token = "isolated-workflow-demo"
const metadata = resolve(process.env.AI_HUB_DEMO_INFO ?? join(tmpdir(), "ai-hub-workflow-demo.json"))
const children = []
let stopping = false
const stop = async () => {
  if (stopping) return
  stopping = true
  for (const child of children.toReversed()) {
    if (child.exitCode !== null || child.signalCode !== null) continue
    const exited = once(child, "exit")
    child.kill("SIGTERM")
    const timer = setTimeout(() => child.kill("SIGKILL"), 5000)
    try { await exited } finally { clearTimeout(timer) }
  }
  await rm(directory, { recursive: true, force: true })
}
for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => void stop())
const launch = (args, env) => {
  const child = spawn(process.execPath, args, { cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, AI_HUB_DEFAULT_RELAYS: "[]", ...env } })
  children.push(child)
  child.stdout.on("data", chunk => process.stdout.write(chunk))
  child.stderr.on("data", chunk => process.stderr.write(chunk))
  return child
}
const api = async (path, data) => {
  const response = await fetch(`${base}${path}`, { headers: { cookie: `aihub_token=${token}`, ...(data ? { "content-type": "application/json" } : {}) }, ...(data ? { method: "POST", body: JSON.stringify(data) } : {}) })
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}: ${await response.text()}`)
  return response.json()
}
const until = async predicate => {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    if (stopping) throw new Error("Demo stopped")
    try { if (await predicate()) return } catch { /* Startup may not yet be listening. */ }
    await new Promise(done => setTimeout(done, 250))
  }
  throw new Error("Demo startup timed out")
}
try {
  const repository = join(directory, "plugin")
  await cp(join(root, "../../examples/workflow-plugin"), repository, { recursive: true })
  const git = (...args) => execFileSync("git", ["-C", repository, "-c", "core.hooksPath=/dev/null", ...args], { encoding: "utf8" }).trim()
  git("init", "--quiet")
  git("add", ".")
  git("-c", "user.name=Workflow Demo", "-c", "user.email=demo@example.invalid", "commit", "--quiet", "-m", "Reproducible local Git plugin")
  await writeFile(join(directory, "token"), token, { mode: 0o600 })
  launch(["--import", "tsx", "src/server/main.ts"], { AI_HUB_DATA: directory, AI_HUB_HOST: "127.0.0.1", PORT: String(port), NODE_ENV: "development", AI_HUB_ALLOW_LOCAL_PLUGINS: "1" })
  await until(async () => (await api("/api/workspaces")).workspaces?.length)
  const workspace = await api("/api/workspaces", { name: "Workflow studio", kind: "server" })
  const query = `?workspace=${workspace.id}`
  const action = data => api(`/api/workspaces/action${query}`, data)
  const workflow = data => api(`/api/workspaces/workflows${query}`, data)
  const probe = createServer().listen(0, "127.0.0.1")
  await once(probe, "listening")
  const workerPort = probe.address().port
  await new Promise(done => probe.close(done))
  const worker = await action({ op: "worker", name: "Demo main worker", endpoint: `http://127.0.0.1:${workerPort}`, token: "isolated-demo-worker" })
  await action({ op: "assign-worker", workerId: worker.id })
  const keys = await api(`/api/workspaces/workflows${query}`)
  launch(["--import", "tsx", "src/server/worker.ts"], { AI_HUB_WORKER_HOST: "127.0.0.1", AI_HUB_WORKER_PORT: String(workerPort), AI_HUB_WORKER_TOKEN: "isolated-demo-worker", AI_HUB_WORKER_DATA: join(directory, "worker"), AI_HUB_WORKER_ROOTS: directory, AI_HUB_WORKSPACES: workspace.id, AI_HUB_PLUGIN_SOURCES: JSON.stringify([repository]), AI_HUB_WORKFLOW_PUBLIC_KEY: keys.signingKeys[worker.id].publicKey, AI_HUB_WORKFLOW_PUBLIC_KEYS: JSON.stringify([keys.signingKeys[worker.id].publicKey]) })
  await until(async () => (await api(`/api/workspaces${query}`)).workers.some(item => item.id === worker.id && item.workflowCapability === 1))
  await workflow({ op: "plugin-install", source: repository, trust: true })
  await workflow({ op: "main-worker", workerId: worker.id })
  const definition = JSON.parse(await readFile(join(repository, "workflow.json"), "utf8"))
  definition.name = "Pozdrav z Git pluginu"
  definition.triggers.find(item => item.kind === "cron").enabled = false
  // Demo-only webhook secret is private to this temporary server.
  await workflow({ op: "secret", name: "GREETING_WEBHOOK", value: "isolated-demo-webhook" })
  await workflow({ op: "workflow-save", definition })
  await mkdir(dirname(metadata), { recursive: true })
  const info = { base, workspaceId: workspace.id, workerId: worker.id, repository, revision: git("rev-parse", "HEAD"), login: `${base}/api/login?token=${token}`, url: `${base}/${query}` }
  await writeFile(metadata, JSON.stringify(info, null, 2), { mode: 0o600 })
  console.log(`\nWORKFLOW_DEMO_READY ${metadata}\n${info.login}\n${info.url}\n`)
} catch (error) {
  await stop()
  throw error
}
