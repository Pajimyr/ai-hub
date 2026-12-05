import type { InteruptHarnessCommand } from "../../../commands.ts"
import type { CodexCommandState } from "./CodexPromptHarnessCommand.ts"

export class CodexInteruptHarnessCommand implements InteruptHarnessCommand<CodexCommandState> {
  readonly kind = "interrupt"

  readonly run = (state: CodexCommandState): void => {
    state.active?.abort()
  }
}
