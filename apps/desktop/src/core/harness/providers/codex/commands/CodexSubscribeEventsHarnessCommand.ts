import type { ThreadEvent } from "@openai/codex-sdk"
import type { SubscribeEventsHarnessCommand } from "../../../commands.ts"
import type { CodexState } from "../state.ts"

export type CodexSubscribeEventsPayload = { state: CodexState; listener: (event: ThreadEvent) => void }

export class CodexSubscribeEventsHarnessCommand implements SubscribeEventsHarnessCommand<CodexSubscribeEventsPayload, () => void> {
  readonly kind = "subscribe-events"
  readonly run = ({ state, listener }: CodexSubscribeEventsPayload): () => void => {
    state.listeners.add(listener)
    return () => { state.listeners.delete(listener) }
  }
}
