import type { HarnessCommands } from "../../commands";
import type { Harness, HarnessInfo } from "../../harness";
import { CodexInteruptHarnessCommand } from "./commands/CodexInteruptHarnessCommand";
import { CodexPromptHarnessCommand } from "./commands/CodexPromptHarnessCommand";

export class CodexHarness implements Harness {
  readonly run = () => {};
  readonly info: HarnessInfo = {
    id: "codex163841",
    name: "Codex",
    company: "OpenAI",
  };

  readonly commands: HarnessCommands = {
    prompt: new CodexPromptHarnessCommand(),
    interrupt: new CodexInteruptHarnessCommand(),
  };
}
