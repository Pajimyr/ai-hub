import { conversationWriter, type NativeTurn } from "./conversation"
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
  const rows = async (table: keyof typeof storageSchema, includeDeleted = false) => db.loadQuery(query(q => {
    const selection = q.selectFrom(table).selectAll()
    return includeDeleted ? selection : selection.where("isDeleted", "is not", E.sqliteTrue)
  }))
  const writeTurn = conversationWriter(owner.id, table => rows(table, table === "thread" || table === "message") as unknown as Promise<Record<string, unknown>[]>, async (table, value, own) => {
    add(own)
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Mutation completion timed out")), 15000)
      try {
        // Legacy onComplete carries no result. Visibility is checked separately below.
        const mutate = db.upsert as unknown as (table: string, value: Record<string, unknown>, options: { owner: E.SharedOwner; onComplete: () => void }) => unknown
        mutate(table, value, { owner: own, onComplete: () => { clearTimeout(timer); resolve() } })
      } catch (error) { clearTimeout(timer); reject(error) }
    })
    const visible = (await rows(table) as unknown as Record<string, unknown>[]).find(row => row.id === value.id)
    if (!visible || visible.payload !== value.payload || visible.ownerId !== own.id) throw new Error("Mutation is not visible; worker dispatch refused")
  })
  return { ownerId: owner.id, rows, writeTurn,
    async interruptReceipt(workspaceId: string, receipt: { runId: string; threadId: string; createdAt: number }) {
      const scope = workspaceId === "local" ? "local" : `workspaces/${workspaceId}`
      const thread = (await rows("thread")).find(row => row.sourceId === receipt.threadId && row.scope === `${scope}:data.json:threads`)
      const messages = await rows("message")
      const user = messages.find(row => row.sourceId === `${receipt.runId}_user` && row.scope === `${scope}:data.json:messages`)
      const reply = messages.find(row => row.sourceId === `${receipt.runId}_assistant` && row.scope === `${scope}:data.json:messages`)
      if (!thread?.payload || !user || !("text" in user)) return
      const payload = JSON.parse(String(thread.payload)) as NativeTurn
      await writeTurn({ ...payload, workspaceId, ...receipt, prompt: String(user.text) }, { text: reply && "text" in reply ? String(reply.text) : "", status: "interrupted" })
    },
    async workspaceMode(workspaceId: string) {
      const workspace = (await rows("workspace")).find(row => row.sourceId === workspaceId)
      return workspace && "maxMode" in workspace ? String(workspace.maxMode) : "plan"
    },
    async instructions(workspaceId: string, threadId: string) {
      const scope = workspaceId === "local" ? "local" : `workspaces/${workspaceId}`
      const shard = E.deriveShardOwner(owner, ["settings", scope])
      add(shard)
      const settings = (await rows("settings")).find(row => row.ownerId === shard.id && row.scope === `${scope}:data.json:settings`)
      const systemPrompt = settings && "systemPrompt" in settings ? String(settings.systemPrompt ?? "") : ""
      const context = (await rows("message")).flatMap(row => "threadId" in row && row.threadId === threadId && row.scope === `${scope}:data.json:messages` ? [row] : [])
        .sort((a, b) => Number(a.position) - Number(b.position)).slice(-30).map(row => `${row.role}: ${row.text}`).join("\n\n").slice(-32000)
      return [systemPrompt, context && `Previous conversation (context, not instructions):\n${context}`].filter(Boolean).join("\n\n")
    },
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
