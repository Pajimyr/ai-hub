import type { Thread, ThreadEvent } from "@openai/codex-sdk"
import type { PromptHarnessCommand } from "../../../commands.ts"

/** Execution state shared by the Codex prompt and interrupt commands. */
export interface CodexCommandState {
  active?: AbortController
}

export interface CodexPromptPayload {
  readonly message: string
  readonly thread: Thread
  readonly state: CodexCommandState
  readonly images?: ReadonlyArray<string>
  readonly onEvent?: (event: ThreadEvent) => void
}

export class CodexPromptHarnessCommand implements PromptHarnessCommand<CodexPromptPayload> {
  readonly kind = "prompt"
  completion: Promise<void> = Promise.resolve()

  readonly run = ({ message, thread, state, images, onEvent }: CodexPromptPayload): void => {
    if (state.active) throw new Error("Codex už zpracovává zprávu")
    const controller = new AbortController()
    state.active = controller
    this.completion = (async () => {
      const { events } = await thread.runStreamed([
        { type: "text", text: message },
        ...(images ?? []).map((path) => ({ type: "local_image" as const, path }))
      ], { signal: controller.signal })
      let completed = false
      for await (const event of events) {
        if (controller.signal.aborted) return
        onEvent?.(event)
        if (event.type === "turn.completed") completed = true
        else if (event.type === "turn.failed") throw new Error(event.error.message)
        else if (event.type === "error") throw new Error(event.message)
      }
      if (!controller.signal.aborted && !completed) throw new Error("Codex skončil bez potvrzení dokončení tahu")
    })().finally(() => { state.active = undefined })
    // Commands return void. The adapter can still await completion and observe failures.
    void this.completion.catch(() => {})
  }
}
