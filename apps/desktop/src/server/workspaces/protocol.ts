import { WorkerOutput } from "../../shared/worker-output.ts"
export { WorkerOutput } from "../../shared/worker-output.ts"
import { Schema } from "effect"
import { HarnessId } from "../../shared/schema.ts"
import { SystemMetrics } from "../../shared/metrics.ts"

const Model = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  description: Schema.optionalKey(Schema.String),
  efforts: Schema.Array(Schema.String),
  older: Schema.optionalKey(Schema.Boolean)
})
const HarnessDescriptor = Schema.Struct({
  id: HarnessId,
  name: Schema.String,
  available: Schema.Boolean,
  models: Schema.Array(Model)
})
export const WorkerPoll = Schema.Struct({
  workflowAudience: Schema.optionalKey(Schema.String),
  workflowKeyIds: Schema.optionalKey(Schema.Array(Schema.String)),
  workflowKeyId: Schema.optionalKey(Schema.String),
  workflowCapability: Schema.optionalKey(Schema.Literal(1)),
  workflowReceived: Schema.optionalKey(Schema.Array(Schema.String)),
  workflowActive: Schema.optionalKey(Schema.Array(Schema.String)),
  capacity: Schema.Number,
  workspaces: Schema.Array(Schema.String),
  roots: Schema.Array(Schema.String),
  workspaceRoots: Schema.optionalKey(Schema.Record(Schema.String, Schema.Array(Schema.String))),
  os: Schema.optionalKey(Schema.String),
  providerHealth: Schema.optionalKey(Schema.Record(Schema.String, Schema.Struct({ available: Schema.Boolean, version: Schema.String, authenticated: Schema.Boolean, models: Schema.optionalKey(Schema.Array(Model)), checkedAt: Schema.Number }))),
  providers: Schema.Array(HarnessDescriptor),
  active: Schema.Array(Schema.String),
  /** Load of the worker machine; older workers do not send it. */
  metrics: Schema.optionalKey(SystemMetrics)
})

/** Commands are persisted on the Hub and deduplicated durably by the worker. */
export interface WorkerCommand {
  workflows?: import("../../shared/workflows.ts").WorkflowCommand
  id: string
  jobs: import("./broker.ts").Job[]
  workspaces: string[]
  configureProviders?: boolean
  providerSettings: Record<string, import("../../shared/provider-settings.ts").ProviderSettings>
  cancel: string[]
  decisions: { jobId: string; id: string; decision: import("../../shared/schema.ts").Decision }[]
  acknowledgements: { id: string; offset: number }[]
}
export interface WorkerState {
  workflowResults?: import("../../shared/workflows.ts").WorkflowResult[]
  poll: typeof WorkerPoll.Type
  outputs: ({ id: string } & typeof WorkerOutput.Type)[]
}
