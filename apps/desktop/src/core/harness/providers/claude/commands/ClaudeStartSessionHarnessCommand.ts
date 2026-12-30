import type { Options } from "@anthropic-ai/claude-agent-sdk"
import type { StartSessionHarnessCommand } from "../../../commands.ts"
import type { ClaudeState } from "../state.ts"

export class ClaudeStartSessionHarnessCommand implements StartSessionHarnessCommand<{ state: ClaudeState; options?: Options }> {
  readonly kind = "start-session"
  readonly run = ({ state, options }: { state: ClaudeState; options?: Options }): void => {
    if (state.active) throw new Error("Nelze měnit session během tahu")
    if (!state.options) throw new Error("Nejdřív spusť configure command")
    state.options = { ...state.options, ...options, resume: undefined, continue: false, forkSession: false, sessionId: undefined, resumeSessionAt: undefined }
    state.sessionId = undefined
    state.result = undefined
  }
}
