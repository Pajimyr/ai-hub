import { getSessionMessages } from "@anthropic-ai/claude-agent-sdk"
import type { SessionHistoryHarnessCommand } from "../../../commands.ts"

type Payload = { id: string; options?: Parameters<typeof getSessionMessages>[1] }
export class ClaudeSessionHistoryHarnessCommand implements SessionHistoryHarnessCommand<Payload, ReturnType<typeof getSessionMessages>> {
  readonly kind = "session-history"
  readonly run = ({ id, options }: Payload): ReturnType<typeof getSessionMessages> => getSessionMessages(id, options)
}
