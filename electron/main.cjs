// Desktop shell for Next.js and the restored backend, running in the same process.
const { spawn } = require("node:child_process")
const { existsSync, readFileSync } = require("node:fs")
const { homedir } = require("node:os")
const { join, resolve } = require("node:path")
const { app, BrowserWindow, dialog, shell } = require("electron")

const root = resolve(__dirname, "..")
const port = Number(process.env.PORT ?? 4317)
const dataDir = process.env.AI_HUB_DATA ?? join(homedir(), ".local", "share", "ai-hub")
const origin = `http://127.0.0.1:${port}`

let server

const reachable = () =>
  fetch(`${origin}/api/ping`).then(
    (response) => response.status === 200 || response.status === 401,
    () => false
  )

/**
 * Reuses a frontend that is already running, otherwise starts standalone Next.js.
 * The Electron binary runs it as plain Node (ELECTRON_RUN_AS_NODE), so no system Node or tsx is needed.
 */
const ensureServer = async () => {
  if (await reachable()) return
  const webRoot = join(root, "dist", "web")
  server = spawn(process.execPath, [join(webRoot, "server.js")], {
    cwd: webRoot,
    stdio: "inherit",
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", NODE_ENV: "production", HOSTNAME: "127.0.0.1", PORT: String(port) }
  })
  for (let attempt = 0; attempt < 150; attempt++) {
    if (server.exitCode !== null) break
    if (await reachable()) return
    await new Promise((done) => setTimeout(done, 200))
  }
  throw new Error("Server ai-hub se nespustil.")
}

const openWindow = async () => {
  const window = new BrowserWindow({ width: 1280, height: 840, title: "ai-hub", autoHideMenuBar: true })
  // Links in answers open in the normal browser, never inside the app window.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url) && !url.startsWith(origin)) shell.openExternal(url)
    return { action: url.startsWith(origin) ? "allow" : "deny" }
  })
  window.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(origin)) event.preventDefault()
  })
  const tokenFile = join(dataDir, "token")
  const token = existsSync(tokenFile) ? readFileSync(tokenFile, "utf8").trim() : undefined
  await window.loadURL(token ? `${origin}/api/login?token=${encodeURIComponent(token)}` : origin)
}

app
  .whenReady()
  .then(ensureServer)
  .then(openWindow)
  .catch((error) => {
    dialog.showErrorBox("ai-hub", String(error?.message ?? error))
    app.quit()
  })

app.on("window-all-closed", () => app.quit())
app.on("will-quit", () => server?.kill("SIGINT"))
