import type { CodexDiscoveryOptions } from "../discovery.ts"
import type { ReadConfigurationHarnessCommand } from "../../../commands.ts"
import { isRecord, type JsonRecord } from "../../runtime.ts"
import { queryCodex } from "../discovery.ts"

export class CodexReadConfigurationHarnessCommand implements ReadConfigurationHarnessCommand<{ cwd: string; signal?: AbortSignal; connection?: CodexDiscoveryOptions }, Promise<JsonRecord>> {
  readonly kind = "read-configuration"
  readonly run = async ({ cwd, signal, connection }: { cwd: string; signal?: AbortSignal; connection?: CodexDiscoveryOptions }): Promise<JsonRecord> => {
    const result = await queryCodex(cwd, "config/read", { cwd, includeLayers: false }, signal, connection)
    return isRecord(result.config) ? result.config : {}
  }
}
