import { id, Int, Json, nullOr, String } from "@evolu/common"
import { schema } from "./schema.ts"

// The same domain tables serve the UI and backend. sourceId preserves external IDs.
const source = { scope: nullOr(String), sourceId: nullOr(String), payload: nullOr(Json), ordinal: nullOr(Int) }
export const storageSchema = {
  ...schema,
  user: { ...schema.user, ...source },
  settings: { ...schema.settings, ...source },
  worker: { ...schema.worker, ...source },
  workspace: { ...schema.workspace, ...source },
  workspaceMember: { ...schema.workspaceMember, ...source },
  workspaceInvitation: { ...schema.workspaceInvitation, ...source },
  workspacePipeline: { ...schema.workspacePipeline, ...source },
  workspacePlugin: { ...schema.workspacePlugin, ...source },
  workspaceWorkflow: { ...schema.workspaceWorkflow, ...source },
  workspaceWorkflowRevision: { ...schema.workspaceWorkflowRevision, ...source },
  workspaceWorker: { ...schema.workspaceWorker, ...source },
  project: { id: id("Project"), ...source, name: String, path: String },
  thread: { id: id("Thread"), ...source, title: String, projectId: nullOr(String) },
  message: { id: id("Message"), ...source, threadId: String, position: Int, role: String, text: String },
  workRun: { id: id("WorkRun"), ...source, workspaceId: String, threadId: String, status: String, payloadRevision: nullOr(String), payloadChunks: nullOr(Int) },
  workRunChunk: { id: id("WorkRunChunk"), workRunId: String, revision: String, position: Int, data: String },
  pipelineRun: { id: id("PipelineRun"), ...source, workspaceId: String, threadId: String, status: String },
  workflowRun: { id: id("WorkflowRun"), ...source, workspaceId: String, workflowId: String, workerId: String, status: String },
  // Only process metadata (tokens, queue cursors, routing flags), never entire domain collections.
  runtimeState: { id: id("RuntimeState"), scope: String, name: String, payload: String },
  attachment: { id: id("StoredAttachment"), scope: String, threadId: String, sourceId: String, name: String, size: Int, chunks: Int },
  attachmentChunk: { id: id("AttachmentChunk"), attachmentId: String, position: Int, data: String }
}
