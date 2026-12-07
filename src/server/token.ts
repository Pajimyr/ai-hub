import { randomBytes } from "node:crypto"
import { migrateDocument, writeDocument } from "./database.ts"

/** Preserve existing logins while moving the token into SQLite. */
export const readToken = (dataDir: string): string => {
  const saved = migrateDocument(dataDir, "token", text => text.trim())
  if (saved !== undefined) return saved
  const token = randomBytes(24).toString("hex")
  writeDocument(dataDir, "token", token)
  return token
}
