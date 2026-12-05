import type { ModelInfo, ProviderInfo } from "../../../../shared/schema.ts"
import type { Harness, HarnessContext, HarnessInput } from "../../harness.ts"
import { runCodex, listCodexCommands } from "../../../../server/providers/codex.ts"
import { CodexPromptHarnessCommand } from "./commands/CodexPromptHarnessCommand.ts"
import { CodexInteruptHarnessCommand } from "./commands/CodexInteruptHarnessCommand.ts"

export class CodexHarness implements Harness {
  readonly info: ProviderInfo
  private readonly active = new Set<AbortController>()
  constructor(available = true, models: ReadonlyArray<ModelInfo> = []) {
    this.info = { id: "codex", name: "Codex", available, models }
  }
  readonly listCommands = listCodexCommands
  readonly run = async (input: HarnessInput, context: HarnessContext) => {
    const controller = new AbortController()
    const abort = () => controller.abort()
    if (context.signal.aborted) abort()
    context.signal.addEventListener("abort", abort, { once: true })
    this.active.add(controller)
    try { return await runCodex(input, { ...context, signal: controller.signal }) }
    finally { this.active.delete(controller); context.signal.removeEventListener("abort", abort) }
  }
  readonly commands = {
    prompt: new CodexPromptHarnessCommand((payload) => this.run(payload.input, payload.context)),
    interrupt: new CodexInteruptHarnessCommand(() => { for (const controller of this.active) controller.abort() })
  }
}
