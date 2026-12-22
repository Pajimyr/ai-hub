/* oxlint-disable unicorn/require-post-message-target-origin -- Node worker_threads messages have no targetOrigin. */
const { parentPort, workerData } = require("node:worker_threads")
const { join } = require("node:path")
const { pathToFileURL } = require("node:url")

async function start() {
  const { root, directory } = workerData
  const { createDesktopApplication } = await import(pathToFileURL(join(root, "dist", "web", "desktop-application.js")).href)
  const application = await createDesktopApplication(directory)
  const active = new Set()
  parentPort.on("message", async message => {
    if (message.type === "dispose") {
      try {
        for (const controller of active) controller.abort()
        await application.dispose()
        parentPort.postMessage({ type: "disposed" })
      } catch (error) { parentPort.postMessage({ type: "error", error: String(error) }) }
      return
    }
    if (message.type !== "request") return
    const { port } = message
    const controller = new AbortController()
    active.add(controller)
    port.once("close", () => { controller.abort(); active.delete(controller) })
    // Keep the request's cancellation channel alive until its response is consumed.
    port.start()
    try {
      const response = await application.handle(new Request(message.url, {
        method: message.method, headers: message.headers, body: message.body, signal: controller.signal
      }))
      if (controller.signal.aborted) { await response.body?.cancel(); return }
      port.postMessage({ status: response.status, statusText: response.statusText, headers: [...response.headers], body: response.body }, response.body ? [response.body] : [])
    } catch (error) {
      if (!controller.signal.aborted) port.postMessage({ error: String(error) })
    }
  })
  parentPort.postMessage({ type: "ready" })
}
start().catch(error => parentPort.postMessage({ type: "error", error: String(error) }))
