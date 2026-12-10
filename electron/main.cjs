// Desktop shell for Next.js and the restored backend, running in the same process.
const { spawn } = require("node:child_process")
const { access } = require("node:fs/promises")
const { constants } = require("node:fs")
const { homedir } = require("node:os")
const { dirname, join, resolve } = require("node:path")
const { app, BrowserWindow, dialog, ipcMain, shell } = require("electron")
const { autoUpdater } = require("electron-updater")
const { createUpdater, trustedUpdateSender } = require("./updater.cjs")
const { openFile } = require("./open-file.cjs")

const root = resolve(__dirname, "..")
const port = Number(process.env.PORT ?? 4317)
const dataDir = process.env.AI_HUB_DATA ?? join(homedir(), ".local", "share", "ai-hub")
const origin = `http://127.0.0.1:${port}`
let server
let window
let updates
let quitting = false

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
  if (await reachable()) {
    if (app.isPackaged && !server) throw new Error("Port ai-hub používá jiný server. Před spuštěním desktopové aplikace jej ukonči.")
    return
  }
  const webRoot = join(root, "dist", "web")
  server = spawn(process.execPath, [join(webRoot, "server.js")], {
    cwd: webRoot,
    stdio: "inherit",
    env: { ...process.env, AI_HUB_INSTALLATION: "local", ELECTRON_RUN_AS_NODE: "1", NODE_ENV: "production", HOSTNAME: "127.0.0.1", PORT: String(port) }
  })
  let startError
  server.on("error", (error) => { startError = error })
  for (let attempt = 0; attempt < 150; attempt++) {
    if (startError || server.exitCode !== null || server.signalCode !== null) break
    if (await reachable()) {
    if (app.isPackaged && !server) throw new Error("Port ai-hub používá jiný server. Před spuštěním desktopové aplikace jej ukonči.")
    return
  }
    await new Promise((done) => setTimeout(done, 200))
  }
  throw startError ?? new Error("Server ai-hub se nespustil.")
}
const stopServer = async () => {
  const child = server
  if (!child || !child.pid || child.exitCode !== null || child.signalCode !== null) {
    server = undefined
    return
  }
  await new Promise((done) => {
    const timer = setTimeout(() => child.kill("SIGKILL"), 5000)
    child.once("exit", () => {
      clearTimeout(timer)
      done()
    })
    child.kill("SIGINT")
  })
  server = undefined
}
const setupUpdates = () => {
  const supported = app.isPackaged && process.platform === "linux" && !!process.env.APPIMAGE
  updates = createUpdater({
    updater: autoUpdater,
    currentVersion: app.getVersion(),
    supported,
    reason: supported ? undefined : "Automatické aktualizace jsou dostupné v nainstalované Linux AppImage.",
    publish: (state) => {
      if (window && !window.isDestroyed()) window.webContents.send("updates:changed", state)
    },
    confirmInstall: async () => {
      const result = await dialog.showMessageBox(window, {
        type: "question",
        title: "Aktualizace ai-hub",
        message: "Restartovat a nainstalovat aktualizaci?",
        detail:
          "Ulož si rozpracované změny. Aplikace se zavře a znovu spustí. Běžící místní agenti se mohou přerušit, vzdálené workery zůstávají na svých zařízeních.",
        buttons: ["Restartovat a aktualizovat", "Zrušit"],
        defaultId: 1,
        cancelId: 1
      })
      return result.response === 0
    },
    beforeInstall: async () => {
      // Fail before stopping the server if the AppImage cannot be replaced.
      await access(process.env.APPIMAGE, constants.W_OK)
      await access(dirname(process.env.APPIMAGE), constants.W_OK)
      await stopServer()
    },
    recover: async () => {
      await ensureServer()
    }
  })
  for (const [channel, method] of [
    ["state", "getState"],
    ["check", "check"],
    ["download", "download"],
    ["install", "install"]
  ]) {
    ipcMain.handle(`updates:${channel}`, (event) => {
      if (!window || event.sender !== window.webContents || !trustedUpdateSender(event, origin))
        throw new Error("Nedůvěryhodný požadavek na aktualizaci")
      return updates[method]()
    })
  }
  if (supported) {
    const initial = setTimeout(() => void updates.check(), 10_000)
    const periodic = setInterval(() => void updates.check(), 6 * 60 * 60 * 1000)
    initial.unref()
    periodic.unref()
    app.once("before-quit", () => {
      clearTimeout(initial)
      clearInterval(periodic)
    })
  }
}
const openWindow = async () => {
  window = new BrowserWindow({
    width: 1280,
    height: 840,
    title: "ai-hub",
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  const local = (url) => {
    try {
      return new URL(url).origin === origin
    } catch {
      return false
    }
  }
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url) && !local(url)) void shell.openExternal(url)
    return { action: "deny" }
  })
  window.webContents.on("will-navigate", (event, url) => {
    if (!local(url)) event.preventDefault()
  })
  ipcMain.on("view:zoom", (event, direction) => {
    if (event.sender !== window.webContents || !trustedUpdateSender(event, origin) || (direction !== 1 && direction !== -1)) return
    const factor = window.webContents.getZoomFactor() * (direction > 0 ? 1.1 : 1 / 1.1)
    window.webContents.setZoomFactor(Math.min(3, Math.max(0.5, factor)))
  })
  ipcMain.handle("files:open", (event, cwd, path) => {
    if (event.sender !== window.webContents || !trustedUpdateSender(event, origin)) throw new Error("Nedůvěryhodný požadavek na otevření souboru")
    return openFile(shell, cwd, path)
  })
  setupUpdates()
  const { DatabaseSync } = require("node:sqlite")
  const database = new DatabaseSync(join(dataDir, "ai-hub.sqlite"), { readOnly: true })
  let token
  try { token = database.prepare("SELECT value FROM documents WHERE scope=? AND name=?").get("local", "token")?.value }
  finally { database.close() }
  await window.loadURL(token ? `${origin}/api/login?token=${encodeURIComponent(token)}` : origin)
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on("second-instance", () => {
    if (window) {
      if (window.isMinimized()) window.restore()
      window.focus()
    }
  })
  app
    .whenReady()
    .then(ensureServer)
    .then(openWindow)
    .catch(async (error) => {
      dialog.showErrorBox("ai-hub", String(error?.message ?? error))
      await stopServer()
      app.quit()
    })
}
app.on("window-all-closed", () => app.quit())
app.on("before-quit", (event) => {
  if (!server || quitting) return
  event.preventDefault()
  quitting = true
  void stopServer().finally(() => app.quit())
})
