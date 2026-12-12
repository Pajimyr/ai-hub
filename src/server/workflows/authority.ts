import { createHash } from "node:crypto"
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { Role, Workspace } from "../../shared/workspaces.ts"
import type { InstalledPlugin, WorkflowDefinition } from "../../shared/workflows.ts"
import { HubError } from "../workspaces/hub.ts"

interface Approval { cancelConnections?: Record<string, string>; connections: Record<string, string>; members: Record<string, Role>; workerId: string; plugins: Record<string, string>; definitions: Record<string, string> }
const fingerprint = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex")
/** SharedOwner writers cannot grant themselves execution rights or approve new code. */
export class WorkflowAuthority {
  private readonly file: string
  private grants: Record<string, Approval>
  constructor(directory: string) {
    this.file = join(directory, "workflow-approvals.json")
    this.grants = existsSync(this.file) ? JSON.parse(readFileSync(this.file, "utf8")) : {}
  }
  private save() {
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.grants), { mode: 0o600 })
    renameSync(`${this.file}.tmp`, this.file)
  }
  bind(workspace: Workspace, workerId: string, connection?: unknown) {
    this.grants[workspace.id] = { cancelConnections: this.grants[workspace.id]?.cancelConnections ?? {}, connections: { ...this.grants[workspace.id]?.connections, ...(connection ? { [workerId]: fingerprint(connection) } : {}) }, members: { ...workspace.members }, workerId, plugins: this.grants[workspace.id]?.plugins ?? {}, definitions: this.grants[workspace.id]?.definitions ?? {} }
    this.save()
  }
  role(workspace: Workspace, actor: string): Role {
    const granted = this.grants[workspace.id]?.members[actor], current = workspace.members[actor]
    if (!granted || !current) throw new HubError(403, "Účet není schválený provozovatelem workflow serveru. Obnovte přiřazení main workeru.")
    const rank = { member: 0, admin: 1, owner: 2 }
    return rank[granted] <= rank[current] ? granted : current
  }
  trustedConnection(workspaceId: string, workerId: string, connection: unknown) { return this.grants[workspaceId]?.connections?.[workerId] === fingerprint(connection) }
  canSign(workerId: string, connection: unknown, cancellationOnly: boolean) {
    const expected = fingerprint(connection)
    return Object.values(this.grants).some(grant => grant.connections[workerId] === expected || cancellationOnly && grant.cancelConnections?.[workerId] === expected)
  }
  revokeWorker(workerId: string, workspaceId?: string) {
    for (const [id, grant] of Object.entries(this.grants)) if (!workspaceId || id === workspaceId) {
      if (grant.connections[workerId]) (grant.cancelConnections ??= {})[workerId] = grant.connections[workerId]!
      delete grant.connections[workerId]
    }
    this.save()
  }
  downgrade(workspaceId: string, accountId: string, role: "member" | "admin") {
    const grant = this.grants[workspaceId]
    if (grant?.members[accountId] && role === "member") { grant.members[accountId] = "member"; this.save() }
  }
  revoke(workspaceId: string, accountId: string) {
    const grant = this.grants[workspaceId]
    if (grant) { delete grant.members[accountId]; this.save() }
  }
  approvedWorker(workspace: Workspace) { return this.grants[workspace.id]?.workerId === workspace.mainWorkerId }
  approvePlugin(workspaceId: string, plugin: InstalledPlugin) {
    const grant = this.grants[workspaceId]
    if (!grant) throw new HubError(409, "Nejdřív vyberte main worker na tomto serveru")
    grant.plugins[plugin.id] = fingerprint(plugin); this.save()
  }
  approveDefinition(workspaceId: string, definition: WorkflowDefinition) {
    const grant = this.grants[workspaceId]
    if (!grant) throw new HubError(409, "Nejdřív vyberte main worker na tomto serveru")
    grant.definitions[definition.id] = fingerprint(definition); this.save()
  }
  validate(workspace: Workspace, definition: WorkflowDefinition) {
    const grant = this.grants[workspace.id]
    if (!this.approvedWorker(workspace) || grant?.definitions[definition.id] !== fingerprint(definition))
      throw new HubError(409, "Synchronizované workflow musí správce schválit uložením na workflow serveru")
    for (const plugin of workspace.plugins ?? []) if (grant.plugins[plugin.id] !== fingerprint(plugin))
      throw new HubError(409, "Synchronizovaný plugin musí správce výslovně nainstalovat na workflow serveru")
  }
}
