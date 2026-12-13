import * as E from "@evolu/common-mobile"
import * as LF from "@evolu/common-mobile/local-first"
import { storageSchema } from "../../desktop/src/shared/evolu/storageSchema"

/** Pre-core Evolu with an explicitly ephemeral SQLite driver. Never opens a disk DB. */
export async function openMobileReplica(mnemonic: string, urls: readonly string[], createSqliteDriver: E.CreateSqliteDriver, lockManager: LockManager) {
  const owner = E.createAppOwner(E.mnemonicToOwnerSecret(E.Mnemonic.orThrow(mnemonic)))
  const output = E.createConsoleStoreOutput(), logger = E.createConsole({ output })
  logger.setLevel("silent")
  const common = { console: logger, consoleStoreOutputEntry: output.entry,
    createMessagePort: E.createMessagePort, createMessageChannel: E.createMessageChannel,
    createBroadcastChannel: E.createBroadcastChannel, lockManager }
  const workerRun = E.createRun({ ...common, createWebSocket: E.createWebSocket,
    getDevicePersistence: () => Promise.resolve("NotPersisted" as const),
    createSqliteDriver: ((name, options) => {
      if (options?.mode !== "memory") throw new Error("Mobile replica refuses persistent unencrypted SQLite")
      return createSqliteDriver(name, options)
    }) as E.CreateSqliteDriver })
  const stacks: AsyncDisposableStack[] = []
  const deps = LF.createEvoluDeps({ ...common,
    reloadApp: () => { throw new Error("Restart the mobile replica") },
    createDbWorker: () => E.createWorker<LF.DbWorkerInit>(self => { void workerRun.ok(LF.startDbWorker(self)) }),
    sharedWorker: E.createSharedWorker<LF.SharedWorkerInput, LF.SharedWorkerOutput>(self => {
      void workerRun.ok(LF.initSharedWorker(self)).then(stack => { stacks.push(stack) })
    })
  })
  const run = E.createRun(deps)
  const db = await run.ok(E.createEvolu(storageSchema, {
    appName: E.AppName.orThrow("ai-hub-storage"), appOwner: owner, memoryOnly: true, transports: []
  }))
  const releases: (() => void)[] = [], owners = new Set<string>()
  const add = (value: E.Owner) => {
    if (owners.has(value.id)) return
    const [first, ...rest] = urls.map(url => E.createOwnerWebSocketTransport({ url: url, ownerId: value.id }))
    if (first) releases.push(db.useOwner(value, [first, ...rest]))
    owners.add(value.id)
  }
  add(owner)
  const query = E.createQueryBuilder(storageSchema)
  const rows = async (table: keyof typeof storageSchema) => db.loadQuery(query(q => q.selectFrom(table).selectAll().where("isDeleted", "is not", E.sqliteTrue)))
  return { ownerId: owner.id, rows,
    async refreshOwners() {
      for (const row of await rows("workspaceAccess")) {
        if ("secret" in row && row.secret) add(E.createSharedOwner(row.secret))
      }
      // Same derived settings shard as desktop. Reading it never moves credentials.
      for (const row of await rows("runtimeState")) {
        if ("name" in row && row.name === "data.json" && row.scope) add(E.deriveShardOwner(owner, ["settings", row.scope]))
      }
    },
    error: () => deps.evoluError.get(),
    async close() {
      for (const release of releases) release()
      await db[Symbol.asyncDispose]()
      deps[Symbol.dispose]()
      for (const stack of stacks) await stack[Symbol.asyncDispose]()
      await run[Symbol.asyncDispose]()
      await workerRun[Symbol.asyncDispose]()
    }
  }
}
export type MobileReplica = Awaited<ReturnType<typeof openMobileReplica>>
