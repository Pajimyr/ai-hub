import type { ToolSet } from "@mastra/core/tools"
import type { AnyWorkflow, cloneStep } from "@mastra/core/workflows"

/** Executable plugin code runs only on an explicitly opted-in execution worker. */
export interface PluginContext {
  workspaceId: string
  runId: string
  signal?: AbortSignal
  /** Aliases selected by node.configRefs, resolved by the worker operator. */
  config: Readonly<Record<string, unknown>>
  secret(reference: string): string | undefined
}
export interface PluginWebhookEvent {
  /** Original UTF-8 JSON bytes for provider-specific signature verification. */
  rawBody?: string
  headers: Readonly<Record<string, string>>
  body: unknown
}
export type PluginWebhookHandler = (event: PluginWebhookEvent, context: PluginContext) => unknown | Promise<unknown>
export interface PluginExports {
  tools?: ToolSet
  steps?: Record<string, Parameters<typeof cloneStep>[0]>
  workflows?: Record<string, AnyWorkflow>
  webhooks?: Record<string, PluginWebhookHandler>
}
export type PluginFactory = (context: PluginContext) => PluginExports | Promise<PluginExports>
/** Factories run after configuration resolution, once per selected node or webhook invocation. */
export interface PluginModule { createPlugin: PluginFactory }
