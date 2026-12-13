import type { Options, Query } from "@anthropic-ai/claude-agent-sdk"
import type { ListModelsHarnessCommand } from "../../../commands.ts"
import { inspectClaude } from "../inspection.ts"

type Payload = { cwd: string; options?: Options }
type Result = ReturnType<Query["supportedModels"]>
export class ClaudeListModelsHarnessCommand implements ListModelsHarnessCommand<Payload, Result> {
  readonly kind = "list-models"
  readonly run = ({ cwd, options }: Payload): Result =>
    inspectClaude({ ...options, cwd }, (session) => session.supportedModels())
}
