import type { WaitHarnessCommand } from "../../../commands.ts"
import type { ClaudeState } from "../state.ts"

export class ClaudeWaitHarnessCommand implements WaitHarnessCommand<ClaudeState, Promise<void>> {
  readonly kind = "wait"
  readonly run = (state: ClaudeState): Promise<void> => {
    return state.completion
  }
}
