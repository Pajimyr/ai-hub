import type { Options } from "@anthropic-ai/claude-agent-sdk"
import type { ResumeSessionHarnessCommand } from "../../../commands.ts"
import type { ClaudeState } from "../state.ts"

export class ClaudeResumeSessionHarnessCommand implements ResumeSessionHarnessCommand<{ state: ClaudeState; id: string; options?: Options }> {
  readonly kind = "resume-session"
  readonly run = ({ state, id, options }: { state: ClaudeState; id: string; options?: Options }): void => {
    if (state.active) throw new Error("Nelze měnit session během tahu")
    if (!state.options) throw new Error("Nejdřív spusť configure command")
    if (!id.trim()) throw new Error("Chybí ID session")
    state.options = { ...state.options, ...options, resume: id, continue: false, forkSession: false, sessionId: undefined }
    state.sessionId = id
    state.result = undefined
  }
}
