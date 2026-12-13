import { Codex, type CodexOptions } from "@openai/codex-sdk"
import type { ConfigureHarnessCommand } from "../../../commands.ts"
import type { CodexState } from "../state.ts"

export type CodexConfigurePayload = { state: CodexState; options?: CodexOptions }

export class CodexConfigureHarnessCommand implements ConfigureHarnessCommand<CodexConfigurePayload, Codex> {
  readonly kind = "configure"
  readonly run = ({ state, options }: CodexConfigurePayload): Codex => {
    if (state.active) throw new Error("Nelze měnit konfiguraci během tahu")
    const client = new Codex(options)
    state.client = client
    state.thread = undefined
    state.sessionId = undefined
    return client
  }
}
