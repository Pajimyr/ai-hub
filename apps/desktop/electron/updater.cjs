/** Explicit downloads and installs: quitting normally must never install a pending update. */
function createUpdater({
  updater,
  currentVersion,
  supported,
  reason,
  publish,
  confirmInstall,
  beforeInstall,
  recover
}) {
  let state = { supported, currentVersion, phase: "idle", ...(reason ? { message: reason } : {}) }
  let operation
  let pending
  const set = (next) => {
    state = { supported, currentVersion, ...next }
    publish(state)
  }
  const fail = (error, action = operation ?? "check") =>
    set({
      phase: "error",
      version: state.version,
      failedAction: action,
      message: error instanceof Error ? error.message : String(error)
    })
  updater.autoDownload = false
  updater.autoInstallOnAppQuit = false
  updater.autoRunAppAfterInstall = true
  updater.allowPrerelease = false
  updater.allowDowngrade = false
  updater.on("checking-for-update", () => set({ phase: "checking" }))
  updater.on("update-available", (info) => set({ phase: "available", version: info.version }))
  updater.on("update-not-available", () => set({ phase: "idle", message: "Máš aktuální verzi." }))
  updater.on("download-progress", (info) =>
    set({ phase: "downloading", version: state.version, percent: Math.min(100, Math.max(0, info.percent)) })
  )
  updater.on("update-downloaded", (info) => set({ phase: "ready", version: info.version }))
  updater.on("error", (error) => fail(error))
  const execute = (action, task) => {
    if (!supported || pending) return pending ?? Promise.resolve(state)
    operation = action
    pending = Promise.resolve()
      .then(task)
      .catch((error) => fail(error, action))
      .then(() => state)
      .finally(() => {
        pending = undefined
        operation = undefined
      })
    return pending
  }
  return {
    getState: () => state,
    check: () => {
      if (["available", "downloading", "ready", "installing"].includes(state.phase)) return Promise.resolve(state)
      return execute("check", async () => {
        set({ phase: "checking" })
        await updater.checkForUpdates()
      })
    },
    download: () => {
      if (state.phase !== "available" && !(state.phase === "error" && state.failedAction === "download"))
        return Promise.resolve(state)
      return execute("download", async () => {
        set({ phase: "downloading", version: state.version, percent: 0 })
        await updater.downloadUpdate()
      })
    },
    install: () => {
      if (state.phase !== "ready" && !(state.phase === "error" && state.failedAction === "install"))
        return Promise.resolve(state)
      return execute("install", async () => {
        if (!(await confirmInstall())) return
        set({ phase: "installing", version: state.version })
        try {
          await beforeInstall()
          updater.quitAndInstall(false, true)
          // electron-updater emits an error and returns when installation fails.
          if (state.phase === "error") await recover()
        } catch (error) {
          fail(error, "install")
          await recover()
        }
      })
    }
  }
}
const trustedUpdateSender = (event, origin) => {
  try {
    const actual = new URL(event.senderFrame.url)
    const expected = new URL(origin)
    return event.senderFrame === event.sender.mainFrame && actual.protocol === expected.protocol && actual.host === expected.host
  } catch {
    return false
  }
}
module.exports = { createUpdater, trustedUpdateSender }
