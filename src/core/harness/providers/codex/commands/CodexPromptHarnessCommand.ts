import type { PromptHarnessCommand } from "../../../commands.ts"
export class CodexPromptHarnessCommand implements PromptHarnessCommand {
  readonly kind = "prompt"
  constructor(readonly run: PromptHarnessCommand["run"]) {}
}
