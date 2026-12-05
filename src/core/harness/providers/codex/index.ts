import { Codex, type CodexOptions, type Thread, type ThreadEvent, type ThreadOptions } from "@openai/codex-sdk"
import type { Harness, HarnessInfo } from "../../harness.ts"
import { CodexPromptHarnessCommand, type CodexCommandState } from "./commands/CodexPromptHarnessCommand.ts"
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
  private readonly state: CodexCommandState = {}
  readonly commands: {
    readonly prompt: CodexPromptHarnessCommand
    readonly interrupt: CodexInteruptHarnessCommand
  }

  constructor(private readonly options: CodexHarnessOptions = {}) {
    this.commands = {
      prompt: new CodexPromptHarnessCommand(() => {
        this.run()
        return this.thread!
      }, this.state, options),
      interrupt: new CodexInteruptHarnessCommand(this.state)
    }
  }

  /** The server adapter awaits cleanup without changing the command's void contract. */
  get completion(): Promise<void> {
    return this.commands.prompt.completion
  }

  readonly run = (): void => {
    if (this.thread) return
    const codex = new Codex(this.options.codex)
    this.thread = this.options.resume
      ? codex.resumeThread(this.options.resume, this.options.thread)
      : codex.startThread(this.options.thread)
  }

}
