import type { InteruptHarnessCommand } from "../../../commands.ts"
import type { ClaudeState } from "../state.ts"

export class ClaudeInteruptHarnessCommand implements InteruptHarnessCommand<ClaudeState> {
  readonly kind = "interrupt"
  readonly run = (state: ClaudeState): void => {
    state.active?.abort()
    state.releaseInput?.()
    for (const resolve of state.approvals.values()) resolve({ behavior: "deny", message: "Interrupted" })
    state.approvals.clear()
    state.query?.close()
  }
}
