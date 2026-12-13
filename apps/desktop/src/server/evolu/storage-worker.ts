import { workerData } from "node:worker_threads"
import type { MessagePort } from "node:worker_threads"
import type { StorageCommand, StorageReply } from "./protocol.ts"
import { storageLocation } from "./location.ts"
import { openStorage } from "./storage.ts"

const { port, signal: buffer } = workerData as { port: MessagePort; signal: SharedArrayBuffer }
const signal = new Int32Array(buffer)
const stores = new Map<string, Awaited<ReturnType<typeof openStorage>>>()
async function execute(command: StorageCommand) {
  const location = storageLocation(command.directory)
  let store = stores.get(location.root)
  if (command.action === "close") {
    if (store) { await store.close(); stores.delete(location.root) }
    return
  }
  if (!store) { store = await openStorage(location.directory); stores.set(location.root, store) }
  switch (command.action) {
    case "exportInvitation": return store.exportInvitation(command.workspaceId, command.name)
    case "importInvitation": return store.importInvitation(command.code, command.accountId, command.name)
    case "getRelays": return store.getRelays()
    case "setRelays": return store.setRelays(command.urls)
    case "initialize": case "flush": return
    case "read": return store.read(location.scope, command.name)
    case "write": return store.write(location.scope, command.name, command.value)
    case "saveAttachment": return store.saveAttachment(location.scope, command.thread, command.id, command.name, command.bytes)
    case "readAttachment": return store.readAttachment(location.scope, command.thread, command.id)
    case "deleteAttachments": return store.deleteAttachments(location.scope, command.thread)
  }
}
let pending = Promise.resolve()
port.on("message", (command: StorageCommand) => {
  pending = pending.then(async () => {
    let reply: StorageReply
    try { reply = { ok: true, value: await execute(command) } }
    catch (error) { reply = { ok: false, error: error instanceof Error ? error.message : String(error) } }
    port.postMessage(reply)
    Atomics.store(signal, 0, 1)
    Atomics.notify(signal, 0)
  })
})
