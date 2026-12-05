import { useContext, useEffect, useRef, useState } from "react"
import { canManage, type Workspace } from "../shared/workspaces.ts"
import { ConfirmDialog } from "./ConfirmDialog.tsx"
import { WorkspaceContext, type WorkspaceUi } from "./workspace-context.ts"
import { switchWorkspace, workspaceRequest, workspaceAction } from "./workspace-api.ts"
import { WorkspaceControlsContext, errorText, type WorkspaceControls, type WorkspacePage } from "./workspace/shared.tsx"
import { WorkspaceGeneral, WorkspaceMembers, WorkspaceMcps, WorkspaceHistory } from "./workspace/Sections.tsx"
import { WorkspaceSkills } from "./workspace/Skills.tsx"
import { WorkspaceWorkers } from "./workspace/Workers.tsx"
import { WorkspaceAutomation } from "./workspace/Automation.tsx"

export function WorkspaceSettings({
  page,
  onClose,
  onDirtyChange
}: {
  page: WorkspacePage
  onClose: () => void
  onDirtyChange: (dirty: boolean) => void
}) {
  const ui = useContext(WorkspaceContext)
  const latest = useRef(ui)
  useEffect(() => {
    latest.current = ui
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [confirmation, setConfirmation] = useState<{
    title: string
    message: string
    label: string
    task: () => Promise<unknown>
  }>()
  if (!ui) return <p className="empty">Načítám workspace…</p>
  const run: WorkspaceControls["run"] = async (task, success = "Uloženo") => {
    setBusy(true)
    setError("")
    setNotice("")
    try {
      await task()
      setNotice(success)
      return true
    } catch (cause) {
      setError(errorText(cause))
      return false
    } finally {
      setBusy(false)
    }
  }
  const action = async <T,>(op: string, fields: Record<string, unknown> = {}): Promise<T> => {
    const result = await workspaceAction<T>(op, fields)
    await ui.refresh()
    return result
  }
  const workspace = ui.workspace
  if (!workspace) return <WorkspaceStart ui={ui} />
  const manager = canManage(workspace.members[ui.view.account.id])
  const controls: WorkspaceControls = {
    ...ui,
    workspace,
    owner: workspace.members[ui.view.account.id] === "owner",
    manager,
    busy,
    run,
    action,
    resources: async (patch) => {
      const current = latest.current?.workspace
      if (!current) throw new Error("Workspace není dostupný")
      await action("resources", { resources: { ...current.resources, ...patch } })
    },
    confirm: (title, message, label, task) => setConfirmation({ title, message, label, task }),
    onClose,
    onDirtyChange
  }
  return (
    <WorkspaceControlsContext value={controls}>
      <div className="workspace-settings">
        {error && (
          <div className="ws-message error" role="alert">
            {error}
          </div>
        )}
        {notice && (
          <div className="ws-message" role="status">
            {notice}
          </div>
        )}
        <fieldset className="ws-surface" disabled={busy} aria-busy={busy}>
          {page === "workspace" && <WorkspaceGeneral />}
          {page === "members" && <WorkspaceMembers />}
          {page === "mcps" && (manager ? <WorkspaceMcps /> : <p className="empty">MCP spravuje správce workspace.</p>)}
          {page === "skills" &&
            (manager ? <WorkspaceSkills /> : <p className="empty">Skills spravuje správce workspace.</p>)}
          {page === "workers" && <WorkspaceWorkers />}
          {page === "automation" &&
            (manager && workspace.kind === "server" ? (
              <WorkspaceAutomation />
            ) : (
              <p className="empty">Automatizace je dostupná správcům serverového workspace.</p>
            ))}
          {page === "history" && <WorkspaceHistory />}
        </fieldset>
      </div>
      {confirmation && (
        <ConfirmDialog
          title={confirmation.title}
          message={confirmation.message}
          confirm={confirmation.label}
          danger
          onConfirm={() => void run(confirmation.task)}
          onClose={() => setConfirmation(undefined)}
        />
      )}
    </WorkspaceControlsContext>
  )
}

function WorkspaceStart({ ui }: { ui: WorkspaceUi }) {
  const [name, setName] = useState("")
  const [kind, setKind] = useState<Workspace["kind"]>("local")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const perform = async (task: () => Promise<unknown>) => {
    setBusy(true)
    setError("")
    try {
      await task()
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="workspace-settings ws-general">
      <h2>Vyber nebo vytvoř workspace</h2>
      {error && <p role="alert">{error}</p>}
      <fieldset className="ws-surface ws-fields" disabled={busy}>
        {ui.view.invitations.map((item) => (
          <div className="ws-line" key={item.id}>
            <span>Pozvánka do {item.name}</span>
            <button
              className="btn"
              onClick={() =>
                void perform(async () => {
                  await workspaceAction("accept", { id: item.id })
                  await ui.refresh()
                  switchWorkspace(item.id)
                })
              }
            >
              Přijmout
            </button>
          </div>
        ))}
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void perform(async () => {
              const created = await workspaceRequest<Workspace>("/api/workspaces", { name, kind })
              switchWorkspace(created.id)
            })
          }}
        >
          <label>
            Název workspace
            <input value={name} onChange={(event) => setName(event.target.value)} required />
          </label>
          <label>
            Prostředí
            <select value={kind} onChange={(event) => setKind(event.target.value as Workspace["kind"])}>
              <option value="local">Lokální</option>
              <option value="server">Serverové</option>
            </select>
          </label>
          <button className="btn pri">Vytvořit workspace</button>
        </form>
      </fieldset>
    </div>
  )
}
