import { MessageChannel, receiveMessageOnPort, Worker } from "node:worker_threads"
import type { StorageCommand, StorageReply } from "./protocol.ts"

interface Connection {
  worker: Worker
  port: MessagePortType
  /** Number of replies the storage thread has posted; it counts up, one per command. */
  signal: Int32Array
  sent: number
  received: number
  /** A background write that failed; reported by the next `storageSettled`. */
  failure?: Error
}
let connection: Connection | undefined
type MessagePortType = import("node:worker_threads").MessagePort

const connect = (): Connection => {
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
      Atomics.add(new Int32Array(workerData.signal),0,1);
      Atomics.notify(new Int32Array(workerData.signal),0);
    }
  });`
  const worker = new Worker(bootstrap, { eval: true, workerData: { url: url.href, port: port2, signal: signal.buffer }, transferList: [port2], execArgv: [] })
  worker.unref()
  port1.unref()
  connection = { worker, port: port1, signal, sent: 0, received: 0 }
  return connection
}

/** Takes the replies that have arrived; failures of background writes are kept for `storageSettled`. */
const collect = (current: Connection, synchronousReply?: number): StorageReply | undefined => {
  const upTo = synchronousReply ?? Atomics.load(current.signal, 0)
  let last: StorageReply | undefined
  while (current.received < upTo) {
    const reply = receiveMessageOnPort(current.port)?.message as StorageReply | undefined
    if (!reply) break
    current.received++
    last = reply
    if (current.received !== synchronousReply && !reply.ok) current.failure ??= new Error(reply.error)
  }
  return current.received === upTo ? last : undefined
}

/**
 * Keeps existing synchronous service contracts while Evolu owns its asynchronous IO thread. The
 * calling thread blocks until the answer is there, so it is for reads and rare writes only.
 */
export function storageRequest(command: StorageCommand): unknown {
  const current = connection ?? connect()
  const sequence = ++current.sent
  // A worker_threads MessagePort, not window.postMessage: there is no target origin.
  // oxlint-disable-next-line unicorn/require-post-message-target-origin
  current.port.postMessage(command)
  const deadline = Date.now() + 60_000
  for (let seen = Atomics.load(current.signal, 0); seen < sequence; seen = Atomics.load(current.signal, 0)) {
    if (Date.now() >= deadline) {
      void current.worker.terminate()
      current.port.close()
      connection = undefined
      throw new Error("Evolu storage did not answer within 60 seconds")
    }
    Atomics.wait(current.signal, 0, seen, 1000)
  }
  const reply = collect(current, sequence)
  if (!reply) throw new Error("Evolu storage returned no response")
  if (!reply.ok) throw new Error(reply.error)
  return reply.value
}

/**
 * Hands a write to the storage thread without waiting for it. Commands keep their order, so a later
 * read sees it; `storageSettled` waits for it without blocking the event loop.
 */
export function storagePost(command: StorageCommand): void {
  const current = connection ?? connect()
  current.sent++
  // A worker_threads MessagePort, not window.postMessage: there is no target origin.
  // oxlint-disable-next-line unicorn/require-post-message-target-origin
  current.port.postMessage(command)
  collect(current)
}

/** Resolves once every command posted so far is done; rejects with a background write that failed. */
export async function storageSettled(): Promise<void> {
  const current = connection
  if (!current) return
  const sequence = current.sent
  const deadline = Date.now() + 60_000
  // `Atomics.waitAsync` does not keep the process alive and the storage thread is unref'd: without
  // this timer, a process with nothing else to do would exit in the middle of the wait.
  const alive = setInterval(() => {}, 1000)
  try {
    for (let seen = Atomics.load(current.signal, 0); seen < sequence; seen = Atomics.load(current.signal, 0)) {
      if (Date.now() >= deadline) throw new Error("Evolu storage did not answer within 60 seconds")
      const waiting = Atomics.waitAsync(current.signal, 0, seen, 1000)
      if (waiting.async) await waiting.value
    }
  } finally {
    clearInterval(alive)
  }
  collect(current)
  const failure = current.failure
  current.failure = undefined
  if (failure) throw failure
}
