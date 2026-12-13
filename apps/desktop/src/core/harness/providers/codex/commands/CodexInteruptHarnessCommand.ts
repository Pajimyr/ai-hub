import type { InteruptHarnessCommand } from "../../../commands.ts"
import type { CodexState } from "../state.ts"

export class CodexInteruptHarnessCommand implements InteruptHarnessCommand<CodexState> {
  readonly kind = "interrupt"

  readonly run = (state: CodexState): void => {
    state.active?.abort()
  }
}
