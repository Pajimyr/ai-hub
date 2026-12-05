import type { PromptHarnessCommand } from "../../../commands";

export class CodexPromptHarnessCommand implements PromptHarnessCommand {
  readonly kind = "prompt";
  run = (_message: string) => {};
}
