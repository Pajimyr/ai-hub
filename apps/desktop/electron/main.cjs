// Desktop shell for the web UI and backend, running in the same process.
const { access } = require("node:fs/promises")
const { constants } = require("node:fs")
const { dirname, join, resolve } = require("node:path")
const { app, BrowserWindow, dialog, ipcMain, shell } = require("electron")
const { autoUpdater } = require("electron-updater")
const { createUpdater, trustedUpdateSender } = require("./updater.cjs")
const { openFile } = require("./open-file.cjs")
const { registerLocalScheme, openLocalApp, isLocalApp } = require("./local-app.cjs")
registerLocalScheme()

const root = resolve(__dirname, "..")
const origin = "ai-hub://app"
let localApp
let window
let updates
let quitting = false
const openDesktop = async () => {
  const runtime = await openLocalApp(root, process.env.AI_HUB_DESKTOP_DATA ?? join(app.getPath("userData"), "local-data"))
  return runtime
}
const stopLocalApp = async () => { await localApp?.dispose(); localApp = undefined }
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
      // Fail before stopping local services if the AppImage cannot be replaced.
      await access(process.env.APPIMAGE, constants.W_OK)
      await access(dirname(process.env.APPIMAGE), constants.W_OK)
      await stopLocalApp()
    },
    recover: async () => {
      localApp = await openDesktop()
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
  const local = isLocalApp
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
  // Not a secret: just the loopback port number where /api/webhooks/* is reachable from outside Electron's own scheme.
  ipcMain.on("webhook:origin", (event) => { event.returnValue = localApp?.webhookOrigin })
  setupUpdates()
  await window.loadURL(`${origin}/`)
  if (process.connected && typeof process.send === "function") process.send({ type: "ai-hub-window-ready" }, () => {})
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
    .then(async () => {
      localApp = await openDesktop()
    })
    .then(openWindow)
    .catch(async (error) => {
      console.error("AI Hub startup failed:", error?.stack ?? String(error))
      dialog.showErrorBox("ai-hub", String(error?.message ?? error))
      await stopLocalApp()
      app.quit()
    })
}
app.on("window-all-closed", () => app.quit())
app.on("before-quit", (event) => {
  if (!localApp || quitting) return
  event.preventDefault()
  quitting = true
  void stopLocalApp().finally(() => app.quit())
})
