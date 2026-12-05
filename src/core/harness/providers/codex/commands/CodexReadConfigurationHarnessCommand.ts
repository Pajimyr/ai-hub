import type { ReadConfigurationHarnessCommand } from "../../../commands.ts"
import { isRecord, type JsonRecord } from "../../runtime.ts"
import { queryCodex } from "../discovery.ts"

export class CodexReadConfigurationHarnessCommand implements ReadConfigurationHarnessCommand<{ cwd: string; signal?: AbortSignal }, Promise<JsonRecord>> {
  readonly kind = "read-configuration"
  readonly run = async ({ cwd, signal }: { cwd: string; signal?: AbortSignal }): Promise<JsonRecord> => {
    const result = await queryCodex(cwd, "config/read", { cwd, includeLayers: false }, signal)
    return isRecord(result.config) ? result.config : {}
  }
}
