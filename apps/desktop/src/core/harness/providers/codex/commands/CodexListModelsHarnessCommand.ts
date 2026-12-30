import type { CodexDiscoveryOptions } from "../discovery.ts"
import type { ListModelsHarnessCommand } from "../../../commands.ts"
import { isRecord, str } from "../../runtime.ts"
import { queryCodex } from "../discovery.ts"

type Model = { id: string; label: string; description?: string; efforts: ReadonlyArray<string> }
export class CodexListModelsHarnessCommand implements ListModelsHarnessCommand<{ cwd: string; signal?: AbortSignal; connection?: CodexDiscoveryOptions }, Promise<ReadonlyArray<Model>>> {
  readonly kind = "list-models"
  readonly run = async ({ cwd, signal, connection }: { cwd: string; signal?: AbortSignal; connection?: CodexDiscoveryOptions }): Promise<ReadonlyArray<Model>> => {
    const configured: Model = { id: "default", label: "Podle nastavení CLI", efforts: [] }
    try {
      const result = await queryCodex(cwd, "model/list", {}, signal, connection)
      return [configured, ...(Array.isArray(result.data) ? result.data : []).filter(isRecord).filter((model) => model.hidden !== true).map((model) => ({
        id: str(model.model), label: str(model.displayName) || str(model.model), description: str(model.description),
        efforts: (Array.isArray(model.supportedReasoningEfforts) ? model.supportedReasoningEfforts : []).filter(isRecord).map((effort) => str(effort.reasoningEffort))
      }))]
    } catch (error) {
      if (signal?.aborted) throw error
      return [configured]
    }
  }
}
