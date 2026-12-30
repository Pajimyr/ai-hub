import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk"
import type { SubscribeEventsHarnessCommand } from "../../../commands.ts"
import type { ClaudeState } from "../state.ts"

type Payload = { state: ClaudeState; listener: (event: SDKMessage) => void }

export class ClaudeSubscribeEventsHarnessCommand implements SubscribeEventsHarnessCommand<Payload, () => void> {
  readonly kind = "subscribe-events"
  readonly run = ({ state, listener }: Payload): () => void => {
    state.listeners.add(listener)
    return () => { state.listeners.delete(listener) }
  }
}
