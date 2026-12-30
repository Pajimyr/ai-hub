import type { Options, CanUseTool, Query, SDKMessage, SDKResultMessage } from "@anthropic-ai/claude-agent-sdk"

export interface ClaudeState {
  options?: Options
  sessionId?: string
  active?: AbortController
  query?: Query
  releaseInput?: () => void
  result?: SDKResultMessage
  completion: Promise<void>
  readonly listeners: Set<(message: SDKMessage) => void>
  readonly approvals: Map<string, (decision: Awaited<ReturnType<CanUseTool>>) => void>
}
