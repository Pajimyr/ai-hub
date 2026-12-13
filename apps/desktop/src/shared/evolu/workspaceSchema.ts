import { id, Int, Json, NonEmptyTrimmedString100, nullOr, OwnerId, OwnerSecret, SqliteBoolean, String } from "@evolu/common"

import { WorkerId } from "./workerSchema.ts"

export const WorkspaceId = id("Workspace")
export type WorkspaceId = typeof WorkspaceId.Output
export const WorkspaceAccessId = id("WorkspaceAccess")
export const WorkspaceMemberId = id("WorkspaceMember")
export const WorkspaceInvitationId = id("WorkspaceInvitation")
export const WorkspacePipelineId = id("WorkspacePipeline")
export type WorkspacePipelineId = typeof WorkspacePipelineId.Output
export const WorkspaceWorkerId = id("WorkspaceWorker")
export type WorkspaceWorkerId = typeof WorkspaceWorkerId.Output
export const WorkspacePluginId = id("WorkspacePlugin")
export const WorkspaceWorkflowId = id("WorkspaceWorkflow")
export const WorkspaceWorkflowRevisionId = id("WorkspaceWorkflowRevision")

export const workspaceSchema = {
  workspace: {
    id: WorkspaceId,
    name: NonEmptyTrimmedString100,
    kind: NonEmptyTrimmedString100,
    transferTo: nullOr(String),
    mainWorkerId: nullOr(String),
    workflowDispatcherId: nullOr(String),
    mcps: Json,
    skills: Json,
    sources: Json,
    maxMode: NonEmptyTrimmedString100
  },
  // This row belongs to the personal AppOwner, never the SharedOwner.
  workspaceAccess: { id: WorkspaceAccessId, workspaceId: WorkspaceId, secret: OwnerSecret },
  workspaceMember: { id: WorkspaceMemberId, workspaceId: WorkspaceId, accountId: String, role: NonEmptyTrimmedString100 },
  workspaceInvitation: { id: WorkspaceInvitationId, workspaceId: WorkspaceId, accountId: String },
  workspacePipeline: {
    id: WorkspacePipelineId,
    workspaceId: WorkspaceId,
    name: NonEmptyTrimmedString100,
    enabled: SqliteBoolean,
    responsibleId: String,
    filterPath: String,
    filterValue: String,
    threadId: String,
    keyPath: String,
    steps: Json
  },
  workspacePlugin: {
    id: WorkspacePluginId, workspaceId: WorkspaceId, pluginId: String,
    name: NonEmptyTrimmedString100, source: String, revision: String, manifest: Json
  },
  workspaceWorkflow: {
    id: WorkspaceWorkflowId, workspaceId: WorkspaceId, workflowId: String,
    name: NonEmptyTrimmedString100, revision: Int, enabled: SqliteBoolean, definition: Json
  },
  // Definitions are append-only by workflow/revision; a run snapshots its own plugin pins.
  workspaceWorkflowRevision: {
    id: WorkspaceWorkflowRevisionId, workspaceId: WorkspaceId, workflowId: String,
    revision: Int, definition: Json
  },
  // Workspace members share connection details under the encrypted SharedOwner. Live queues stay personal.
  workspaceWorker: { id: WorkspaceWorkerId, workspaceId: WorkspaceId, workerId: WorkerId, workerOwnerId: OwnerId, userId: id("User"), name: NonEmptyTrimmedString100, roots: Json, connection: nullOr(Json) }
}
