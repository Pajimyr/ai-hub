import type { Approval, ToolPart, Usage } from "./schema.ts"

export type HarnessEvent =
  | { readonly type: "session"; readonly id: string }
  | { readonly type: "activity"; readonly activity: "thinking" | "writing" | "working" }
  /** Text deltas with the same `block` belong to one paragraph of the answer. */
  | { readonly type: "delta"; readonly block: string; readonly text: string }
  /** Creates or updates the tool call with this id; omitted fields are kept. */
  | { readonly type: "tool"; readonly tool: Pick<ToolPart, "id"> & Partial<ToolPart> }
  | { readonly type: "usage"; readonly usage: Usage }
  | { readonly type: "error"; readonly message: string }
  /** The CLI reported a finished turn. A run without it did not complete. */
  | { readonly type: "completed" }

export type ApprovalRequest = Omit<Approval, "id"> & {
  /** Identical keys are auto-allowed after "allow for this chat". */
  readonly rememberKey?: string
}

