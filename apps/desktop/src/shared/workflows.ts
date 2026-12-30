import { z } from "zod"

export const exportName = z.string().regex(/^[a-zA-Z][\w-]{0,79}$/)
/** Reserved plugin id/source for the always-available, no-install steps. Real Git plugins may not use this id. */
export const CORE_PLUGIN_ID = "core"
export const CORE_PLUGIN_SOURCE = "built-in"
export const pluginManifestSchema = z.object({
  apiVersion: z.literal(1), id: exportName, name: z.string().min(1).max(100),
  entry: z.string().regex(/^[\w./-]+\.mjs$/),
  exports: z.object({ tools: z.array(exportName), steps: z.array(exportName), workflows: z.array(exportName), webhooks: z.array(exportName) }).strict()
}).strict()
export type PluginManifest = z.infer<typeof pluginManifestSchema>
export const installedPluginSchema = z.object({
  id: exportName, source: z.string().min(1), revision: z.string().regex(/^[a-f0-9]{40}$/),
  manifest: pluginManifestSchema, installedAt: z.number(), installedBy: z.string()
}).strict()
export type InstalledPlugin = z.infer<typeof installedPluginSchema>
export const exportRefSchema = z.object({ pluginId: exportName, export: exportName }).strict()
export type ExportRef = z.infer<typeof exportRefSchema>
const jsonValue: z.ZodType<unknown> = z.json()
export const workflowNodeSchema = z.object({
  id: exportName, kind: z.enum(["tool", "step", "workflow"]), ...exportRefSchema.shape,
  input: jsonValue, configRefs: z.record(exportName, exportName).optional()
}).strict()
export type WorkflowNode = z.infer<typeof workflowNodeSchema>
export const triggerSchema = z.object({
  id: exportName, kind: z.enum(["manual", "webhook", "cron"]), enabled: z.boolean(),
  cron: z.string().optional(), timezone: z.string().optional(), input: jsonValue.optional(),
  auth: z.enum(["none", "bearer", "hmac-sha256"]).optional(), secretRef: exportName.optional(),
  handler: exportRefSchema.optional()
}).strict()
export type WorkflowTrigger = z.infer<typeof triggerSchema>
export const workflowDefinitionSchema = z.object({
  id: exportName, version: z.literal(1), revision: z.number().int().positive(), name: z.string().trim().min(1).max(100),
  enabled: z.boolean(), nodes: z.array(workflowNodeSchema).min(1).max(50), triggers: z.array(triggerSchema).max(20)
}).strict()
export type WorkflowDefinition = z.infer<typeof workflowDefinitionSchema>
export type WorkflowStatus = "queued" | "running" | "success" | "failed" | "cancelled" | "interrupted" | "suspended"
/** Immutable request and original worker assignment; reconnect never changes either. */
export interface WorkflowJob {
  id: string; workspaceId: string; workerId: string; actorId: string; eventId: string; triggerId: string
  definition: WorkflowDefinition; plugins: InstalledPlugin[]; input: unknown; createdAt: number
  webhook?: { rawBody?: string; handler: ExportRef; headers: Record<string, string>; body: unknown }
}
export interface WorkflowResult {
  id: string; status: WorkflowStatus; output?: unknown; error?: string; updatedAt: number
}
export interface WorkflowRun extends WorkflowJob, WorkflowResult {}
export interface WorkflowState {
  canSelectMainWorker?: boolean
  signingKeys?: Record<string, { name: string; publicKey: string; keyId: string }>
  plugins: InstalledPlugin[]; workflows: WorkflowDefinition[]; mainWorkerId?: string; runs: WorkflowRun[]
}
/** Only plain data travels over the existing authenticated worker protocol. */
export interface WorkflowCommand { audience?: string; expiresAt?: number; signature?: string; jobs: WorkflowJob[]; cancel: string[] }
export const terminalWorkflowStatuses: readonly WorkflowStatus[] = ["success", "failed", "cancelled", "interrupted"]
