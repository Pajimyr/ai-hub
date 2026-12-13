import type { WaitHarnessCommand } from "../../../commands.ts"
import type { CodexState } from "../state.ts"

export class CodexWaitHarnessCommand implements WaitHarnessCommand<CodexState, Promise<void>> {
  readonly kind = "wait"
  readonly run = (state: CodexState): Promise<void> => {
    return state.completion
  }
}
