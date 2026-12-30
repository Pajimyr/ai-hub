import { resolveSettings } from "@anthropic-ai/claude-agent-sdk"
import type { ReadConfigurationHarnessCommand } from "../../../commands.ts"

export class ClaudeReadConfigurationHarnessCommand implements ReadConfigurationHarnessCommand<Parameters<typeof resolveSettings>[0], ReturnType<typeof resolveSettings>> {
  readonly kind = "read-configuration"
  readonly run = (payload: Parameters<typeof resolveSettings>[0]): ReturnType<typeof resolveSettings> => resolveSettings(payload)
}
