import { randomUUID } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { basename, extname, join } from "node:path"
import { tmpdir } from "node:os"
import { readAttachment, saveAttachment, deleteAttachments } from "./database.ts"
import type { Attachment } from "../shared/schema.ts"
import type { StoredFile } from "./harness/types.ts"

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

const IMAGE_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp"
}

export const mimeOf = (name: string): string => IMAGE_TYPES[extname(name).toLowerCase()] ?? "application/octet-stream"

/** Keeps the name readable but unable to leave its folder. */
export const safeName = (name: string): string => {
  const base = basename(name.replaceAll("\\", "/"))
    .replace(/[^\p{L}\p{N}._ -]/gu, "_")
    .replace(/^\.+/, "")
    .trim()
  const extension = extname(base).slice(0, 20)
  return base.slice(0, base.length - extname(base).length).slice(0, 80) + extension || "soubor"
}

// SDKs and download responses require paths. These are disposable copies, not storage.
const caches = new Map<string, string>()
process.once("exit", () => { for (const dir of caches.values()) rmSync(dir, { recursive: true, force: true }) })

export const attachmentFiles = (dataDir: string) => {
  const legacy = join(dataDir, "attachments")
  const ready = (async () => {
    if (!existsSync(legacy)) return
    for (const thread of readdirSync(legacy)) {
      if (!UUID.test(thread)) continue
      for (const id of readdirSync(join(legacy, thread))) {
        if (!UUID.test(id)) continue
        const dir = join(legacy, thread, id), name = readdirSync(dir)[0]
        if (name && !await readAttachment(dataDir, thread, id)) await saveAttachment(dataDir, thread, id, name, readFileSync(join(dir, name)))
      }
    }
    rmSync(legacy, { recursive: true })
  })()
  return {
    ready,
    save: async (threadId: string, name: string, bytes: Uint8Array): Promise<Attachment> => {
      await ready
      const id = randomUUID(), clean = safeName(name)
      await saveAttachment(dataDir, threadId, id, clean, bytes)
      return { id, name: clean, mime: mimeOf(clean), size: bytes.length }
    },
    find: async (threadId: string, id: string): Promise<StoredFile | undefined> => {
      await ready
      if (!UUID.test(threadId) || !UUID.test(id)) return undefined
      const row = await readAttachment(dataDir, threadId, id)
      if (!row) return undefined
      let cache = caches.get(dataDir)
      if (!cache) { cache = mkdtempSync(join(tmpdir(), "ai-hub-attachments-")); caches.set(dataDir, cache) }
      const dir = join(cache, threadId, id)
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      const path = join(dir, row.name)
      writeFileSync(path, row.bytes, { mode: 0o600 })
      return { id, name: row.name, mime: mimeOf(row.name), size: row.bytes.length, path }
    },
    removeThread: async (threadId: string): Promise<void> => {
      await ready
      if (!UUID.test(threadId)) return
      await deleteAttachments(dataDir, threadId)
      const cache = caches.get(dataDir)
      if (cache) rmSync(join(cache, threadId), { recursive: true, force: true })
    }
  }
}
