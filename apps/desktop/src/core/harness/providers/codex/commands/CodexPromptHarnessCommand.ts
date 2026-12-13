import type { TurnOptions } from "@openai/codex-sdk"
import type { PromptHarnessCommand } from "../../../commands.ts"

import type { CodexState } from "../state.ts"

export interface CodexPromptPayload {
  readonly message: string
  readonly state: CodexState
  readonly images?: ReadonlyArray<string>
  readonly options?: TurnOptions
}

export class CodexPromptHarnessCommand implements PromptHarnessCommand<CodexPromptPayload> {
  readonly kind = "prompt"

  readonly run = ({ message, state, images, options }: CodexPromptPayload): void => {
    if (state.active) throw new Error("Codex už zpracovává zprávu")
    const thread = state.thread
    if (!thread) throw new Error("Nejdřív spusť startSession nebo resumeSession command")
    const controller = new AbortController()
    state.active = controller
    state.completion = (async () => {
      const { events } = await thread.runStreamed([
        { type: "text", text: message },
        ...(images ?? []).map((path) => ({ type: "local_image" as const, path }))
      ], { ...options, signal: options?.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal })
      let completed = false
      for await (const event of events) {
        if (controller.signal.aborted || options?.signal?.aborted) return
        if (event.type === "thread.started") state.sessionId = event.thread_id
        for (const listener of state.listeners) listener(event)
        if (event.type === "turn.completed") completed = true
        else if (event.type === "turn.failed") throw new Error(event.error.message)
        else if (event.type === "error") throw new Error(event.message)
      }
      if (!controller.signal.aborted && !options?.signal?.aborted && !completed) throw new Error("Codex skončil bez potvrzení dokončení tahu")
    })().finally(() => { state.active = undefined })
    // Commands return void. The adapter can still await completion and observe failures.
    void state.completion.catch(() => {})
  }
}
