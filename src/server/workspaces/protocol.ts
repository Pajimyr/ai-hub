import { Schema } from "effect"
import { DecisionBody, HarnessId, Usage } from "../../shared/schema.ts"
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
const Tool = Schema.Struct({
  id: Schema.String,
  name: Schema.optionalKey(Schema.String),
  summary: Schema.optionalKey(Schema.String),
  detail: Schema.optionalKey(Schema.String),
  output: Schema.optionalKey(Schema.String),
  status: Schema.optionalKey(Schema.Literals(["running", "done", "error", "denied", "interrupted"]))
})
const Event = Schema.Union([
  Schema.Struct({ type: Schema.Literal("session"), id: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("activity"),
    activity: Schema.Literals(["thinking", "writing", "working"])
  }),
  Schema.Struct({ type: Schema.Literal("delta"), block: Schema.String, text: Schema.String }),
  Schema.Struct({ type: Schema.Literal("tool"), tool: Tool }),
  Schema.Struct({ type: Schema.Literal("usage"), usage: Usage }),
  Schema.Struct({ type: Schema.Literal("error"), message: Schema.String }),
  Schema.Struct({ type: Schema.Literal("completed") })
])
const Question = Schema.Struct({
  id: Schema.String,
  question: Schema.String,
  multiSelect: Schema.Boolean,
  options: Schema.Array(Schema.Struct({ label: Schema.String, description: Schema.String }))
})
const Approval = Schema.Struct({
  id: Schema.String,
  request: Schema.Struct({
    title: Schema.String,
    detail: Schema.String,
    canRemember: Schema.Boolean,
    rememberKey: Schema.optionalKey(Schema.String),
    questions: Schema.optionalKey(Schema.Array(Question))
  }),
  decision: Schema.optionalKey(DecisionBody)
})
export const WorkerOutput = Schema.Struct({
  offset: Schema.Number,
  events: Schema.Array(Event),
  approval: Schema.optionalKey(Approval),
  done: Schema.optionalKey(Schema.Boolean)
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
