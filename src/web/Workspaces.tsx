import { useCallback, useEffect, useRef, useState } from "react"
import type { WorkspacesView } from "../shared/workspaces.ts"
import { DesktopUpdateNotice } from "./DesktopUpdates.tsx"
import { App } from "./App.tsx"
import { DuchIcon } from "./DuchIcon.tsx"
import { Icon } from "./Icon.tsx"
import { anchorOf, Popover, type Anchor } from "./Popover.tsx"
import { WorkspaceContext } from "./workspace-context.ts"
import { WorkspaceSettings } from "./WorkspaceSettings.tsx"
import { switchWorkspace, workspaceId, workspaceRequest, workspaceAction } from "./workspace-api.ts"

export function Workspaces() {
  const [view, setView] = useState<WorkspacesView>()
  const [now, setNow] = useState(0)
  const [error, setError] = useState("")
  const [menu, setMenu] = useState<Anchor>()
  const [createRequested, setCreateRequested] = useState(false)
  const [settingsRequested, setSettingsRequested] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const refresh = useCallback(
    () =>
      workspaceRequest<WorkspacesView>("/api/workspaces").then(
        (next) => {
          setView(next)
          setNow(Date.now())
        },
        (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause))
      ),
    []
  )
  useEffect(() => {
    void refresh()
    const timer = setInterval(() => void refresh(), 3000)
    return () => clearInterval(timer)
  }, [refresh])
  const workspace = view?.workspaces.find((w) => w.id === workspaceId()) ?? view?.workspaces[0]
  useEffect(() => {
    if (workspace && workspace.id !== workspaceId()) {
      const url = new URL(location.href)
      url.searchParams.set("workspace", workspace.id)
      history.replaceState(null, "", url.href)
    }
  }, [workspace])
  const closeMenu = () => {
    setMenu(undefined)
    trigger.current?.focus()
  }
  const manage = (create = false) => {
    setMenu(undefined)
    setCreateRequested(create)
    setSettingsRequested(true)
  }
  const workers = view?.workers.filter((w) => w.approved.includes(workspace?.id ?? "") && w.workspaces.includes(workspace?.id ?? "")) ?? []
  const workspaceFooter = (
    <header className="workspace-bar">
      <button
        ref={trigger}
        type="button"
        className="workspace-trigger"
        aria-label={`Přepnout workspace${workspace ? `: ${workspace.name}` : ""}`}
        aria-haspopup="menu"
        aria-expanded={!!menu}
        onClick={(event) => setMenu(menu ? undefined : anchorOf(event.currentTarget))}
      >
        <DuchIcon size={22} fast={false} />
        <span className="workspace-copy">
          <span className="workspace-trigger-name">{workspace?.name ?? "AI Hub"}</span>
          <span className="ws-type">{workspace?.kind === "server" ? "Serverový" : "Lokální"} · {workers.length} {workers.length === 1 ? "worker" : "workerů"}</span>
        </span>
        <Icon name={menu ? "chev-r" : "chev-d"} size="x" className={menu ? "workspace-chevron-open" : undefined} />
      </button>
    </header>
  )
  return (
    <WorkspaceContext.Provider value={view ? { view, workspace, now, refresh, createRequested, onSwitchWorkspace: setMenu } : undefined}>
      <div className="workspace-shell">
        <DesktopUpdateNotice />
        {workspace && (
          <App
            workspaceFooter={workspaceFooter}
            key={workspace.id}
            remote={workspace.kind === "server" || workers.some(item => !item.local)}
            workspaceSettingsRequested={settingsRequested}
            onWorkspaceSettingsClose={() => {
              setSettingsRequested(false)
              setCreateRequested(false)
            }}
          />
        )}
        {view && !workspace && (
          <main className="workspace-onboarding">
            <WorkspaceSettings page="workspace" onClose={() => {}} onDirtyChange={() => {}} />
          </main>
        )}
        {error && (
          <div className="ws-error" role="alert">
            {error}
            <button type="button" className="icon-btn" aria-label="Zavřít chybu" onClick={() => setError("")}>
              <Icon name="x" size="s" />
            </button>
          </div>
        )}
        {menu && (
          <Popover
            menuNavigation
            anchor={menu}
            onClose={closeMenu}
            label="Přepnout workspace"
            className="workspace-menu"
          >
            <div className="workspace-options">
              {view?.workspaces.map((item) => (
                <div key={item.id} className={`workspace-choice${item.id === workspace?.id ? " current" : ""}`}>
                  <button type="button" className="mi workspace-option" role="menuitemradio" aria-checked={item.id === workspace?.id} onClick={() => {
                    closeMenu()
                    if (item.id !== workspace?.id) switchWorkspace(item.id)
                  }}>
                    <Icon name={item.kind === "local" ? "monitor" : "server"} size="s" />
                    <span className="workspace-option-name">{item.name}</span>
                    {item.id === workspace?.id && <Icon name="check" size="s" />}
                  </button>
                  {item.id === workspace?.id && <button type="button" role="menuitem" className="icon-btn workspace-option-settings" aria-label={`Nastavení workspace: ${item.name}`} onClick={() => manage()}><Icon name="settings" size="s" /></button>}
                </div>
              ))}
            </div>
            <hr />
            <button type="button" role="menuitem" className="mi workspace-create" onClick={() => manage(true)}>
              <Icon name="plus" size="s" />
              Nový workspace
            </button>
            {view?.invitations.map(invitation => (
              <button key={invitation.id} type="button" role="menuitem" className="mi workspace-invitation" onClick={() => {
                closeMenu()
                void workspaceAction("accept", { id: invitation.id }).then(() => switchWorkspace(invitation.id), (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
              }}>Pozvánka do {invitation.name}</button>
            ))}
          </Popover>
        )}
      </div>
    </WorkspaceContext.Provider>
  )
}
