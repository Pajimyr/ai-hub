import type { SessionInfoHarnessCommand } from "../../../commands.ts"
import type { ClaudeState } from "../state.ts"

export class ClaudeSessionInfoHarnessCommand implements SessionInfoHarnessCommand<ClaudeState, { id: string | null; running: boolean; configured: boolean }> {
  readonly kind = "session-info"
  readonly run = (state: ClaudeState): { id: string | null; running: boolean; configured: boolean } => {
    return { id: state.sessionId ?? null, running: Boolean(state.active), configured: Boolean(state.options) }
  }
}
