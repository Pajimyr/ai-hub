import type { SessionInfoHarnessCommand } from "../../../commands.ts"
import type { CodexState } from "../state.ts"

export class CodexSessionInfoHarnessCommand implements SessionInfoHarnessCommand<CodexState, { id: string | null; running: boolean; configured: boolean }> {
  readonly kind = "session-info"
  readonly run = (state: CodexState): { id: string | null; running: boolean; configured: boolean } => {
    return { id: state.thread?.id ?? state.sessionId ?? null, running: Boolean(state.active), configured: Boolean(state.client) }
  }
}
