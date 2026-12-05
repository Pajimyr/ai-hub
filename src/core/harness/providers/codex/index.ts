import { Codex, type CodexOptions, type Thread, type ThreadEvent, type ThreadOptions } from "@openai/codex-sdk"
import type { Harness, HarnessInfo } from "../../harness.ts"
import { CodexPromptHarnessCommand } from "./commands/CodexPromptHarnessCommand.ts"
import { CodexInteruptHarnessCommand } from "./commands/CodexInteruptHarnessCommand.ts"

/** SDK-specific configuration belongs to this implementation, not to Harness. */
export interface CodexHarnessOptions {
  readonly codex?: CodexOptions
  readonly thread?: ThreadOptions
  readonly resume?: string
  readonly images?: ReadonlyArray<string>
  readonly onEvent?: (event: ThreadEvent) => void
}

export class CodexHarness implements Harness {
  readonly info: HarnessInfo = { id: "codex163841", name: "Codex", company: "OpenAI" }
  private thread: Thread | undefined
  private active: AbortController | undefined
  /** The server adapter awaits cleanup without changing the command's void contract. */
  completion: Promise<void> = Promise.resolve()

  constructor(private readonly options: CodexHarnessOptions = {}) {}

  readonly run = (): void => {
    if (this.thread) return
    const codex = new Codex(this.options.codex)
    this.thread = this.options.resume
      ? codex.resumeThread(this.options.resume, this.options.thread)
      : codex.startThread(this.options.thread)
  }

  private readonly prompt = (message: string): void => {
    if (this.active) throw new Error("Codex už zpracovává zprávu")
    this.run()
    const controller = new AbortController()
    this.active = controller
    this.completion = this.stream(message, controller).finally(() => { this.active = undefined })
    // Commands return void. Keep failures observable through completion without an unhandled rejection.
    void this.completion.catch(() => {})
  }

  private async stream(message: string, controller: AbortController): Promise<void> {
    const { events } = await this.thread!.runStreamed([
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
  }

  readonly commands = {
    prompt: new CodexPromptHarnessCommand(this.prompt),
    interrupt: new CodexInteruptHarnessCommand(() => { this.active?.abort() })
  }
}
