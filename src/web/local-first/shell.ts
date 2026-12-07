import type { WorkspacesView } from "../../shared/workspaces.ts"
const shellKey = "ai-hub.offline-shell.v1"

// A boot descriptor, not an authorization cache. Never retain tokens, member
// lists, resources, pipelines or workers here. Every command uses live auth.
export function saveShell(view: WorkspacesView) {
  const shell: WorkspacesView = {
    account: view.account, accounts: [view.account],
    workspaces: view.workspaces.map(workspace => ({
      id: workspace.id, name: workspace.name, kind: workspace.kind,
      members: { [view.account.id]: "member" }, invitations: [], pipelines: [],
      resources: { maxMode: "ask", mcps: [], skills: [], sources: [] }
    })), invitations: [], workers: [], runs: [], pipelines: []
  }
  localStorage.setItem(shellKey, JSON.stringify(shell))
}
export function readShell(): WorkspacesView | undefined {
  try { return JSON.parse(localStorage.getItem(shellKey) ?? "null") ?? undefined } catch { return undefined }
}
export function clearShell() { localStorage.removeItem(shellKey) }
