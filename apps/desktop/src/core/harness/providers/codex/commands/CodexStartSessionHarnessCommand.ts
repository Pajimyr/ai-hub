import type { ThreadOptions, Thread } from "@openai/codex-sdk"
import type { StartSessionHarnessCommand } from "../../../commands.ts"
import type { CodexState } from "../state.ts"

export type CodexStartSessionPayload = { state: CodexState; options?: ThreadOptions }

export class CodexStartSessionHarnessCommand implements StartSessionHarnessCommand<CodexStartSessionPayload, Thread> {
  readonly kind = "start-session"
  readonly run = ({ state, options }: CodexStartSessionPayload): Thread => {
    if (state.active) throw new Error("Nelze měnit session během tahu")
    if (!state.client) throw new Error("Nejdřív spusť configure command")
    const thread = state.client.startThread(options)
    state.thread = thread
    state.sessionId = undefined
    return thread
  }
}
