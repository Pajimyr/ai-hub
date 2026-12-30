import type { Options, Query } from "@anthropic-ai/claude-agent-sdk"
import type { ListSkillsHarnessCommand } from "../../../commands.ts"
import { inspectClaude } from "../inspection.ts"

type Payload = { cwd: string; options?: Options }
type Result = ReturnType<Query["supportedCommands"]>
export class ClaudeListSkillsHarnessCommand implements ListSkillsHarnessCommand<Payload, Result> {
  readonly kind = "list-skills"
  readonly run = ({ cwd, options }: Payload): Result =>
    inspectClaude({ ...options, cwd }, (session) => session.supportedCommands())
}
