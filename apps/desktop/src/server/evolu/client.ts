import { MessageChannel, receiveMessageOnPort, Worker } from "node:worker_threads"
import type { StorageCommand, StorageReply } from "./protocol.ts"

let connection: { worker: Worker; port: MessagePortType; signal: Int32Array } | undefined
type MessagePortType = import("node:worker_threads").MessagePort

/** Keep existing synchronous service contracts while Evolu owns its asynchronous IO thread. */
export function storageRequest(command: StorageCommand): unknown {
  if (!connection) {
    const { port1, port2 } = new MessageChannel()
    const signal = new Int32Array(new SharedArrayBuffer(4))
    const source = import.meta.url.endsWith(".ts")
    const url = new URL(source ? "./storage-worker.ts" : "./storage-worker.js", import.meta.url)
    const bootstrap = `import('node:worker_threads').then(async ({workerData}) => {
      try {
        ${source ? "const { register } = await import('tsx/esm/api'); register();" : ""}
        await import(workerData.url);
      } catch(error) {
        workerData.port.postMessage({ok:false,error:String(error)});
        Atomics.store(new Int32Array(workerData.signal),0,1);
        Atomics.notify(new Int32Array(workerData.signal),0);
      }
    });`
    const worker = new Worker(bootstrap, { eval: true, workerData: { url: url.href, port: port2, signal: signal.buffer }, transferList: [port2], execArgv: [] })
    worker.unref()
    port1.unref()
    connection = { worker, port: port1, signal }
  }
  const { port, signal } = connection
  Atomics.store(signal, 0, 0)
  port.postMessage(command)
  const deadline = Date.now() + 60_000
  while (!Atomics.load(signal, 0)) {
    if (Date.now() >= deadline) {
      void connection.worker.terminate()
      connection.port.close()
      connection = undefined
      throw new Error("Evolu storage did not answer within 60 seconds")
    }
    Atomics.wait(signal, 0, 0, 1000)
  }
  const reply = receiveMessageOnPort(port)?.message as StorageReply | undefined
  if (!reply) throw new Error("Evolu storage returned no response")
  if (!reply.ok) throw new Error(reply.error)
  return reply.value
}
