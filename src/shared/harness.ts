import { Schema } from "effect"
import type { ModelInfo, Thread } from "./schema.ts"

export const HarnessSection = Schema.Literals(["summary", "sessions", "history", "models", "skills", "mcp", "configuration"])
export type HarnessSection = typeof HarnessSection.Type
export const HarnessAction = Schema.Union([
  Schema.Struct({ action: Schema.Literal("compact"), instructions: Schema.optionalKey(Schema.String) }),
  Schema.Struct({ action: Schema.Literal("runTurn"), message: Schema.String, schema: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)) }),
  Schema.Struct({ action: Schema.Literals(["resumeSession", "forkSession"]), sessionId: Schema.String }),
  Schema.Struct({ action: Schema.Literal("newSession") })
])
export type HarnessAction = typeof HarnessAction.Type
export interface NativeSession { readonly id: string; readonly title: string; readonly updatedAt: number }
export interface NativeMessage { readonly id: string; readonly role: "user" | "assistant"; readonly text: string }
export interface HarnessView {
  readonly name?: string
  readonly capabilities: Readonly<Record<string, boolean>>
  readonly available: boolean
  readonly sessionId?: string
  readonly sessions?: ReadonlyArray<NativeSession>
  readonly history?: ReadonlyArray<NativeMessage>
  readonly models?: ReadonlyArray<ModelInfo>
  readonly skills?: ReadonlyArray<{ name: string; description: string }>
  readonly mcps?: ReadonlyArray<{ name: string; status: string }>
  readonly configuration?: ReadonlyArray<{ name: string; value: string }>
}
export interface HarnessActionResult { readonly thread?: Thread }
export interface HarnessExecution {
  readonly mode: "compact" | "runTurn"
  readonly schema?: Readonly<Record<string, unknown>>
}
