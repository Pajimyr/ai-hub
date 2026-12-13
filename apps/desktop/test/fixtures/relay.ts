import { Worker } from "node:worker_threads"
import { once } from "node:events"

/** A real Evolu relay on an independent event loop, as with a deployed relay. */
export async function testRelay(directory: string) {
  const worker = new Worker(`(async () => {
    const { register } = await import('tsx/esm/api'); register();
    const { workerData } = await import('node:worker_threads');
    await import(workerData.url);
  })()`, { eval: true, execArgv: [], workerData: { directory, url: new URL("./relay-worker.ts", import.meta.url).href } })
  const [message] = await once(worker, "message") as [{ url: string }]
  let failure: unknown
  worker.on("error", error => { failure = error })
  return { url: message.url, async close() {
    if (worker.threadId !== -1) {
      const closed = Promise.race([once(worker, "message"), once(worker, "exit")])
      worker.postMessage("close", []); await closed; await worker.terminate()
    }
    if (failure) throw failure
  } }
}
