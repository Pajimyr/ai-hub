import { createHash } from "node:crypto"
import { createConnection, type Connection, type RowDataPacket } from "mysql2/promise"

export interface MysqlStore {
  connection: Connection
  namespace: string
  documents: Map<string, string>
  pending: Promise<void>
}
export const documentKey = (scope: string, name: string) => JSON.stringify([scope, name])

export const openMysql = async (url: string, namespace: string): Promise<MysqlStore> => {
  const connection = await createConnection(url)
  let store: MysqlStore | undefined
  connection.on("error", error => {
    if (store) enqueueMysql(store, async () => { throw error })
  })
  try {
    // One writer per installation, matching the in-memory scheduler's ownership.
    const lock = `ai-hub:${createHash("sha256").update(`${new URL(url).pathname}:${namespace}`).digest("hex").slice(0, 48)}`
    const [rows] = await connection.execute<RowDataPacket[]>("SELECT GET_LOCK(?, 0) AS acquired", [lock])
    if (Number(rows[0]?.acquired) !== 1) throw new Error("MySQL namespace už používá jiný proces AI Hubu")
    await connection.query(`CREATE TABLE IF NOT EXISTS ai_hub_documents (
      namespace VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      scope VARCHAR(255) COLLATE utf8mb4_bin NOT NULL,
      name VARCHAR(128) COLLATE utf8mb4_bin NOT NULL,
      value LONGTEXT NOT NULL,
      PRIMARY KEY(namespace, scope, name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`)
    await connection.query(`CREATE TABLE IF NOT EXISTS ai_hub_attachments (
      namespace VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      scope VARCHAR(255) COLLATE utf8mb4_bin NOT NULL,
      thread VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      id VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      name VARCHAR(255) NOT NULL,
      bytes LONGBLOB NOT NULL,
      PRIMARY KEY(namespace, scope, thread, id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`)
    const [documents] = await connection.execute<RowDataPacket[]>("SELECT scope, name, value FROM ai_hub_documents WHERE namespace=?", [namespace])
    store = { connection, namespace, documents: new Map(documents.map(row => [documentKey(row.scope, row.name), row.value])), pending: Promise.resolve() }
    return store
  } catch (error) { await connection.end(); throw error }
}

/** A failed write poisons the queue. No later acknowledgement can report success. */
export const enqueueMysql = (store: MysqlStore, action: () => Promise<void>) => {
  store.pending = store.pending.then(action)
  void store.pending.catch(() => {})
}
export const flushMysql = async (store: MysqlStore) => {
  let pending: Promise<void>
  do { pending = store.pending; await pending } while (pending !== store.pending)
}
