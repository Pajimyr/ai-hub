import type { CodexDiscoveryOptions } from "../discovery.ts"
import type { ListMcpServersHarnessCommand } from "../../../commands.ts"
import { isRecord, type JsonRecord } from "../../runtime.ts"
import { CodexReadConfigurationHarnessCommand } from "./CodexReadConfigurationHarnessCommand.ts"

export class CodexListMcpServersHarnessCommand implements ListMcpServersHarnessCommand<{ cwd: string; signal?: AbortSignal; connection?: CodexDiscoveryOptions }, Promise<JsonRecord>> {
  readonly kind = "list-mcp-servers"
  readonly run = async (payload: { cwd: string; signal?: AbortSignal; connection?: CodexDiscoveryOptions }): Promise<JsonRecord> => {
    const config = await new CodexReadConfigurationHarnessCommand().run(payload)
    return isRecord(config.mcp_servers) ? config.mcp_servers : {}
  }
}
