import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { exportName } from "../../shared/workflows.ts"

/** Installation private credentials. Deliberately never goes through Evolu/Disk. */
export class WorkflowSecrets {
  private readonly file: string
  constructor(directory: string) {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    this.file = join(directory, "workflow-secrets.json")
    if (existsSync(this.file)) chmodSync(this.file, 0o600)
  }
  private read(): Record<string, Record<string, string>> {
    return existsSync(this.file) ? JSON.parse(readFileSync(this.file, "utf8")) : {}
  }
  get(workspaceId: string, name: string) { return this.read()[workspaceId]?.[name] }
  set(workspaceId: string, name: string, value: string) {
    exportName.parse(name)
    if (!value || value.length > 16_384) throw new Error("Secret musí mít 1 až 16384 znaků")
    const saved = this.read()
    saved[workspaceId] = { ...saved[workspaceId], [name]: value }
    const temporary = `${this.file}.tmp`
    writeFileSync(temporary, JSON.stringify(saved), { mode: 0o600 })
    renameSync(temporary, this.file)
  }
}
