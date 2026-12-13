import { cp, mkdtemp, mkdir, rm, readdir, readlink, access } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, dirname, resolve, isAbsolute } from "node:path"
import { spawn } from "node:child_process"
import { createServer } from "node:net"
import { once } from "node:events"
import assert from "node:assert/strict"
import { verifyStandaloneWorkflow } from "./test-workflow-standalone.mjs"

// A production bundle must work away from the build checkout and its node_modules.
const directory = await mkdtemp(join(tmpdir(), "ai-hub-standalone-"))
const web = join(directory, "packages", "runtime", "web")
await mkdir(dirname(web), { recursive: true })
// An unrelated ancestor dependency tree must never override the packaged runtime.
await mkdir(join(directory, "node_modules"))
await cp(resolve(process.argv[2] ?? "dist/web"), web, { recursive: true, verbatimSymlinks: true })
const home = join(directory, "home")
await mkdir(home)
const probe = createServer()
probe.listen(0, "127.0.0.1")
await once(probe, "listening")
const port = probe.address().port
await new Promise((done) => probe.close(done))
const child = spawn(process.argv[3] ? resolve(process.argv[3]) : process.execPath, [join(web, "server.js")], {
  cwd: web,
  env: { ...process.env, NODE_ENV: "production", HOSTNAME: "127.0.0.1", PORT: String(port), HOME: home,
    PATH: "/usr/bin:/bin", AI_HUB_DEFAULT_RELAYS: "[]", AI_HUB_DATA: join(directory, "data"), ELECTRON_RUN_AS_NODE: "1" },
  stdio: ["ignore", "pipe", "pipe", "ipc"]
})
let desktopToken
child.on("message", message => { if (message?.type === "ai-hub-ready") desktopToken = message.token })
let logs = ""
child.stdout.on("data", (chunk) => { logs += chunk })
child.stderr.on("data", (chunk) => { logs += chunk })
const origin = `http://127.0.0.1:${port}`
try {
  for (const entry of await readdir(web, { recursive: true, withFileTypes: true })) {
    if (entry.isSymbolicLink()) {
      const target = await readlink(join(entry.parentPath, entry.name))
      assert.equal(isAbsolute(target), false, `Non-relocatable dependency link: ${entry.name}`)
    }
  }
  const deadline = Date.now() + 20_000
  let response
  while (!response) {
    try { response = await fetch(`${origin}/api/ping`, { signal: AbortSignal.timeout(2000) }) }
    catch {
      if (Date.now() > deadline || child.exitCode !== null) throw new Error("Standalone server did not start")
      await new Promise((done) => setTimeout(done, 100))
    }
  }
  assert.equal(response.status, 401, "Relocated standalone must boot and enforce authentication")
  assert.ok(desktopToken, "Backend must pass its Evolu login to its desktop parent over IPC")
  const login = await fetch(`${origin}/api/login?token=${encodeURIComponent(desktopToken)}`, { redirect: "manual" })
  assert.equal(login.status, 303, "Desktop IPC token must authenticate")
  const page = await fetch(origin)
  assert.equal(page.status, 200, "Standalone must serve the frontend")
  const html = await page.text()
  assert.match(html, /<div id="root"><\/div>/)
  const asset = html.match(/src="([^"]+\.js)"/)
  assert.ok(asset, "Frontend must reference its production JavaScript")
  const javascript = await fetch(new URL(asset[1], origin))
  assert.equal(javascript.status, 200, "Standalone must serve bundled JavaScript")
  assert.match(javascript.headers.get("content-type"), /javascript/)
  await access(join(directory, "data", "evolu", "identity"))
  await assert.rejects(access(join(directory, "data", "ai-hub.sqlite")), "Hub must use Evolu instead of legacy SQLite")
  console.log("Relocated standalone startup, authentication and Evolu storage passed.")
  await verifyStandaloneWorkflow({ directory, web, executable: process.argv[3] ? resolve(process.argv[3]) : process.execPath })
} catch (error) {
  console.error(logs.replace(/token=[^\s]+/g, "token=<REDACTED>"))
  throw error
} finally {
  const exited = once(child, "exit")
  child.kill("SIGTERM")
  const force = setTimeout(() => child.kill("SIGKILL"), 5000)
  await exited
  clearTimeout(force)
  await rm(directory, { recursive: true, force: true })
}
