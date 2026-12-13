import { Schema } from "effect"
import { DecisionBody, Usage } from "./schema.ts"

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

