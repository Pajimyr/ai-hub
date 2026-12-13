import { existsSync, renameSync } from "node:fs"
import { join, resolve, sep } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { storageRequest } from "./client.ts"

/** The only hub access to legacy SQLite is a read-only, one-time import. */
export function importLegacyDatabase(root: string) {
  const file = join(root, "ai-hub.sqlite")
  if (!existsSync(file)) return
  const source = new DatabaseSync(file, { readOnly: true })
  try {
    const directoryFor = (scope: string) => {
      const directory = scope === "local" ? root : resolve(root, scope)
      if (directory !== root && !directory.startsWith(`${root}${sep}`)) throw new Error("Invalid legacy database scope")
      return directory
    }
    const documents = source.prepare("SELECT scope, name, value FROM documents").all() as { scope: string; name: string; value: string }[]
    // Import workspace identities before their per-workspace chat data.
    documents.sort((a,b) => Number(b.name === "workspaces.json") - Number(a.name === "workspaces.json"))
    for (const row of documents) {
      const directory = directoryFor(row.scope)
      if (storageRequest({ action: "read", directory, name: row.name }) === undefined)
        storageRequest({ action: "write", directory, name: row.name, value: row.value })
    }
    const hasAttachments = source.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='attachments'").get()
    if (hasAttachments) for (const row of source.prepare("SELECT scope, thread, id, name, bytes FROM attachments").iterate() as Iterable<{ scope: string; thread: string; id: string; name: string; bytes: Uint8Array }>) {
      const directory = directoryFor(row.scope)
      if (!storageRequest({ action: "readAttachment", directory, thread: row.thread, id: row.id }))
        storageRequest({ action: "saveAttachment", directory, thread: row.thread, id: row.id, name: row.name, bytes: row.bytes })
    }
  } finally { source.close() }
  renameSync(file, `${file}.pre-evolu`)
}
