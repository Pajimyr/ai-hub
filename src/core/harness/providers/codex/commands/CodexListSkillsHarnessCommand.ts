import type { ListSkillsHarnessCommand } from "../../../commands.ts"
import { isRecord, type JsonRecord } from "../../runtime.ts"
import { queryCodex } from "../discovery.ts"

export class CodexListSkillsHarnessCommand implements ListSkillsHarnessCommand<{ cwd: string; signal?: AbortSignal }, Promise<ReadonlyArray<JsonRecord>>> {
  readonly kind = "list-skills"
  readonly run = async ({ cwd, signal }: { cwd: string; signal?: AbortSignal }) => {
    const result = await queryCodex(cwd, "skills/list", { cwds: [cwd] }, signal)
    const entry = Array.isArray(result.data) ? result.data.find(isRecord) : undefined
    return (entry && Array.isArray(entry.skills) ? entry.skills : []).filter(isRecord).filter((skill) => skill.enabled !== false)
  }
}
