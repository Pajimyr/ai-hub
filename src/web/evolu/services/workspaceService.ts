import {
  createOwnerSecret, createRandomBytes, createSharedOwner, Json, NonEmptyTrimmedString100,
  sqliteFalse, sqliteTrue, SqliteBoolean, type OwnerSecret, type SharedOwner
} from "@evolu/common"
import type { Pipeline, ResourceConfig, Role, Workspace } from "../../../shared/workspaces.ts"
import { query, type useEvolu } from "../app.ts"
import type { WorkspaceId, WorkspacePipelineId } from "../workspaceSchema.ts"

type Database = ReturnType<typeof useEvolu>
export type WorkspacePipeline = Omit<Pipeline, "id" | "secret">
const text = (value: string) => NonEmptyTrimmedString100.orThrow(value.trim())
const json = (value: unknown) => Json.orThrow(JSON.stringify(value))
const active = sqliteTrue

export function workspaceQuery(owner: SharedOwner) {
  return query(q => q.selectFrom("workspace")
    .select(["id", "name", "kind", "transferTo", "mcps", "skills", "sources", "maxMode"])
    .where("ownerId", "=", owner.id).where("isDeleted", "is not", active))
}

export const workspaceAccessQuery = (db: Database) => query(q => q.selectFrom("workspaceAccess")
  .select(["id", "workspaceId", "secret"])
  .where("ownerId", "=", db.appOwner.id).where("isDeleted", "is not", active))

export async function getWorkspaceOwner(db: Database, workspaceId: WorkspaceId): Promise<SharedOwner | null> {
  const rows = await db.loadQuery(workspaceAccessQuery(db))
  const access = rows.find(row => row.workspaceId === workspaceId)
  return access?.secret ? createSharedOwner(access.secret) : null
}

export function createWorkspace(db: Database, input: Pick<Workspace, "name" | "kind"> & { resources?: ResourceConfig }) {
  const resources = input.resources ?? { mcps: [], skills: [], sources: [], maxMode: "full" }
  const values = {
    name: text(input.name), kind: text(input.kind), transferTo: null,
    mcps: json(resources.mcps), skills: json(resources.skills), sources: json(resources.sources), maxMode: text(resources.maxMode)
  }
  // A random shared identity per workspace; it is not derived from one member.
  const secret = createOwnerSecret({ randomBytes: createRandomBytes() })
  const owner = createSharedOwner(secret)
  const { id } = db.insert("workspace", values, { owner })
  db.insert("workspaceAccess", { workspaceId: id, secret }, { owner: db.appOwner })
  db.insert("workspaceMember", { workspaceId: id, accountId: db.appOwner.id, role: text("owner") }, { owner })
  return { id, owner }
}

export function updateWorkspaceResources(db: Database, owner: SharedOwner, id: WorkspaceId, resources: ResourceConfig) {
  db.update("workspace", { id, mcps: json(resources.mcps), skills: json(resources.skills), sources: json(resources.sources), maxMode: text(resources.maxMode) }, { owner })
}

// Membership and invitations are metadata, not Evolu access grants.
export const addWorkspaceMember = (db: Database, owner: SharedOwner, workspaceId: WorkspaceId, accountId: string, role: Role) =>
  db.insert("workspaceMember", { workspaceId, accountId, role: text(role) }, { owner })
export const inviteWorkspaceMember = (db: Database, owner: SharedOwner, workspaceId: WorkspaceId, accountId: string) =>
  db.insert("workspaceInvitation", { workspaceId, accountId }, { owner })
export const transferWorkspace = (db: Database, owner: SharedOwner, id: WorkspaceId, accountId: string | null) =>
  db.update("workspace", { id, transferTo: accountId }, { owner })

const pipelineValues = (input: WorkspacePipeline) => ({
  name: text(input.name), enabled: SqliteBoolean.orThrow(input.enabled ? sqliteTrue : sqliteFalse),
  responsibleId: input.responsibleId, filterPath: input.filterPath, filterValue: input.filterValue,
  threadId: input.threadId, keyPath: input.keyPath, steps: json(input.steps)
})
export const createWorkspacePipeline = (db: Database, owner: SharedOwner, workspaceId: WorkspaceId, input: WorkspacePipeline) =>
  db.insert("workspacePipeline", { workspaceId, ...pipelineValues(input) }, { owner })
export const updateWorkspacePipeline = (db: Database, owner: SharedOwner, id: WorkspacePipelineId, input: WorkspacePipeline) =>
  db.update("workspacePipeline", { id, ...pipelineValues(input) }, { owner })

export const workspaceMembersQuery = (owner: SharedOwner) => query(q => q.selectFrom("workspaceMember")
  .select(["id", "workspaceId", "accountId", "role"]).where("ownerId", "=", owner.id).where("isDeleted", "is not", active))
export const workspaceInvitationsQuery = (owner: SharedOwner) => query(q => q.selectFrom("workspaceInvitation")
  .select(["id", "workspaceId", "accountId"]).where("ownerId", "=", owner.id).where("isDeleted", "is not", active))
export const workspacePipelinesQuery = (owner: SharedOwner) => query(q => q.selectFrom("workspacePipeline")
  .select(["id", "workspaceId", "name", "enabled", "responsibleId", "filterPath", "filterValue", "threadId", "keyPath", "steps"])
  .where("ownerId", "=", owner.id).where("isDeleted", "is not", active))
export const workspaceWorkersQuery = (owner: SharedOwner) => query(q => q.selectFrom("workspaceWorker")
  .select(["id", "workspaceId", "workerId", "workerOwnerId", "userId", "name", "roots", "connection"]).where("ownerId", "=", owner.id).where("isDeleted", "is not", active))

/** Remember an explicitly received workspace key under this user's personal identity. */
export async function acceptWorkspaceAccess(db: Database, workspaceId: WorkspaceId, secret: OwnerSecret) {
  const owner = createSharedOwner(secret)
  const existing = (await db.loadQuery(workspaceAccessQuery(db))).find(row => row.workspaceId === workspaceId)
  if (existing) db.update("workspaceAccess", { id: existing.id, secret }, { owner: db.appOwner })
  else db.insert("workspaceAccess", { workspaceId, secret }, { owner: db.appOwner })
  return owner
}
