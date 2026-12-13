import type { Options, Query } from "@anthropic-ai/claude-agent-sdk"
import type { ListMcpServersHarnessCommand } from "../../../commands.ts"
import { inspectClaude } from "../inspection.ts"

type Payload = { cwd: string; options?: Options }
type Result = ReturnType<Query["mcpServerStatus"]>
export class ClaudeListMcpServersHarnessCommand implements ListMcpServersHarnessCommand<Payload, Result> {
  readonly kind = "list-mcp-servers"
  readonly run = ({ cwd, options }: Payload): Result =>
    inspectClaude({ ...options, cwd }, (session) => session.mcpServerStatus())
}
