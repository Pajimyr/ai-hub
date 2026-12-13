import type { Harness, HarnessInfo } from "../../harness.ts"
import type { ClaudeState } from "./state.ts"
import type { ClaudePromptPayload } from "./commands/ClaudePromptHarnessCommand.ts"
import { ClaudeConfigureHarnessCommand } from "./commands/ClaudeConfigureHarnessCommand.ts"
import { ClaudeStartSessionHarnessCommand } from "./commands/ClaudeStartSessionHarnessCommand.ts"
import { ClaudeResumeSessionHarnessCommand } from "./commands/ClaudeResumeSessionHarnessCommand.ts"
import { ClaudeSubscribeEventsHarnessCommand } from "./commands/ClaudeSubscribeEventsHarnessCommand.ts"
import { ClaudePromptHarnessCommand } from "./commands/ClaudePromptHarnessCommand.ts"
import { ClaudeRunTurnHarnessCommand } from "./commands/ClaudeRunTurnHarnessCommand.ts"
import { ClaudeInteruptHarnessCommand } from "./commands/ClaudeInteruptHarnessCommand.ts"
import { ClaudeWaitHarnessCommand } from "./commands/ClaudeWaitHarnessCommand.ts"
import { ClaudeSessionInfoHarnessCommand } from "./commands/ClaudeSessionInfoHarnessCommand.ts"
import { ClaudeCapabilitiesHarnessCommand } from "./commands/ClaudeCapabilitiesHarnessCommand.ts"
import { ClaudeListModelsHarnessCommand } from "./commands/ClaudeListModelsHarnessCommand.ts"
import { ClaudeListSkillsHarnessCommand } from "./commands/ClaudeListSkillsHarnessCommand.ts"
import { ClaudeListMcpServersHarnessCommand } from "./commands/ClaudeListMcpServersHarnessCommand.ts"
import { ClaudeReadConfigurationHarnessCommand } from "./commands/ClaudeReadConfigurationHarnessCommand.ts"
import { ClaudeApproveHarnessCommand } from "./commands/ClaudeApproveHarnessCommand.ts"
import { ClaudeCompactHarnessCommand } from "./commands/ClaudeCompactHarnessCommand.ts"
import { ClaudeForkSessionHarnessCommand } from "./commands/ClaudeForkSessionHarnessCommand.ts"
import { ClaudeSessionHistoryHarnessCommand } from "./commands/ClaudeSessionHistoryHarnessCommand.ts"
import { ClaudeListSessionsHarnessCommand } from "./commands/ClaudeListSessionsHarnessCommand.ts"
import { ClaudeDisposeHarnessCommand } from "./commands/ClaudeDisposeHarnessCommand.ts"

export class ClaudeHarness implements Harness<ClaudePromptPayload, ClaudeState> {
  readonly info: HarnessInfo = { id: "claude", name: "Claude Code", company: "Anthropic" }
  readonly state: ClaudeState = { completion: Promise.resolve(), listeners: new Set(), approvals: new Map() }
  readonly commands = {
    configure: new ClaudeConfigureHarnessCommand(),
    startSession: new ClaudeStartSessionHarnessCommand(),
    resumeSession: new ClaudeResumeSessionHarnessCommand(),
    subscribeEvents: new ClaudeSubscribeEventsHarnessCommand(),
    prompt: new ClaudePromptHarnessCommand(),
    runTurn: new ClaudeRunTurnHarnessCommand(),
    interrupt: new ClaudeInteruptHarnessCommand(),
    wait: new ClaudeWaitHarnessCommand(),
    sessionInfo: new ClaudeSessionInfoHarnessCommand(),
    capabilities: new ClaudeCapabilitiesHarnessCommand(),
    listModels: new ClaudeListModelsHarnessCommand(),
    listSkills: new ClaudeListSkillsHarnessCommand(),
    listMcpServers: new ClaudeListMcpServersHarnessCommand(),
    readConfiguration: new ClaudeReadConfigurationHarnessCommand(),
    approve: new ClaudeApproveHarnessCommand(),
    compact: new ClaudeCompactHarnessCommand(),
    forkSession: new ClaudeForkSessionHarnessCommand(),
    sessionHistory: new ClaudeSessionHistoryHarnessCommand(),
    listSessions: new ClaudeListSessionsHarnessCommand(),
    dispose: new ClaudeDisposeHarnessCommand(),
  }
  readonly run = (): void => {
    if (!this.state.options) this.commands.configure.run({ state: this.state })
  }
}
