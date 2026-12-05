import { query, type CanUseTool, type Options, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk"
import type { PromptHarnessCommand } from "../../../commands.ts"
import type { ClaudeState } from "../state.ts"
import { ClaudeApproveHarnessCommand } from "./ClaudeApproveHarnessCommand.ts"

export interface ClaudePromptPayload {
  readonly state: ClaudeState
  readonly message: string
  readonly content?: SDKUserMessage["message"]["content"]
  readonly options?: Options
}

export class ClaudePromptHarnessCommand implements PromptHarnessCommand<ClaudePromptPayload> {
  readonly kind = "prompt"
  readonly run = ({ state, message, content, options }: ClaudePromptPayload): void => {
    if (state.active) throw new Error("Claude už zpracovává zprávu")
    if (!state.options) throw new Error("Nejdřív spusť configure command")
    const abort = new AbortController()
    const ended = Promise.withResolvers<void>()
    const configuration = { ...state.options, ...options }
    state.active = abort
    state.result = undefined
    state.releaseInput = ended.resolve
    const decide = new ClaudeApproveHarnessCommand()
    const handler = configuration.canUseTool
    const canUseTool: CanUseTool | undefined = handler ? (name, input, permission) => {
      const pending = Promise.withResolvers<Awaited<ReturnType<CanUseTool>>>()
      const id = permission.requestId
      state.approvals.set(id, pending.resolve)
      const settle = (decision: Awaited<ReturnType<CanUseTool>>) => {
        if (state.approvals.has(id)) decide.run({ state, id, decision })
      }
      if (abort.signal.aborted || permission.signal.aborted) settle({ behavior: "deny", message: "Interrupted" })
      else void Promise.resolve().then(() => handler(name, input, permission)).then(settle, () => settle({ behavior: "deny", message: "Approval failed" }))
      return pending.promise
    } : undefined
    state.completion = (async () => {
      const session = query({
        prompt: (async function*(): AsyncGenerator<SDKUserMessage> {
          yield { type: "user", parent_tool_use_id: null, message: { role: "user", content: content ?? message } }
          // Permission control messages require streaming input to remain open.
          await ended.promise
        })(),
        options: { ...configuration, ...(state.sessionId ? { resume: state.sessionId } : {}), abortController: abort, canUseTool }
      })
      state.query = session
      try {
        for await (const event of session) {
          if (abort.signal.aborted) break
          if (event.type === "system" && event.subtype === "init") state.sessionId = event.session_id
          for (const listener of state.listeners) listener(event)
          if (event.type === "result") {
            state.result = event
            state.sessionId = event.session_id
            ended.resolve()
            if (event.is_error || event.subtype !== "success") throw new Error((event.subtype === "success" ? event.result : event.errors.join("\n")) || `Claude: ${event.subtype}`)
            break
          }
        }
        if (!abort.signal.aborted && !state.result) throw new Error("Claude skončil bez potvrzení dokončení tahu")
      } finally {
        ended.resolve()
        session.close()
        await session.return()
      }
    })().finally(() => {
      ended.resolve()
      for (const resolve of state.approvals.values()) resolve({ behavior: "deny", message: "Turn ended" })
      state.approvals.clear()
      state.active = undefined
      state.query = undefined
      state.releaseInput = undefined
    })
    void state.completion.catch(() => {})
  }
}
