import { id, NonEmptyTrimmedString100, String } from "@evolu/common"

import { workerSchema } from "./workerSchema.ts"
import { workspaceSchema } from "./workspaceSchema.ts"

export const UserId = id("User")
export type UserId = typeof UserId.Output
export const SettingsId = id("Settings")
export type SettingsId = typeof SettingsId.Output

export const schema = {
  ...workspaceSchema,
  ...workerSchema,
  user: {
    id: UserId,
    firstName: NonEmptyTrimmedString100,
    lastName: NonEmptyTrimmedString100,
    nickname: NonEmptyTrimmedString100
  },
  settings: {
    id: SettingsId,
    theme: NonEmptyTrimmedString100,
    sendKey: NonEmptyTrimmedString100,
    systemPrompt: String
  }
}
