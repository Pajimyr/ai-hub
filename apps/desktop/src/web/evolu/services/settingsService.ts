import { deriveShardOwner, NonEmptyTrimmedString100, sqliteTrue, type AppOwner } from "@evolu/common"
import { query, type useEvolu } from "../app.ts"
import type { SettingsId } from "../schema.ts"

type Database = ReturnType<typeof useEvolu>
export interface UserSettings {
  theme: "system" | "dark" | "light"
  sendKey: "enter" | "mod-enter"
  systemPrompt: string
}

// Keep this path stable: it identifies the same settings shard on every device.
export const getSettingsShard = (owner: AppOwner) => deriveShardOwner(owner, ["settings", 1])

export const settingsQuery = (db: Database) => query(q => q.selectFrom("settings")
  .select(["id", "theme", "sendKey", "systemPrompt"])
  .where("ownerId", "=", getSettingsShard(db.appOwner).id)
  .where("isDeleted", "is not", sqliteTrue))

const settingsValues = (settings: UserSettings) => ({
  theme: NonEmptyTrimmedString100.orThrow(settings.theme),
  sendKey: NonEmptyTrimmedString100.orThrow(settings.sendKey),
  systemPrompt: settings.systemPrompt
})

export const createSettings = (db: Database, settings: UserSettings) =>
  db.insert("settings", settingsValues(settings), { owner: getSettingsShard(db.appOwner) })

export const updateSettings = (db: Database, id: SettingsId, settings: UserSettings) =>
  db.update("settings", { id, ...settingsValues(settings) }, { owner: getSettingsShard(db.appOwner) })
