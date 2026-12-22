import { spawn } from "node:child_process"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { once } from "node:events"
import { chromium } from "playwright-core"
import assert from "node:assert/strict"

const directory = await mkdtemp(join(tmpdir(), "ai-hub-packaged-desktop-"))
const child = spawn(resolve(process.argv[2] ?? "release/linux-unpacked/ai-hub"), ["--no-sandbox", "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0"], {
  env: { ...process.env, XDG_CONFIG_HOME: join(directory, "config"), AI_HUB_DESKTOP_DATA: join(directory, "data"), XDG_SESSION_TYPE: "wayland", WAYLAND_DISPLAY: "ai-hub-unavailable" },
  stdio: ["ignore", "ignore", "pipe", "ipc"]
})
let logs = "", browser
const startup = { ready: false }
child.on("message", message => { if (message?.type === "ai-hub-window-ready") startup.ready = true })
child.stderr.on("data", data => { logs += String(data) })
try {
  const deadline = Date.now() + 30000
  let endpoint
  while (!startup.ready || !(endpoint = /DevTools listening on (ws:\/\/127\.0\.0\.1:[^\s]+)/.exec(logs)?.[1])) {
    if (Date.now() > deadline || child.exitCode !== null || child.signalCode !== null || logs.includes("AI Hub startup failed:")) throw new Error("Packaged desktop did not open: " + logs.slice(-1500))
    await new Promise(done => setTimeout(done, 100))
  }
  browser = await chromium.connectOverCDP(endpoint, { timeout: 15000 })
  const context = browser.contexts()[0]
  let page
  while (!(page = context.pages().find(candidate => candidate.url().startsWith("ai-hub://app")))) {
    if (Date.now() > deadline) throw new Error("Packaged desktop did not open the local protocol")
    await new Promise(done => setTimeout(done, 100))
  }
  await page.getByRole("heading", { name: "Vítej v AI Hubu" }).waitFor()
  // Registration step of the onboarding, then the separate recovery step and back.
  for (const label of ["Jméno", "Příjmení", "Nickname"]) assert.equal(await page.getByLabel(label, { exact: true }).count(), 1)
  await page.getByRole("button", { name: "Registrovat nový účet", exact: true }).waitFor()
  await page.getByRole("button", { name: "Přihlásit se pomocí mnemonic" }).click()
  await page.getByRole("heading", { name: "Přihlásit se" }).waitFor()
  assert.equal(await page.getByLabel("Obnovovací fráze").count(), 1)
  await page.getByRole("button", { name: "Zpět na registraci" }).click()
  await page.getByRole("heading", { name: "Vítej v AI Hubu" }).waitFor()
  console.log("Packaged desktop starts over X11 with unavailable Wayland and opens registration using the local protocol.")
} catch (error) {
  console.error("Packaged desktop stderr:", logs)
  throw error
} finally {
  await browser?.close()
  if (child.exitCode === null) { const exited = once(child, "exit"); child.kill("SIGTERM"); const forced = setTimeout(() => child.kill("SIGKILL"), 3000); await exited; clearTimeout(forced) }
  await rm(directory, { recursive: true, force: true })
}
