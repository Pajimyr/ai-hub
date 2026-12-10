import { isDeepStrictEqual } from "node:util"
import { createConnection } from "mysql2/promise"
import type { RowDataPacket } from "mysql2/promise"
import { homedir } from "node:os"
import { join, resolve, sep } from "node:path"
import { initializeDatabase, readDocument, writeDocument, readAttachment, saveAttachment, closeDatabase } from "../src/server/database.ts"

// Explicit migration utility only. mysql2 is a development dependency, never a hub backend.
const url = process.env.AI_HUB_MYSQL_URL
if (!url) throw new Error("Nastavte AI_HUB_MYSQL_URL pro jednorázový import")
const root = resolve(process.env.AI_HUB_DATA ?? join(homedir(), ".local", "share", "ai-hub"))
const namespace = process.env.AI_HUB_DATABASE_NAMESPACE ?? "server"
const connection = await createConnection(url)
try {
  await initializeDatabase(root)
  const directoryFor = (scope: string) => {
    const directory = scope === "local" ? root : resolve(root, scope)
    if (directory !== root && !directory.startsWith(`${root}${sep}`)) throw new Error("Neplatný scope původní databáze")
    return directory
  }
  const [documents] = await connection.execute<RowDataPacket[]>("SELECT scope,name,value FROM ai_hub_documents WHERE namespace=? ORDER BY name='workspaces.json' DESC", [namespace])
  for (const row of documents) {
    const directory = directoryFor(row.scope)
    const saved = readDocument(directory, row.name)
    if (saved !== undefined && saved !== row.value) {
      // JSON formatting can differ after normalization; actual values must match.
      if (row.name === "token" || !isDeepStrictEqual(JSON.parse(saved), JSON.parse(row.value)))
        throw new Error(`Cíl již obsahuje odlišný záznam: ${row.scope}/${row.name}`)
    }
    if (saved === undefined) writeDocument(directory, row.name, row.value)
  }
  const [attachments] = await connection.execute<RowDataPacket[]>("SELECT scope,thread,id,name,bytes FROM ai_hub_attachments WHERE namespace=?", [namespace])
  for (const row of attachments) {
    const directory = directoryFor(row.scope), old = await readAttachment(directory, row.thread, row.id)
    if (old && (old.name !== row.name || !Buffer.from(old.bytes).equals(row.bytes))) throw new Error("Odlišná příloha v cíli importu")
    if (!old) await saveAttachment(directory, row.thread, row.id, row.name, row.bytes)
  }
  console.log(`Importováno ${documents.length} záznamů a ${attachments.length} příloh do Evolu. Původní MySQL zůstala zachována. Odstraňte AI_HUB_MYSQL_URL z prostředí serveru.`)
} finally { await closeDatabase(root); await connection.end() }
