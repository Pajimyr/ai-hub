import type { InteruptHarnessCommand } from "../../../commands.ts"
import type { CodexCommandState } from "./CodexPromptHarnessCommand.ts"

export class CodexInteruptHarnessCommand implements InteruptHarnessCommand {
  readonly kind = "interrupt"
  constructor(private readonly state: CodexCommandState) {}

  readonly run = (): void => {
    this.state.active?.abort()
  }
}
