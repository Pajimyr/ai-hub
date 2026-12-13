import { Schema } from "effect"
import { PermissionMode, HarnessId, type HarnessRuntimeInfo } from "./schema.ts"

export const Role = Schema.Literals(["owner", "admin", "member"])
export type Role = typeof Role.Type
export const Mcp = Schema.Struct({ name: Schema.String, url: Schema.String })
export const Skill = Schema.Struct({
  name: Schema.String,
  content: Schema.String,
  files: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  executables: Schema.optionalKey(Schema.Array(Schema.String)),
  source: Schema.String,
  revision: Schema.String
})
export const ResourceConfig = Schema.Struct({
  mcps: Schema.Array(Mcp),
  skills: Schema.Array(Skill),
  sources: Schema.Array(Schema.String),
  maxMode: PermissionMode
})
export type ResourceConfig = typeof ResourceConfig.Type
export const CreateWorkspace = Schema.Struct({
  name: Schema.String,
  kind: Schema.Literals(["local", "server"])
})
export const Step = Schema.Struct({
  kind: Schema.Literals(["agent", "http", "approval"]),
  value: Schema.String,
  provider: Schema.optionalKey(HarnessId),
  model: Schema.optionalKey(Schema.String),
  mode: Schema.optionalKey(PermissionMode)
})
export type Step = typeof Step.Type
export const PipelineInput = Schema.Struct({
  name: Schema.String,
  enabled: Schema.Boolean,
  responsibleId: Schema.String,
  secret: Schema.String,
  filterPath: Schema.String,
  filterValue: Schema.String,
  threadId: Schema.String,
  keyPath: Schema.String,
  steps: Schema.Array(Step)
})
export type PipelineInput = typeof PipelineInput.Type
export interface Pipeline extends PipelineInput {
  id: string
}
export interface Workspace {
  plugins?: import("./workflows.ts").InstalledPlugin[]
  workflows?: import("./workflows.ts").WorkflowDefinition[]
  mainWorkerId?: string
  workflowDispatcherId?: string
  id: string
  name: string
  pendingSync?: boolean
  kind: "local" | "server"
  members: Record<string, Role>
  invitations: string[]
  transferTo?: string
  resources: ResourceConfig
  pipelines: Pipeline[]
}
export interface Account {
  id: string
  name: string
}
export interface LocalWorkerConfig {
  enabled: boolean
  providers: readonly import("./schema.ts").HarnessId[]
  roots: string[]
  capacity: number
}
export interface WorkerInfo {
  /** Connection received through a workspace SharedOwner. */
  workflowAudience?: string
  workflowKeyIds?: string[]
  workflowKeyId?: string
  workflowCapability?: 1
  shared?: boolean
  endpoint?: string
  configuredWorkspaces?: string[]
  providerHealth?: Record<string, { available: boolean; version: string; authenticated: boolean; models?: ReadonlyArray<import("./schema.ts").ModelInfo>; checkedAt: number }>
  providerSettings?: Record<string, import("./provider-settings.ts").ProviderSettings>
  local?: boolean
  enabled?: boolean
  providerIds?: readonly import("./schema.ts").HarnessId[]
  id: string
  name: string
  capacity: number
  workspaces: string[]
  approved: string[]
  roots: string[]
  workspaceRoots?: Record<string, string[]>
  providers: readonly HarnessRuntimeInfo[]
  os?: string
  lastSeen: number
  ownerId: string
}
export interface WorkspacesView {
  /** SharedOwner access is exchanged using a portable relay invitation. */
  remoteSharing?: boolean
  canManageLocalWorkers?: boolean
  localProviders?: readonly HarnessRuntimeInfo[]
  localRoots?: string[]
  account: Account
  accounts: Account[]
  workspaces: Workspace[]
  invitations: { id: string; name: string }[]
  workers: WorkerInfo[]
  runs: WorkRun[]
  pipelines: PipelineRun[]
}
export interface WorkRun {
  id: string
  workspaceId: string
  threadId: string
  actorId: string
  provider: string
  workerId?: string
  requestedWorker?: string
  createdAt: number
  status: "queued" | "running" | "done" | "interrupted" | "abandoned" | "cancelled"
  reason?: string
}
export interface PipelineRun {
  id: string
  workspaceId: string
  pipeline: Pipeline
  eventId: string
  event: unknown
  threadId: string
  key: string
  createdAt: number
  index: number
  agentReplyId?: string
  outputs: unknown[]
  status: "queued" | "running" | "approval" | "failed" | "unknown" | "done" | "cancelled"
  error?: string
}
export const modeRank = { plan: 0, ask: 1, "auto-edit": 2, full: 3 } as const
export const canManage = (role: Role | undefined) => role === "owner" || role === "admin"
export const valueAt = (object: unknown, path: string): unknown =>
  path
    .split(".")
    .filter(Boolean)
    .reduce<unknown>(
      (value, key) =>
        value !== null && typeof value === "object" && Object.hasOwn(value, key)
          ? (value as Record<string, unknown>)[key]
          : undefined,
      object
    )
export const interpolate = (template: string, context: unknown) =>
  template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, path: string) => {
    const value = valueAt(context, path)
    return typeof value === "string" ? value : value === undefined ? "" : JSON.stringify(value)
  })

/** Parse HTTP step JSON first, then map values, so webhook strings cannot alter its structure. */
export const mapValues = (value: unknown, context: unknown): unknown => {
  if (typeof value === "string") {
    const path = /^\{\{\s*([\w.]+)\s*\}\}$/.exec(value)?.[1]
    return path ? (valueAt(context, path) ?? "") : interpolate(value, context)
  }
  if (Array.isArray(value)) return value.map((item) => mapValues(item, context))
  if (value !== null && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapValues(item, context)]))
  return value
}
