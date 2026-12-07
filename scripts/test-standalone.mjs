import { cp, mkdtemp, mkdir, rm, readdir, readlink, access } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve, isAbsolute } from "node:path"
import { spawn } from "node:child_process"
import { createServer } from "node:net"
import { once } from "node:events"
import assert from "node:assert/strict"

// A production bundle must work away from the build checkout and its node_modules.
const directory = await mkdtemp(join(tmpdir(), "ai-hub-standalone-"))
const web = join(directory, "web")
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
    PATH: "/usr/bin:/bin", AI_HUB_DATA: join(directory, "data"), ELECTRON_RUN_AS_NODE: "1" },
  stdio: ["ignore", "pipe", "pipe"]
})
let logs = ""
child.stdout.on("data", (chunk) => { logs += chunk })
child.stderr.on("data", (chunk) => { logs += chunk })
const origin = `http://127.0.0.1:${port}`
try {
  await assert.rejects(access(join(web, "dist")), "Standalone must not include previous build output")
  await assert.rejects(access(join(web, ".git")), "Standalone must omit Git metadata")
  assert.equal((await readdir(web)).some(name => name === ".env" || name.startsWith(".env.")), false, "Standalone must omit environment files")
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
  const sqlite = join(directory, "data", "ai-hub.sqlite")
  const mysql = process.env.AI_HUB_INSTALLATION === "self-hosted" || (process.env.AI_HUB_INSTALLATION !== "local" && !!process.env.AI_HUB_MYSQL_URL)
  if (mysql) {
    await assert.rejects(access(sqlite), "Self-hosted standalone must not create SQLite")
    const { createConnection } = await import("mysql2/promise")
    const connection = await createConnection(process.env.AI_HUB_MYSQL_URL)
    try {
      const [rows] = await connection.execute("SELECT value FROM ai_hub_documents WHERE namespace=? AND scope='local' AND name='token'", [process.env.AI_HUB_DATABASE_NAMESPACE ?? "server"])
      assert.equal(rows.length, 1, "Standalone must persist its login in MySQL")
    } finally { await connection.end() }
  } else await access(sqlite)
  console.log(`Relocated standalone startup, authentication and ${mysql ? "MySQL" : "SQLite"} storage passed.`)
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
