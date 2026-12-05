import { CodexListModelsHarnessCommand } from "./commands/CodexListModelsHarnessCommand.ts"
import { CodexListSkillsHarnessCommand } from "./commands/CodexListSkillsHarnessCommand.ts"
import { CodexListMcpServersHarnessCommand } from "./commands/CodexListMcpServersHarnessCommand.ts"
import { CodexReadConfigurationHarnessCommand } from "./commands/CodexReadConfigurationHarnessCommand.ts"
import type { Harness, HarnessInfo } from "../../harness.ts"
import type { CodexState } from "./state.ts"
import { CodexPromptHarnessCommand, type CodexPromptPayload } from "./commands/CodexPromptHarnessCommand.ts"
import { CodexInteruptHarnessCommand } from "./commands/CodexInteruptHarnessCommand.ts"
import { CodexConfigureHarnessCommand } from "./commands/CodexConfigureHarnessCommand.ts"
import { CodexStartSessionHarnessCommand } from "./commands/CodexStartSessionHarnessCommand.ts"
import { CodexResumeSessionHarnessCommand } from "./commands/CodexResumeSessionHarnessCommand.ts"
import { CodexSubscribeEventsHarnessCommand } from "./commands/CodexSubscribeEventsHarnessCommand.ts"
import { CodexRunTurnHarnessCommand } from "./commands/CodexRunTurnHarnessCommand.ts"
import { CodexWaitHarnessCommand } from "./commands/CodexWaitHarnessCommand.ts"
import { CodexSessionInfoHarnessCommand } from "./commands/CodexSessionInfoHarnessCommand.ts"
import { CodexCapabilitiesHarnessCommand } from "./commands/CodexCapabilitiesHarnessCommand.ts"

export class CodexHarness implements Harness<CodexPromptPayload, CodexState> {
  readonly info: HarnessInfo = { id: "codex163841", name: "Codex", company: "OpenAI" }
  readonly state: CodexState = { completion: Promise.resolve(), listeners: new Set() }
  readonly commands = {
    listModels: new CodexListModelsHarnessCommand(),
    listSkills: new CodexListSkillsHarnessCommand(),
    listMcpServers: new CodexListMcpServersHarnessCommand(),
    readConfiguration: new CodexReadConfigurationHarnessCommand(),
    configure: new CodexConfigureHarnessCommand(),
    startSession: new CodexStartSessionHarnessCommand(),
    resumeSession: new CodexResumeSessionHarnessCommand(),
    subscribeEvents: new CodexSubscribeEventsHarnessCommand(),
    prompt: new CodexPromptHarnessCommand(),
    runTurn: new CodexRunTurnHarnessCommand(),
    interrupt: new CodexInteruptHarnessCommand(),
    wait: new CodexWaitHarnessCommand(),
    sessionInfo: new CodexSessionInfoHarnessCommand(),
    capabilities: new CodexCapabilitiesHarnessCommand()
  }
  readonly run = (): void => {
    if (!this.state.client) this.commands.configure.run({ state: this.state })
  }
}
