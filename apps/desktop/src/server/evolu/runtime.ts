import * as LF from "@evolu/common/local-first"
import * as E from "@evolu/common"
import { installPolyfills } from "@evolu/common/polyfills"
import { createBroadcastChannel, createNodeJsSqliteDriver } from "@evolu/nodejs"
import { mkdirSync, rmSync } from "node:fs"
import { join } from "node:path"
import { createHash } from "node:crypto"

/** Evolu's real Db/Shared workers, hosted in-process inside the storage thread. */
export function createNodeEvoluRuntime(directory: string) {
  installPolyfills()
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const output = E.createConsoleStoreOutput()
  const console = E.createConsole({ output })
  console.setLevel("silent")
  // Separate installations in one process must not share build locks or channels.
  const namespace = createHash("sha256").update(directory).digest("hex")
  const visibleLocks = (items: LockInfo[] = []) => items.filter(lock => lock.name?.startsWith(`${namespace}:`)).map(lock => ({ ...lock, name: lock.name!.slice(namespace.length + 1) }))
  const lockManager: LockManager = {
    request: <T>(name: string, optionsOrCallback: LockOptions | LockGrantedCallback<T>, maybeCallback?: LockGrantedCallback<T>): Promise<Awaited<T>> => {
      const [options, callback] = typeof optionsOrCallback === "function" ? [{}, optionsOrCallback] : [optionsOrCallback, maybeCallback!]
      return navigator.locks.request(`${namespace}:${name}`, options, lock => callback(lock && { name, mode: lock.mode }))
    },
    query: async () => {
      const locks = await navigator.locks.query()
      return { held: visibleLocks(locks.held), pending: visibleLocks(locks.pending) }
    }
  }
  const scopedBroadcast: E.CreateBroadcastChannel = <Input, Output = Input>(name: string) => createBroadcastChannel<Input, Output>(`${namespace}:${name}`)
  const common = {
    console, consoleStoreOutputEntry: output.entry,
    createMessagePort: E.createMessagePort,
    createMessageChannel: E.createMessageChannel,
    createBroadcastChannel: scopedBroadcast,
    lockManager
  }
  const sharedStacks: AsyncDisposableStack[] = []
  const run = E.createRun({ ...common,
    createWebSocket: E.createWebSocket,
    createSqliteDriver: (name: E.Name, options?: Parameters<typeof createNodeJsSqliteDriver>[1]) =>
      createNodeJsSqliteDriver(join(directory, name) as E.Name, options),
    deleteDatabaseFiles: (name: E.Name): E.Task<void> => async () => {
      for (const suffix of [".db", ".db-journal", ".db-wal", ".db-shm"]) rmSync(join(directory, `${name}${suffix}`), { force: true })
      return E.ok()
    }
  })
  const deps = LF.createEvoluDeps({ ...common,
    getDevicePersistence: () => Promise.resolve("Persisted" as const),
    reloadApp: () => { throw new Error("Evolu server requested a restart") },
    createDbWorker: () => E.createWorker<LF.DbWorkerInit>(self => { void run.ok(LF.startDbWorker(self)) }),
    createStoredWorker: () => E.createSharedWorker<LF.SharedWorkerInput, LF.SharedWorkerOutput>(self => {
      void run.ok(LF.initSharedWorker(self)).then(stack => { sharedStacks.push(stack) })
    })
  })
  const client = E.createRun(deps)
  return {
    deps, run: client,
    async dispose() {
      deps[Symbol.dispose]()
      for (const stack of sharedStacks) await stack[Symbol.asyncDispose]()
      await client[Symbol.asyncDispose]()
      await run[Symbol.asyncDispose]()
    }
  }
}
