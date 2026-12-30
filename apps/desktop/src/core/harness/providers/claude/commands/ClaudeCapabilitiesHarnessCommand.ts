import type { CapabilitiesHarnessCommand } from "../../../commands.ts"

export class ClaudeCapabilitiesHarnessCommand implements CapabilitiesHarnessCommand {
  readonly kind = "capabilities"
  readonly run = (): Readonly<Record<string, boolean>> => ({
    configure: true, startSession: true, resumeSession: true, subscribeEvents: true,
    prompt: true, runTurn: true, interrupt: true, wait: true, sessionInfo: true,
    listModels: true, listSkills: true, listMcpServers: true, readConfiguration: true,
    approve: true, compact: true, forkSession: true, sessionHistory: true, listSessions: true, dispose: true,
    streaming: true, images: true, structuredOutput: true, mcp: true, skills: true,
    review: false, steer: false
  })
}
