import type { CapabilitiesHarnessCommand } from "../../../commands.ts"

export class CodexCapabilitiesHarnessCommand implements CapabilitiesHarnessCommand {
  readonly kind = "capabilities"
  readonly run = (): Readonly<Record<string, boolean>> => ({
    configure: true, startSession: true, resumeSession: true, subscribeEvents: true,
    prompt: true, runTurn: true, interrupt: true, wait: true, sessionInfo: true,
    streaming: true, images: true, structuredOutput: true, mcp: true, skills: true,
    // These are not exposed by the official TypeScript SDK.
    approve: false, compact: false, review: false, steer: false, forkSession: false, sessionHistory: false,
    listModels: true, listSkills: true, listMcpServers: true, readConfiguration: true
  })
}
