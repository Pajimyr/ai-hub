import { createHash } from "node:crypto"
import { documentKey, enqueueMysql, flushMysql, openMysql, type MysqlStore } from "./mysql.ts"
import type { RowDataPacket } from "mysql2/promise"
import { chmodSync, existsSync, mkdirSync, readFileSync, unlinkSync } from "node:fs"
import { basename, dirname, join, relative, resolve } from "node:path"
import { DatabaseSync } from "node:sqlite"

/** Workspace stores share the server database; standalone workers have their own. */
export const databaseLocation = (directory: string) => {
  directory = resolve(directory)
  const root = basename(dirname(directory)) === "workspaces" ? dirname(dirname(directory)) : directory
  return { file: join(root, "ai-hub.sqlite"), scope: relative(root, directory) || "local" }
}

const stores = new Map<string, MysqlStore>()
const keyOf = (directory: string) => databaseLocation(directory).file
const mysqlFor = (directory: string) => stores.get(keyOf(directory))

export const databaseConfig = (role: "server" | "worker", env: Record<string, string | undefined> = process.env) => {
  const mode = env.AI_HUB_INSTALLATION ?? (role === "worker" || env.AI_HUB_MYSQL_URL || env.AI_HUB_PUBLIC_ORIGIN || (env.AI_HUB_HOST && !["127.0.0.1", "localhost", "::1"].includes(env.AI_HUB_HOST)) ? "self-hosted" : "local")
  if (mode !== "local" && mode !== "self-hosted") throw new Error("AI_HUB_INSTALLATION musí být local nebo self-hosted")
  if (mode === "local") return { mode } as const
  if (!env.AI_HUB_MYSQL_URL) throw new Error("Self-hosted instalace vyžaduje AI_HUB_MYSQL_URL; SQLite se nepoužije")
  const url = new URL(env.AI_HUB_MYSQL_URL)
  if (url.protocol !== "mysql:" || !url.hostname || !url.pathname.slice(1)) throw new Error("AI_HUB_MYSQL_URL musí být mysql://…/databaze")
  const namespace = env.AI_HUB_DATABASE_NAMESPACE ?? (role === "server" ? "server" : `worker-${createHash("sha256").update(env.AI_HUB_WORKER_TOKEN ?? "").digest("hex").slice(0, 32)}`)
  if (!/^[a-zA-Z0-9._-]{1,128}$/.test(namespace)) throw new Error("Neplatný AI_HUB_DATABASE_NAMESPACE")
  return { mode, url: env.AI_HUB_MYSQL_URL, namespace } as const
}

/** Initialize before reading state. MySQL never uses SQLite as a live fallback. */
export const initializeDatabase = async (directory: string, role: "server" | "worker" = "server") => {
  if (mysqlFor(directory)) return
  const config = databaseConfig(role)
  if (config.mode === "local") return
  const store = await openMysql(config.url, config.namespace)
  try {
    const file = databaseLocation(directory).file
    // Import the previous installation atomically, retaining its source on failure.
    if (existsSync(/* turbopackIgnore: true */ file)) {
      const sqlite = new DatabaseSync(file, { readOnly: true })
      try {
        const documents = sqlite.prepare("SELECT scope, name, value FROM documents").all() as { scope: string; name: string; value: string }[]
        const attachments = sqlite.prepare("SELECT scope, thread, id, name, bytes FROM attachments").iterate() as Iterable<{ scope: string; thread: string; id: string; name: string; bytes: Uint8Array }>
        await store.connection.beginTransaction()
        try {
          for (const row of documents) {
            const old = store.documents.get(documentKey(row.scope, row.name))
            if (old !== undefined && old !== row.value) throw new Error("MySQL již obsahuje odlišná data; použijte prázdný namespace pro import SQLite")
            await store.connection.execute("INSERT IGNORE INTO ai_hub_documents VALUES (?,?,?,?)", [store.namespace, row.scope, row.name, row.value])
          }
          for (const row of attachments) {
            const [existing] = await store.connection.execute<RowDataPacket[]>("SELECT name, bytes FROM ai_hub_attachments WHERE namespace=? AND scope=? AND thread=? AND id=?", [store.namespace, row.scope, row.thread, row.id])
            if (existing[0] && (existing[0].name !== row.name || !Buffer.from(existing[0].bytes).equals(Buffer.from(row.bytes)))) throw new Error("MySQL obsahuje odlišnou přílohu; import nebyl proveden")
            await store.connection.execute("INSERT IGNORE INTO ai_hub_attachments VALUES (?,?,?,?,?,?)", [store.namespace, row.scope, row.thread, row.id, row.name, Buffer.from(row.bytes)])
          }
          await store.connection.commit()
          for (const row of documents) store.documents.set(documentKey(row.scope, row.name), row.value)
        } catch (error) { await store.connection.rollback(); throw error }
      } finally { sqlite.close() }
      unlinkSync(file)
    }
    stores.set(keyOf(directory), store)
  } catch (error) { await store.connection.end(); throw error }
}

export const flushDatabase = async (directory: string) => {
  const store = mysqlFor(directory)
  if (store) await flushMysql(store)
}
export const closeDatabase = async (directory: string) => {
  const store = mysqlFor(directory)
  if (!store) return
  try { await flushMysql(store) } finally { stores.delete(keyOf(directory)); await store.connection.end() }
}

export const withDatabase = <A>(directory: string, action: (db: DatabaseSync, scope: string) => A): A => {
  if (mysqlFor(directory) || databaseConfig("server").mode === "self-hosted") throw new Error("SQLite není dostupné v self-hosted instalaci; nejdřív inicializujte MySQL")
  const { file, scope } = databaseLocation(directory)
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(file)
  try {
    chmodSync(file, 0o600)
    db.exec(`PRAGMA busy_timeout=10000; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS documents (scope TEXT NOT NULL, name TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(scope,name));
      CREATE TABLE IF NOT EXISTS attachments (scope TEXT NOT NULL, thread TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, bytes BLOB NOT NULL, PRIMARY KEY(scope,thread,id));`)
    return action(db, scope)
  } finally { db.close() }
}

export const readDocument = (directory: string, name: string): string | undefined => {
  const store = mysqlFor(directory), { scope } = databaseLocation(directory)
  if (store) return store.documents.get(documentKey(scope, name))
  return withDatabase(directory, (db, own) => (db.prepare("SELECT value FROM documents WHERE scope=? AND name=?").get(own, name) as { value: string } | undefined)?.value)
}

export const writeDocument = (directory: string, name: string, value: string): void => {
  const store = mysqlFor(directory), { scope } = databaseLocation(directory)
  if (store) {
    store.documents.set(documentKey(scope, name), value)
    enqueueMysql(store, async () => { await store.connection.execute("INSERT INTO ai_hub_documents VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE value=VALUES(value)", [store.namespace, scope, name, value]) })
  } else withDatabase(directory, (db, own) => { db.prepare("INSERT INTO documents VALUES (?,?,?) ON CONFLICT(scope,name) DO UPDATE SET value=excluded.value").run(own, name, value) })
}

export const saveAttachment = async (directory: string, thread: string, id: string, name: string, bytes: Uint8Array) => {
  const store = mysqlFor(directory), { scope } = databaseLocation(directory)
  if (store) {
    enqueueMysql(store, async () => { await store.connection.execute("INSERT INTO ai_hub_attachments VALUES (?,?,?,?,?,?)", [store.namespace, scope, thread, id, name, Buffer.from(bytes)]) })
    await flushMysql(store)
  } else withDatabase(directory, (db, own) => { db.prepare("INSERT INTO attachments VALUES (?,?,?,?,?)").run(own, thread, id, name, bytes) })
}
export const readAttachment = async (directory: string, thread: string, id: string) => {
  const store = mysqlFor(directory), { scope } = databaseLocation(directory)
  if (store) {
    await flushMysql(store)
    const [rows] = await store.connection.execute<RowDataPacket[]>("SELECT name, bytes FROM ai_hub_attachments WHERE namespace=? AND scope=? AND thread=? AND id=?", [store.namespace, scope, thread, id])
    return rows[0] as { name: string; bytes: Uint8Array } | undefined
  }
  return withDatabase(directory, (db, own) => db.prepare("SELECT name, bytes FROM attachments WHERE scope=? AND thread=? AND id=?").get(own, thread, id)) as { name: string; bytes: Uint8Array } | undefined
}
export const deleteAttachments = async (directory: string, thread: string) => {
  const store = mysqlFor(directory), { scope } = databaseLocation(directory)
  if (store) {
    enqueueMysql(store, async () => { await store.connection.execute("DELETE FROM ai_hub_attachments WHERE namespace=? AND scope=? AND thread=?", [store.namespace, scope, thread]) })
    await flushMysql(store)
  } else withDatabase(directory, (db, own) => { db.prepare("DELETE FROM attachments WHERE scope=? AND thread=?").run(own, thread) })
}

/** Commit before removing the legacy source. A failed parse or write preserves it. */
export const migrateDocument = (directory: string, name: string, validate: (text: string) => string = text => { JSON.parse(text); return text }) => {
  const legacy = join(directory, name)
  const saved = readDocument(directory, name)
  if (saved !== undefined) {
    if (existsSync(legacy)) removeLegacy(directory, legacy)
    return saved
  }
  if (!existsSync(legacy)) return undefined
  const value = validate(readFileSync(legacy, "utf8"))
  writeDocument(directory, name, value)
  removeLegacy(directory, legacy)
  return value
}

const removeLegacy = (directory: string, file: string) => {
  const store = mysqlFor(directory)
  if (store) enqueueMysql(store, async () => { if (existsSync(file)) unlinkSync(file) })
  else unlinkSync(file)
}
