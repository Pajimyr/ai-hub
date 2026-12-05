const { contextBridge, ipcRenderer } = require("electron")

contextBridge.exposeInMainWorld("aiHubDesktop", {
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
