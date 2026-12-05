import type { Thread, ThreadEvent } from "@openai/codex-sdk"
import type { PromptHarnessCommand } from "../../../commands.ts"

/** Execution state shared by the Codex prompt and interrupt commands. */
export interface CodexCommandState {
  active?: AbortController
}

export class CodexPromptHarnessCommand implements PromptHarnessCommand {
  readonly kind = "prompt"
  completion: Promise<void> = Promise.resolve()

  constructor(
    private readonly thread: () => Thread,
    private readonly state: CodexCommandState,
    private readonly options: {
      readonly images?: ReadonlyArray<string>
      readonly onEvent?: (event: ThreadEvent) => void
    } = {}
  ) {}

  readonly run = (message: string): void => {
    if (this.state.active) throw new Error("Codex už zpracovává zprávu")
    const thread = this.thread()
    const controller = new AbortController()
    this.state.active = controller
    this.completion = (async () => {
      const { events } = await thread.runStreamed([
        { type: "text", text: message },
        ...(this.options.images ?? []).map((path) => ({ type: "local_image" as const, path }))
      ], { signal: controller.signal })
      let completed = false
      for await (const event of events) {
        if (controller.signal.aborted) return
        this.options.onEvent?.(event)
        if (event.type === "turn.completed") completed = true
        else if (event.type === "turn.failed") throw new Error(event.error.message)
        else if (event.type === "error") throw new Error(event.message)
      }
      if (!controller.signal.aborted && !completed) throw new Error("Codex skončil bez potvrzení dokončení tahu")
    })().finally(() => { this.state.active = undefined })
    // Commands return void. The adapter can still await completion and observe failures.
    void this.completion.catch(() => {})
  }
}
