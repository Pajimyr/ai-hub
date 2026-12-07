import { FiniteNumber, String as Text, nullOr, id } from "@evolu/common"
import { createQueryBuilder } from "@evolu/common/local-first"

export const ArtifactId = id("AiHubArtifact")
export const SnapshotId = id("AiHubSnapshot")
export const ThreadMetaId = id("AiHubThreadMeta")
export const ProjectMetaId = id("AiHubProjectMeta")
export const PreferenceId = id("AiHubPreference")
export const DraftId = id("AiHubDraft")

// Each signed object is split into small immutable chunks. A manifest is usable
// only after all referenced chunks arrived and their hashes were verified.
export const replicaSchema = {
  artifact: { id: ArtifactId, digest: Text, part: FiniteNumber, content: Text },
  snapshot: { id: SnapshotId, digest: Text, signature: Text, issued: FiniteNumber },
  threadMeta: { id: ThreadMetaId, threadKey: Text, title: nullOr(Text), organization: nullOr(Text), visited: nullOr(FiniteNumber) },
  projectMeta: { id: ProjectMetaId, projectKey: Text, name: nullOr(Text), organization: nullOr(Text) },
  preference: { id: PreferenceId, key: Text, value: Text },
  // Draft text is device-local. Files and automatic execution intents never sync.
  _draft: { id: DraftId, threadKey: Text, text: Text }
} as const
const query = createQueryBuilder(replicaSchema)
export const artifactsQuery = query(db => db.selectFrom("artifact").selectAll().where("isDeleted", "is not", 1))
export const snapshotsQuery = query(db => db.selectFrom("snapshot").selectAll().where("isDeleted", "is not", 1))
export const threadMetaQuery = query(db => db.selectFrom("threadMeta").selectAll().where("isDeleted", "is not", 1))
export const projectMetaQuery = query(db => db.selectFrom("projectMeta").selectAll().where("isDeleted", "is not", 1))
export const preferencesQuery = query(db => db.selectFrom("preference").selectAll().where("isDeleted", "is not", 1))
export const draftsQuery = query(db => db.selectFrom("_draft").selectAll().where("isDeleted", "is not", 1))

const oneOf = <T extends string>(value: unknown, values: readonly T[]): value is T => values.some(choice => choice === value)
/** Replicated personal preferences are untrusted, even on a paired device. */
export function parsePreference(key: string, raw: string): Partial<import("../../shared/schema.ts").Settings> {
  try {
    const value: unknown = JSON.parse(raw)
    switch (key) {
      case "theme": return oneOf(value, ["system", "dark", "light"] as const) ? { theme: value } : {}
      case "palette": return value === null ? { palette: undefined } : oneOf(value, ["A", "B", "C", "D", "E", "F"] as const) ? { palette: value } : {}
      case "sendKey": return oneOf(value, ["enter", "mod-enter"] as const) ? { sendKey: value } : {}
      case "defaultProvider": return oneOf(value, ["claude", "codex"] as const) ? { defaultProvider: value } : {}
      case "defaultModel": return typeof value === "string" && value.length > 0 && value.length <= 200 ? { defaultModel: value } : {}
      case "defaultEffort": return value === null ? { defaultEffort: undefined } : typeof value === "string" && value.length <= 80 ? { defaultEffort: value } : {}
      default: return {}
    }
  } catch { return {} }
}
