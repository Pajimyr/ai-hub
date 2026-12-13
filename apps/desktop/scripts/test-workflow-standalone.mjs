import { cp, mkdir, readFile, realpath } from "node:fs/promises"
import { join, resolve } from "node:path"
import { spawn, execFile } from "node:child_process"
import { once } from "node:events"
import { promisify } from "node:util"
import { randomUUID, createHash, generateKeyPairSync, sign } from "node:crypto"
import assert from "node:assert/strict"

const exec = promisify(execFile)
const waitFor = async (probe, message, child, logs) => {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    const result = await probe()
    if (result) return result
    if (child.exitCode !== null || child.signalCode !== null) break
    await new Promise(done => setTimeout(done, 50))
  }
  throw new Error(`${message}\n${logs()}`)
}

/** Test the shipped worker and its dependency tree, with no source imports or network. */
export const verifyStandaloneWorkflow = async ({ directory, web, executable }) => {
  const repository = join(directory, "plugin")
  await cp(resolve("../../examples/workflow-plugin"), repository, { recursive: true })
  const env = { ...process.env, PATH: "/usr/bin:/bin", HOME: join(directory, "home"), ELECTRON_RUN_AS_NODE: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" }
  const git = async (...args) => (await exec("git", ["-C", repository, "-c", "core.hooksPath=/dev/null", ...args], { env })).stdout.trim()
  await git("init", "--quiet")
  await git("add", ".")
  await git("-c", "user.name=AI Hub Standalone Test", "-c", "user.email=test@example.test", "commit", "--quiet", "-m", "Reproducible packaged workflow fixture")
  const revision = await git("rev-parse", "HEAD")
  const manifest = JSON.parse(await readFile(join(repository, "ai-hub-plugin.json"), "utf8"))
  const definition = JSON.parse(await readFile(join(repository, "workflow.json"), "utf8"))
  const workerData = join(directory, "workflow-worker")
  await mkdir(workerData)
  const signing = generateKeyPairSync("ed25519")
  const publicKey = signing.publicKey.export({ type: "spki", format: "der" }).toString("base64")
  const token = randomUUID()
  const id = randomUUID()
  const job = { id, workspaceId: "standalone", workerId: "standalone-worker", actorId: "owner", eventId: "standalone-manual", triggerId: "manual",
    definition, plugins: [{ id: manifest.id, source: repository, revision, manifest, installedAt: 1, installedBy: "owner" }], input: { name: "Standalone" }, createdAt: 1 }
  const command = { id: randomUUID(), jobs: [], workflows: { jobs: [job], cancel: [] }, workspaces: ["standalone"], providerSettings: {}, cancel: [], decisions: [], acknowledgements: [] }
  let child, origin = "", logs = "", audience = ""
  const launch = async () => {
    origin = ""
    child = spawn(executable, [join(web, "worker.js")], {
      cwd: web, stdio: ["ignore", "pipe", "pipe"],
      env: { ...env, AI_HUB_DEFAULT_RELAYS: "[]", AI_HUB_WORKER_HOST: "127.0.0.1", AI_HUB_WORKER_PORT: "0", AI_HUB_WORKER_TOKEN: token,
        AI_HUB_WORKFLOW_PUBLIC_KEY: publicKey, AI_HUB_WORKER_DATA: workerData, AI_HUB_WORKER_ROOTS: directory, AI_HUB_WORKSPACES: "standalone", AI_HUB_ALLOW_LOCAL_PLUGINS: "1", AI_HUB_PLUGIN_SOURCES: JSON.stringify([repository]) }
    })
    child.stdout.on("data", chunk => {
      logs += chunk
      const port = /AI Hub worker listening on 127\.0\.0\.1:(\d+)/.exec(String(chunk))?.[1]
      if (port) origin = `http://127.0.0.1:${port}`
    })
    child.stderr.on("data", chunk => { logs += chunk })
    await waitFor(() => origin, "Relocated workflow worker did not start", child, () => logs)
    audience = (await (await fetch(`${origin}/api/worker/state`, { headers: { authorization: `Bearer ${token}` } })).json()).poll.workflowAudience
  }
  const stop = async () => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return
    const exited = once(child, "exit")
    child.kill("SIGTERM")
    const force = setTimeout(() => child.kill("SIGKILL"), 5000)
    try { await exited } finally { clearTimeout(force) }
  }
  const request = async (body = { ...command, id: randomUUID(), workflows: { jobs: [], cancel: [] } }) => {
    body.workflows.audience = audience
    body.workflows.expiresAt = Date.now() + 60_000
    body.workflows.signature = undefined
    body.workflows.signature = sign(null, Buffer.from(JSON.stringify(body)), signing.privateKey).toString("base64")
    const response = await fetch(`${origin}/api/worker/${body ? "command" : "state"}`, {
      method: body ? "POST" : "GET", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(10_000)
    })
    assert.equal(response.status, 200, `Packaged worker rejected request: ${await response.clone().text()}`)
    return response.json()
  }
  try {
    await launch()
    assert.equal((await request()).poll.workflowCapability, 1)
    await request(command)
    const result = await waitFor(async () => {
      const state = await request()
      const receipt = state.workflowResults?.find(run => run.id === id)
      return receipt && ["success", "failed", "interrupted", "cancelled"].includes(receipt.status) ? receipt : undefined
    }, "Relocated native workflow did not finish", child, () => logs)
    assert.equal(result.status, "success", `Native workflow failed: ${result.error ?? "unknown error"}`)
    assert.deepEqual(result.output, { text: "HELLO STANDALONE!" })
    const pluginModules = join(workerData, "workflow-plugins", createHash("sha256").update(repository).digest("hex"), revision, "node_modules")
    assert.equal(await realpath(pluginModules), await realpath(join(web, "node_modules")), "Plugin must resolve the relocated worker dependencies")
    await realpath(join(workerData, "mastra", "standalone", `${id}.db`))
    assert.equal((await request(command)).workflowResults.filter(run => run.id === id).length, 1, "Retried command must retain one receipt")
    await stop()
    await launch()
    const restarted = (await request(command)).workflowResults.find(run => run.id === id)
    assert.deepEqual(restarted, result, "Worker restart must retain the result without replaying plugin effects")
    console.log("Relocated worker plugin loading, native tool/step/workflow execution, Mastra persistence and restart deduplication passed.")
  } catch (error) {
    console.error(logs)
    throw error
  } finally { await stop() }
}
