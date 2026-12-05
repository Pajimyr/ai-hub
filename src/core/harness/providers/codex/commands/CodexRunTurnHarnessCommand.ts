import type { Input, RunResult, TurnOptions } from "@openai/codex-sdk"
import type { RunTurnHarnessCommand } from "../../../commands.ts"
import type { CodexState } from "../state.ts"

export interface CodexRunTurnPayload {
  readonly state: CodexState
  readonly input: Input
  readonly options?: TurnOptions
}

export class CodexRunTurnHarnessCommand implements RunTurnHarnessCommand<CodexRunTurnPayload, Promise<RunResult>> {
  readonly kind = "run-turn"
  readonly run = ({ state, input, options }: CodexRunTurnPayload): Promise<RunResult> => {
    if (state.active) throw new Error("Codex už zpracovává zprávu")
    const thread = state.thread
    if (!thread) throw new Error("Nejdřív spusť startSession nebo resumeSession command")
    const controller = new AbortController()
    state.active = controller
    const result = (async () => thread.run(input, {
      ...options, signal: options?.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal
    }))().finally(() => { state.active = undefined })
    state.completion = result.then(() => {})
    void state.completion.catch(() => {})
    return result
  }
}
