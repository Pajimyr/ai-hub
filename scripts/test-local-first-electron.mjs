import { _electron as electron, expect } from "@playwright/test"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { DatabaseSync } from "node:sqlite"
import electronPath from "electron"

const directory = await mkdtemp(join(tmpdir(), "ai-hub-electron-sync-"))
const dataDir = join(directory, "data"), profile = join(directory, "profile")
await mkdir(dataDir)
await mkdir(profile)
const now = Date.now()
await writeFile(join(dataDir, "data.json"), JSON.stringify({
  version: 2,
  settings: { defaultProvider: "claude", defaultModel: "demo-fast", defaultMode: "ask", systemPrompt: "", sendKey: "enter", theme: "dark" },
  projects: [], threads: [{ id: "electron-history", title: "Electron history", provider: "claude", model: "demo-fast", mode: "ask", cwd: dataDir, createdAt: now, updatedAt: now,
    messages: [{ id: "answer", role: "assistant", text: "Electron offline history", status: "done", createdAt: now }] }]
}))
const probe = createServer()
probe.listen(0, "127.0.0.1")
await once(probe, "listening")
const port = probe.address().port
await new Promise(done => probe.close(done))
const origin = `http://127.0.0.1:${port}`
const server = spawn(process.execPath, ["--import", "tsx", "--import", "./test/e2e/fixtures/runtime.ts", "dist/web/server.js"], {
  env: { ...process.env, AI_HUB_INSTALLATION: "local", AI_HUB_DATA: dataDir, PORT: String(port), HOSTNAME: "127.0.0.1", NODE_ENV: "production" },
  stdio: ["ignore", "pipe", "pipe"]
})
let logs = "", app
server.stdout.on("data", chunk => { logs = (logs + chunk).slice(-20_000) })
server.stderr.on("data", chunk => { logs = (logs + chunk).slice(-20_000) })
try {
  const deadline = Date.now() + 20_000
  while (!await fetch(`${origin}/api/ping`, { signal: AbortSignal.timeout(2000) }).then(response => response.status === 401, () => false)) {
    if (Date.now() > deadline || server.exitCode !== null) throw new Error("Electron fixture backend did not start")
    await new Promise(done => setTimeout(done, 100))
  }
  // The fixture application skips production token creation. Supply only its
  // public test token to the isolated database used by Electron's login path.
  const db = new DatabaseSync(join(dataDir, "ai-hub.sqlite"))
  db.prepare("INSERT INTO documents(scope,name,value) VALUES ('local','token','fixture') ON CONFLICT(scope,name) DO UPDATE SET value=excluded.value").run()
  db.close()
  app = await electron.launch({ executablePath: electronPath, args: [resolve("electron/main.cjs"), "--no-sandbox", `--user-data-dir=${profile}`],
    env: { ...process.env, AI_HUB_DATA: dataDir, PORT: String(port) } })
  const page = await app.firstWindow()
  await page.waitForLoadState("domcontentloaded")
  await page.goto(`${origin}/?workspace=local&view=thread#electron-history`)
  await expect(page.getByText("Electron offline history", { exact: true })).toBeVisible()
  await page.getByRole("button", { name: "Nastavení", exact: true }).click()
  await page.getByRole("dialog").getByRole("button", { name: "Synchronizace", exact: true }).click()
  await expect(page.getByText(/1 threadů/)).toBeVisible({ timeout: 15_000 })
  await page.keyboard.press("Escape")
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 15_000 })
  await page.context().setOffline(true)
  await expect(page.locator(".banner-top")).toContainText("Offline")
  const composer = page.getByRole("textbox", { name: "Zpráva", exact: true })
  await composer.fill("Electron local draft")
  await expect(page.getByText("Koncept uložen lokálně", { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByText("Electron offline history", { exact: true })).toBeVisible({ timeout: 15_000 })
  await expect(composer).toHaveValue("Electron local draft")
  await page.context().setOffline(false)
  await expect(page.locator(".banner-top")).toHaveCount(0, { timeout: 15_000 })
  console.log("Electron: real Evolu SQLite, offline reload, draft persistence and SSE reconnect passed.")
} catch (error) {
  console.error(logs.replace(/token=[^\s]+/g, "token=<REDACTED>"))
  throw error
} finally {
  await app?.close()
  const exited = server.exitCode === null ? once(server, "exit") : Promise.resolve()
  server.kill("SIGTERM")
  const force = setTimeout(() => server.kill("SIGKILL"), 5000)
  await exited
  clearTimeout(force)
  await rm(directory, { recursive: true, force: true })
}
