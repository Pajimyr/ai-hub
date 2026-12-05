import type { CodexDiscoveryOptions } from "../discovery.ts"
import type { ListSkillsHarnessCommand } from "../../../commands.ts"
import { isRecord, type JsonRecord } from "../../runtime.ts"
import { queryCodex } from "../discovery.ts"

export class CodexListSkillsHarnessCommand implements ListSkillsHarnessCommand<{ cwd: string; signal?: AbortSignal; connection?: CodexDiscoveryOptions }, Promise<ReadonlyArray<JsonRecord>>> {
  readonly kind = "list-skills"
  readonly run = async ({ cwd, signal, connection }: { cwd: string; signal?: AbortSignal; connection?: CodexDiscoveryOptions }) => {
    const result = await queryCodex(cwd, "skills/list", { cwds: [cwd] }, signal, connection)
    const entry = Array.isArray(result.data) ? result.data.find(isRecord) : undefined
    return (entry && Array.isArray(entry.skills) ? entry.skills : []).filter(isRecord).filter((skill) => skill.enabled !== false)
  }
}
