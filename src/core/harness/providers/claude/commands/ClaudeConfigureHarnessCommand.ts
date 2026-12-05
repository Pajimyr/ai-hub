import type { Options } from "@anthropic-ai/claude-agent-sdk"
import type { ConfigureHarnessCommand } from "../../../commands.ts"
import { findExecutable } from "../executable.ts"
import type { ClaudeState } from "../state.ts"

export class ClaudeConfigureHarnessCommand implements ConfigureHarnessCommand<{ state: ClaudeState; options?: Options }, Options> {
  readonly kind = "configure"
  readonly run = ({ state, options = {} }: { state: ClaudeState; options?: Options }): Options => {
    if (state.active) throw new Error("Nelze měnit konfiguraci během tahu")
    const executable = options.pathToClaudeCodeExecutable ?? findExecutable("claude")
    if (!executable) throw new Error("Claude Code CLI nebylo nalezeno")
    state.options = { settingSources: ["user", "project", "local"], includePartialMessages: true, ...options, pathToClaudeCodeExecutable: executable }
    state.sessionId = undefined
    state.result = undefined
    return state.options
  }
}
