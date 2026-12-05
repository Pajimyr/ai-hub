import type { DisposeHarnessCommand } from "../../../commands.ts"
import type { ClaudeState } from "../state.ts"
import { ClaudeInteruptHarnessCommand } from "./ClaudeInteruptHarnessCommand.ts"

export class ClaudeDisposeHarnessCommand implements DisposeHarnessCommand<ClaudeState> {
  readonly kind = "dispose"
  readonly run = async (state: ClaudeState): Promise<void> => {
    new ClaudeInteruptHarnessCommand().run(state)
    await state.completion.catch(() => {})
    state.listeners.clear()
  }
}
