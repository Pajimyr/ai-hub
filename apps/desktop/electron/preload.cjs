const { contextBridge, ipcRenderer } = require("electron")

// Electron's menu shortcuts handle keyboard zoom, but not Ctrl + mouse wheel.
window.addEventListener("wheel", (event) => {
  if (!event.ctrlKey || event.deltaY === 0) return
  event.preventDefault()
  ipcRenderer.send("view:zoom", event.deltaY < 0 ? 1 : -1)
}, { passive: false, capture: true })

contextBridge.exposeInMainWorld("aiHubDesktop", {
  files: { open: (cwd, path) => ipcRenderer.invoke("files:open", cwd, path) },
  webhookOrigin: ipcRenderer.sendSync("webhook:origin"),
  updates: {
    getState: () => ipcRenderer.invoke("updates:state"),
    check: () => ipcRenderer.invoke("updates:check"),
    download: () => ipcRenderer.invoke("updates:download"),
    install: () => ipcRenderer.invoke("updates:install"),
    subscribe: (listener) => {
      const receive = (_event, state) => listener(state)
      ipcRenderer.on("updates:changed", receive)
      return () => ipcRenderer.removeListener("updates:changed", receive)
    }
  }
})
