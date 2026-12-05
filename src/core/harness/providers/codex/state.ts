import type { Codex, Thread, ThreadEvent } from "@openai/codex-sdk"

/** Per-harness SDK state, explicitly passed in command payloads. */
export interface CodexState {
  client?: Codex
  thread?: Thread
  sessionId?: string
  active?: AbortController
  completion: Promise<void>
  readonly listeners: Set<(event: ThreadEvent) => void>
}
