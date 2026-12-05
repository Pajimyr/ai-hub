import type { SDKResultMessage } from "@anthropic-ai/claude-agent-sdk"
import type { RunTurnHarnessCommand } from "../../../commands.ts"
import { ClaudePromptHarnessCommand, type ClaudePromptPayload } from "./ClaudePromptHarnessCommand.ts"

export class ClaudeRunTurnHarnessCommand implements RunTurnHarnessCommand<ClaudePromptPayload, Promise<SDKResultMessage>> {
  readonly kind = "run-turn"
  readonly run = async (payload: ClaudePromptPayload): Promise<SDKResultMessage> => {
    new ClaudePromptHarnessCommand().run(payload)
    await payload.state.completion
    if (!payload.state.result) throw new Error("Claude byl přerušen")
    return payload.state.result
  }
}
