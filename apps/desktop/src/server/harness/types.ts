import type { HarnessEvent, ApprovalRequest } from "../../shared/harness-events.ts"
export type { HarnessEvent, ApprovalRequest } from "../../shared/harness-events.ts"
import type {
  Attachment,
  Decision,
  PermissionMode,
} from "../../shared/schema.ts"

export type StoredFile = Attachment & { readonly path: string }

export interface TurnRequest {
  readonly browserMcp?: { readonly url: string; readonly token: string }
  readonly workflowsMcp?: { readonly url: string; readonly token: string }
  readonly providerSettings?: import("../../shared/provider-settings.ts").ProviderSettings
  readonly execution?: import("../../shared/harness.ts").HarnessExecution
  readonly project?: boolean
  readonly threadId?: string
  readonly replyId?: string
  readonly skillsRoot?: string
  readonly resources?: import("../../shared/workspaces.ts").ResourceConfig
  readonly model: string
  readonly effort: string | undefined
  readonly prompt: string
  /** Files attached to this message, already saved to disk. */
  readonly files: ReadonlyArray<StoredFile>
  /** Extra instructions on top of the CLI's own system prompt. */
  readonly instructions: string
  readonly resume: string | undefined
  readonly cwd: string
  readonly mode: PermissionMode
  /** Aborted when the user interrupts. `run` must stop the CLI and then settle. */
  readonly signal: AbortSignal
  readonly emit: (event: HarnessEvent) => void
  readonly ask: (request: ApprovalRequest) => Promise<Decision>
}
