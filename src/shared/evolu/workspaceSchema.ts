import { id, Json, NonEmptyTrimmedString100, nullOr, OwnerId, OwnerSecret, SqliteBoolean, String } from "@evolu/common"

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

export const workspaceSchema = {
  workspace: {
    id: WorkspaceId,
    name: NonEmptyTrimmedString100,
    kind: NonEmptyTrimmedString100,
    transferTo: nullOr(String),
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
  // Assignment metadata only; worker credentials and live status stay on the backend.
  workspaceWorker: { id: WorkspaceWorkerId, workspaceId: WorkspaceId, workerId: WorkerId, workerOwnerId: OwnerId, userId: id("User"), name: NonEmptyTrimmedString100, roots: Json }
}
