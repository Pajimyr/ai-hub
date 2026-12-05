import type { CompactHarnessCommand } from "../../../commands.ts"
import { ClaudeRunTurnHarnessCommand } from "./ClaudeRunTurnHarnessCommand.ts"
import type { ClaudeState } from "../state.ts"
import type { SDKResultMessage } from "@anthropic-ai/claude-agent-sdk"

export class ClaudeCompactHarnessCommand implements CompactHarnessCommand<{ state: ClaudeState; instructions?: string }, Promise<SDKResultMessage>> {
  readonly kind = "compact"
  readonly run = ({ state, instructions = "" }: { state: ClaudeState; instructions?: string }): Promise<SDKResultMessage> =>
    new ClaudeRunTurnHarnessCommand().run({ state, message: `/compact ${instructions}`.trim() })
}
