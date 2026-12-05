import { listSessions } from "@anthropic-ai/claude-agent-sdk"
import type { ListSessionsHarnessCommand } from "../../../commands.ts"

export class ClaudeListSessionsHarnessCommand implements ListSessionsHarnessCommand<Parameters<typeof listSessions>[0], ReturnType<typeof listSessions>> {
  readonly kind = "list-sessions"
  readonly run = (payload: Parameters<typeof listSessions>[0]): ReturnType<typeof listSessions> => listSessions(payload)
}
