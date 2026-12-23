import { existsSync, readFileSync, renameSync } from "node:fs"
import { join } from "node:path"
import { storagePost, storageRequest, storageSettled } from "./evolu/client.ts"
import { storageLocation } from "./evolu/location.ts"
import { importLegacyDatabase } from "./evolu/import-legacy.ts"

/** All hub data goes through Evolu. Standalone execution workers use WorkerDisk. */
export const databaseLocation = (directory: string) => {
  const location = storageLocation(directory)
  return { file: join(location.directory, "identity"), scope: location.scope }
}
export const databaseConfig = (_role: "server" | "worker", env: Record<string, string | undefined> = process.env) => {
  const mode = env.AI_HUB_INSTALLATION ?? (env.AI_HUB_PUBLIC_ORIGIN || (env.AI_HUB_HOST && !["127.0.0.1", "localhost", "::1"].includes(env.AI_HUB_HOST)) ? "self-hosted" : "local")
  if (mode !== "local" && mode !== "self-hosted") throw new Error("AI_HUB_INSTALLATION musí být local nebo self-hosted")
  return { mode }
}
const initialized = new Set<string>()
const ready = (directory: string) => {
  const { root } = storageLocation(directory)
  if (initialized.has(root)) return
  storageRequest({ action: "initialize", directory })
  importLegacyDatabase(root)
  initialized.add(root)
}
export const initializeDatabase = async (directory: string, _role: "server" | "worker" = "server") => { ready(directory) }
/**
 * Waits until every write so far (also background ones) is stored. It blocks like before background
 * writes existed: callers rely on nothing else running between their save and what follows.
 */
export const flushDatabase = async (directory: string) => {
  ready(directory)
  storagePost({ action: "flush", directory })
  await storageSettled()
}
export const closeDatabase = async (directory: string) => {
  storageRequest({ action: "close", directory })
  initialized.delete(storageLocation(directory).root)
}
export const readDocument = (directory: string, name: string): string | undefined => {
  ready(directory)
  return storageRequest({ action: "read", directory, name }) as string | undefined
}
/** `background` does not wait for the write; its errors come from the next `flushDatabase`. */
export const writeDocument = (directory: string, name: string, value: string, options?: { background?: boolean }): void => {
  ready(directory)
  if (options?.background) storagePost({ action: "write", directory, name, value })
  else storageRequest({ action: "write", directory, name, value })
}
export const saveAttachment = async (directory: string, thread: string, id: string, name: string, bytes: Uint8Array) => {
  ready(directory)
  storageRequest({ action: "saveAttachment", directory, thread, id, name, bytes })
}
export const readAttachment = async (directory: string, thread: string, id: string) => {
  ready(directory)
  return storageRequest({ action: "readAttachment", directory, thread, id }) as { name: string; bytes: Uint8Array } | undefined
}
export const deleteAttachments = async (directory: string, thread: string) => {
  ready(directory)
  storageRequest({ action: "deleteAttachments", directory, thread })
}

/** Keep a backup until the user chooses to remove the source after migration. */
export const migrateDocument = (directory: string, name: string, validate: (text: string) => string = text => { JSON.parse(text); return text }) => {
  const legacy = join(directory, name)
  const saved = readDocument(directory, name)
  if (saved !== undefined) return saved
  if (!existsSync(legacy)) return undefined
  const value = validate(readFileSync(legacy, "utf8"))
  writeDocument(directory, name, value)
  if (readDocument(directory, name) === undefined) throw new Error(`Evolu import failed: ${name}`)
  renameSync(legacy, `${legacy}.pre-evolu`)
  return value
}
