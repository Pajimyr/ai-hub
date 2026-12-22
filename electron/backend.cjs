/* oxlint-disable unicorn/require-post-message-target-origin -- Node worker_threads messages have no targetOrigin. */
const { join } = require("node:path")
const { MessageChannel, Worker } = require("node:worker_threads")

// Electron's main thread must never run the synchronous storage compatibility
// layer. Transfer response streams so SSE and downloads retain backpressure.
exports.openDesktopBackend = async (root, directory) => {
  const worker = new Worker(join(__dirname, "backend-worker.cjs"), { workerData: { root, directory }, execArgv: [] })
  const requests = new Set()
  let stopped
  let disposed
  let onReady, onDisposed
  const ready = new Promise((resolve, reject) => { onReady = { resolve, reject } })
  const fail = error => {
    stopped = error
    onReady.reject(error)
    onDisposed?.reject(error)
    for (const close of requests) close(error)
  }
  worker.on("error", fail)
  worker.on("exit", code => fail(new Error(`Desktop backend exited (${code})`)))
  worker.on("message", message => {
    if (message.type === "ready") onReady.resolve()
    else if (message.type === "disposed") onDisposed?.resolve()
    else if (message.type === "error") fail(new Error(message.error))
  })
  const timeout = setTimeout(() => fail(new Error("Desktop backend startup timed out")), 30_000)
  try { await ready } catch (error) { await worker.terminate(); throw error }
  finally { clearTimeout(timeout) }
  return {
    async handle(request) {
      if (stopped) throw stopped
      request.signal.throwIfAborted()
      const body = request.body ? await request.arrayBuffer() : undefined
      if (stopped) throw stopped
      request.signal.throwIfAborted()
      return new Promise((resolve, reject) => {
        const { port1, port2 } = new MessageChannel()
        let reader, controller, complete = false
        const close = error => {
          if (complete) return
          complete = true
          requests.delete(close)
          request.signal.removeEventListener("abort", abort)
          port1.close()
          if (error) {
            reject(error)
            controller?.error(error)
            void reader?.cancel(error).catch(() => {})
          }
        }
        const abort = () => close(request.signal.reason ?? new Error("Request aborted"))
        requests.add(close)
        request.signal.addEventListener("abort", abort, { once: true })
        port1.on("message", message => {
          if (complete) { void message.body?.cancel().catch(() => {}); return }
          if (message.error) { close(new Error(message.error)); return }
          reader = message.body?.getReader()
          const stream = reader ? new ReadableStream({
            start(value) { controller = value },
            async pull(value) {
              try {
                const next = await reader.read()
                if (complete) return
                if (next.done) { value.close(); close() }
                else value.enqueue(next.value)
              } catch (error) { close(error) }
            },
            async cancel(reason) { close(); await reader.cancel(reason) }
          }) : null
          resolve(new Response(stream, { status: message.status, statusText: message.statusText, headers: message.headers }))
          if (!reader) close()
        })
        try {
          worker.postMessage({ type: "request", url: request.url, method: request.method, headers: [...request.headers], body, port: port2 }, body ? [port2, body] : [port2])
        } catch (error) { port2.close(); close(error) }
      })
    },
    dispose() {
      return disposed ??= (async () => {
        const error = new Error("Desktop backend closed")
        for (const close of requests) close(error)
        if (stopped) { await worker.terminate(); return }
        stopped = error
        const completed = new Promise((resolve, reject) => { onDisposed = { resolve, reject } })
        const deadline = setTimeout(() => onDisposed.reject(new Error("Desktop backend shutdown timed out")), 10_000)
        try { worker.postMessage({ type: "dispose" }); await completed }
        finally { clearTimeout(deadline); await worker.terminate() }
      })()
    }
  }
}
