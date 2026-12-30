import * as E from "@evolu/common-mobile"
import { openDatabaseSync } from "expo-sqlite"

// Stock Expo SQLite has no SQLCipher. Secrets must never reach an on-disk database.
export const createMemorySqliteDriver: E.CreateSqliteDriver = (_name, options) => () => {
  if (options?.mode !== "memory") throw new Error("Only in-memory SQLite is supported in Expo Go")
  const db = openDatabaseSync(":memory:", { useNewConnection: true })
  db.execSync("PRAGMA temp_store = MEMORY")
  let closed = false
  const close = () => { if (!closed) { closed = true; db.closeSync() } }
  return E.ok({
    exec: query => {
      const statement = db.prepareSync(query.sql)
      try {
        const result = statement.executeSync([...query.parameters])
        try { return { rows: result.getAllSync() as E.SqliteRow[], changes: result.changes } }
        finally { result.resetSync() }
      } finally { statement.finalizeSync() }
    },
    iterate: (query, onRow) => {
      const statement = db.prepareSync(query.sql)
      try {
        const result = statement.executeSync([...query.parameters])
        try { for (const row of result) { if (!onRow(row as E.SqliteRow)) break } }
        finally { result.resetSync() }
      } finally { statement.finalizeSync() }
    },
    export: () => new Uint8Array(db.serializeSync()),
    deleteDatabase: close,
    [Symbol.dispose]: close
  })
}
