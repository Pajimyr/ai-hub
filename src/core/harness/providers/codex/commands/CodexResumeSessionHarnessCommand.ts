import type { ThreadOptions, Thread } from "@openai/codex-sdk"
import type { ResumeSessionHarnessCommand } from "../../../commands.ts"
import type { CodexState } from "../state.ts"

export type CodexResumeSessionPayload = { state: CodexState; id: string; options?: ThreadOptions }

export class CodexResumeSessionHarnessCommand implements ResumeSessionHarnessCommand<CodexResumeSessionPayload, Thread> {
  readonly kind = "resume-session"
  readonly run = ({ state, id, options }: CodexResumeSessionPayload): Thread => {
    if (state.active) throw new Error("Nelze měnit session během tahu")
    if (!state.client) throw new Error("Nejdřív spusť configure command")
    if (!id.trim()) throw new Error("Chybí ID session")
    const thread = state.client.resumeThread(id, options)
    state.thread = thread
    state.sessionId = id
    return thread
  }
}
