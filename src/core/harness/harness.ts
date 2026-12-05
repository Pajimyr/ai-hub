import type { CommandInfo, Decision, PermissionMode, ProviderInfo } from "../../shared/schema.ts"
import type { HarnessCommands } from "./commands.ts"
type ResourceConfig = {
  readonly mcps: ReadonlyArray<{ readonly name: string; readonly url: string }>
  readonly skills: ReadonlyArray<{ readonly name: string; readonly revision: string; readonly content: string }>
}
import type { ApprovalRequest, ProviderEvent, StoredFile } from "../../server/providers/types.ts"

/** Reuse the current event payloads, but report termination only through the result. */
export type HarnessEvent = Exclude<ProviderEvent, { readonly type: "completed" | "error" }>

export interface HarnessInput {
  readonly model: string
  readonly effort?: string
  readonly prompt: string
  readonly instructions: string
  readonly cwd: string
  readonly mode: PermissionMode
  readonly files: ReadonlyArray<StoredFile>
  /** Opaque to the caller. Only reuse with the same harness and cwd. */
  readonly resume?: string
  readonly resources?: ResourceConfig
  readonly skillsRoot?: string
  readonly project?: boolean
}

export interface HarnessContext {
  /** Stable application identifiers, also used to route remote execution. */
  readonly threadId: string
  readonly replyId: string
  readonly signal: AbortSignal
  readonly emit: (event: HarnessEvent) => void
  /** The caller owns remembering approvals and denying pending ones on abort. */
  readonly ask: (request: ApprovalRequest) => Promise<Decision>
}

export type HarnessResult =
  | { readonly status: "completed" }
  | { readonly status: "interrupted" }
  | { readonly status: "failed"; readonly message: string }

export interface Harness {
  /** May change as model discovery or availability changes. */
  readonly info: ProviderInfo
  readonly commands: HarnessCommands
  readonly listCommands: (cwd: string) => Promise<ReadonlyArray<CommandInfo>>
  /**
   * Exactly one result per run; no events after this promise settles.
   * completed requires confirmation from the harness, not merely process exit.
   * Abort stops execution and settles as interrupted after cleanup.
   * Expected execution failures resolve as failed. Unexpected defects may reject.
   * Session and usage events remain visible even if the run later fails.
   */
  readonly run: (input: HarnessInput, context: HarnessContext) => Promise<HarnessResult>
}
